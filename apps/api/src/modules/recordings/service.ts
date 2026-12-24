import path from "node:path";
import { chmod, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { AccessTokenPayload } from "@school/shared";
import {
  ACTIVE_RECORDING_STATUSES,
  type AdminRecordingsListResponse,
  type AdminRecordingsQuery,
  type LessonRecordingsResponse,
  type MyRecordingsResponse,
  type RecordingExternalLinkResponse,
  type RecordingStatus,
  type RecordingSummary,
  type RecordingWithDownload,
  type RecordingCompressJob,
  type RecordingCompressFinishedRequest,
  type RecordingCompressFailedRequest,
  type StorageUsageResponse,
} from "@school/shared";
import { AppError } from "../../plugins/errors.js";
import { env } from "../../plugins/env.js";
import * as lessonsService from "../lessons/service.js";
import * as roomsService from "../rooms/service.js";
import * as billingService from "../billing/service.js";
import * as schoolSettingsService from "../school-settings/service.js";
import * as usersService from "../users/service.js";
import { signRecorderToken } from "../recorder-auth/service.js";
import { getSignedFileUrl, deleteFile, getDiskUsage } from "../storage/service.js";
import type { EgressInfo } from "livekit-server-sdk";
import * as egress from "./egress-client.js";
import * as rawService from "./raw-service.js";
import * as repo from "./repo.js";
import { enqueuePoster, posterExists, posterKeyFor, removePoster } from "./poster.js";
import type { RecordingRow } from "./repo.js";
import { logEvent, logTaskFailure } from "../../plugins/logger.js";

/**
 * Э10 — запись уроков (§10.4 ТЗ). Оркестрация: кто может нажать «Запись»,
 * куда пишется файл, как статус едет от egress-вебхука к строке в БД, как
 * файл удаляется по ретеншну.
 *
 * Egress живёт на второй машине; здесь только команды через LiveKit и
 * учёт. Никакого состояния записи в памяти процесса (CLAUDE.md) — всё в
 * таблице `recordings`.
 */

const NANOS_PER_SEC = 1_000_000_000;

/** Абсолютный путь для egress по нашему ключу хранилища. */
function absoluteFilepath(storageKey: string): string {
  return path.posix.join(env.STORAGE_ROOT, storageKey);
}

/**
 * Каталог записи создаёт app ДО старта egress, а не сам egress. Egress (uid
 * 1001) делает каталоги с правами 0755, и маска ACL у них становится r-x —
 * выданное в deploy.sh право app (uid 999) на запись срезается: удаление
 * записи падало с EACCES (2026-10-09), обложка не создавалась. Владелец
 * каталога — app, а chmod 0775 после mkdir поднимает маску ACL до rwx, так
 * что egress пишет туда по своему ACL-праву u:1001.
 * Сбой не блокирует запись: egress создаст каталог сам, как раньше.
 */
async function prepareRecordingDir(storageKey: string): Promise<void> {
  const root = path.posix.join(env.STORAGE_ROOT, "recordings");
  const dir = path.posix.dirname(absoluteFilepath(storageKey));
  try {
    await mkdir(dir, { recursive: true });
    for (let d = dir; d.startsWith(root + "/"); d = path.posix.dirname(d)) {
      // Каталоги школы, созданные раньше egress'ом, не наши — chmod на них
      // даст EPERM; маску на них чинит deploy.sh.
      await chmod(d, 0o775).catch(() => {});
    }
  } catch (err) {
    logTaskFailure("recordings.prepare_dir", err, { storageKey });
  }
}

function toSummary(row: RecordingRow): RecordingSummary {
  return {
    id: row.id,
    lessonId: row.lessonId,
    status: compressHidesFile(row) ? "processing" : row.status,
    durationSec: row.durationSec,
    sizeBytes: row.sizeBytes,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

/**
 * Готовые записи скачиваются только по presigned-ссылке с TTL 1 час
 * (§10.10 ТЗ). Ссылка появляется только для `ready` — у остальных файла
 * ещё/уже нет.
 */
async function toWithDownload(row: RecordingRow): Promise<RecordingWithDownload> {
  const base = toSummary(row);
  if (base.status !== "ready" || !row.storageKey) {
    return { ...base, url: null, urlExpiresAt: null, posterUrl: null };
  }
  const url = getSignedFileUrl(row.storageKey, env.RECORDING_URL_TTL_SEC);
  const urlExpiresAt = new Date(Date.now() + env.RECORDING_URL_TTL_SEC * 1000).toISOString();
  const posterUrl = (await posterExists(row.storageKey))
    ? getSignedFileUrl(posterKeyFor(row.storageKey), env.RECORDING_URL_TTL_SEC)
    : null;
  return { ...base, url, urlExpiresAt, posterUrl };
}

/**
 * Чьи записи видит пользователь (решение владельца 2026-12-23): запись
 * принадлежит тому, кто её начал. Учитель видит только свои, даже если
 * аудитория общая; администратор — все. Внешний участник с правами учителя
 * действует от имени основного учителя урока (`lessonScope`) — чужой архив
 * ему не показываем вовсе. Читать построчно: это гейт доступа.
 */
function canSeeRecording(user: AccessTokenPayload, startedBy: string): boolean {
  if (user.role === "admin") return true;
  return user.role === "teacher" && !user.lessonScope && startedBy === user.sub;
}

/**
 * Право работать с записями урока. Ученику — нет вообще (§10.10 ТЗ:
 * «ученикам — нет»). Учитель — только урок, за которым закреплён, админ —
 * любой. Методист записей не видит (Э15.3, docs/roles §4.3). Начать и
 * остановить запись может любой учитель урока; видеть готовую — `canSeeRecording`.
 */
async function assertRecordingAccess(
  user: AccessTokenPayload,
  lessonId: string,
): Promise<void> {
  // Э12.9: роль `student` из модели убрана, но выданный до деплоя access-JWT
  // живёт ещё 15 минут — проверяем по белому списку персонала, а не по
  // отсутствующей роли, чтобы такой токен не получил доступ к записям.
  if (user.role !== "admin" && user.role !== "teacher") {
    throw new AppError(403, "forbidden", "Записи уроков доступны только персоналу");
  }
  const lesson = await lessonsService.getLesson(user.schoolId, lessonId);
  if (user.role === "teacher" && !lesson.teacherIds.includes(user.sub)) {
    // Тот же приём, что в materials (Э9.1): чужой урок — 404, не 403.
    throw new AppError(404, "not_found", "Урок не найден");
  }
}

/**
 * Э10.3 — старт записи. Только по явному действию учителя/админа, никогда
 * автоматически (стоп-лист Э10). Идемпотентности «одна активная запись на
 * урок» достаточно, чтобы двойной клик не поднял два egress.
 */
export async function startLessonRecording(
  user: AccessTokenPayload,
  lessonId: string,
  options: { test?: boolean } = {},
): Promise<RecordingSummary> {
  if (!env.RECORDING_ENABLED) {
    throw new AppError(503, "recording_disabled", "Запись уроков пока недоступна");
  }
  if (user.role !== "teacher" && user.role !== "admin") {
    throw new AppError(403, "forbidden", "Начать запись может только учитель урока или администратор");
  }
  await assertRecordingAccess(user, lessonId);

  // Параметры школы (§10.10 ТЗ, запрос 2026-09-14): admin может выключить
  // запись для своей школы поверх инфраструктурного RECORDING_ENABLED.
  const settings = await schoolSettingsService.getSchoolSettings(user.schoolId);
  if (!settings.recordingEnabled) {
    throw new AppError(403, "recording_disabled_by_school", "Запись уроков отключена администратором школы");
  }

  const existing = await repo.findActiveRecordingForLesson(lessonId, user.schoolId);
  if (existing) return toSummary(existing);
  // Э15.6: часы записи по тарифу (бесплатный минимум — без записи).
  await billingService.assertRecordingAllowed(user.schoolId, () => repo.recordedSecondsThisMonth(user.schoolId));

  // Метод записи (docs/experimental-recording.md): без явного включения для
  // школы (env) и урока (lesson_recording_modes) — всегда `egress`, и путь
  // ниже идёт ровно как раньше.
  // «Тестовая запись» из диалога старта: на этот запуск ТОЛЬКО экспериментальный
  // метод (без Egress — либо одна запись, либо другая, решение владельца
  // 2026-10-12), независимо от сохранённого режима урока. Только школам,
  // допущенным на сервере — иначе отказ, а не тихий откат к Egress.
  if (options.test && !rawService.isSchoolAllowedForExperimental(user.schoolId)) {
    throw new AppError(403, "experimental_recording_not_allowed", "Тестовая запись не разрешена для этой школы");
  }
  const mode = options.test ? "experimental" : await rawService.resolveRecordingMode(user.schoolId, lessonId);
  if (mode === "experimental") return startExperimentalOnly(user, lessonId);

  const livekitRoom = await lessonsService.ensureLivekitRoom(user.schoolId, lessonId);

  const id = randomUUID();
  const storageKey = `recordings/${user.schoolId}/${lessonId}/${id}.mp4`;
  // Recorder-токен минтится ДО старта egress: `id` (наш recordingId) уже
  // известен, а сам `egressId` LiveKit выдаёт только в ответ на этот вызов —
  // токен должен уйти внутрь его параметров (customBaseUrl), см. схему в
  // packages/shared/src/recordings.ts.
  const recorderToken = await signRecorderToken(lessonId, id);

  await prepareRecordingDir(storageKey);

  let started: egress.StartedRecording;
  try {
    started = await startEgressWithRetry({
      roomName: livekitRoom,
      storageKey,
      absoluteFilepath: absoluteFilepath(storageKey),
      // За кем следовать на доске, шаблон записи решает сам — по составу урока
      // (web: canvas/board-lead.ts). `user.sub` не годится: внешний учитель
      // действует от имени владельца урока, которого на доске нет.
      templateQuery: { lessonId, recorderToken },
      quality: {
        resolution: settings.recordingResolution,
        fps: settings.recordingFps,
        bitrateKbps: settings.recordingBitrateKbps,
      },
    });
  } catch {
    throw new AppError(502, "egress_unavailable", "Сервис записи не ответил, попробуйте ещё раз");
  }

  const row = await repo.insertRecording({
    id,
    schoolId: user.schoolId,
    lessonId,
    startedBy: user.sub,
    egressId: started.egressId,
    status: started.status,
    storageKey,
  });
  // Э10.3, 152-ФЗ: как только запись пошла — баннер согласия у ВСЕХ
  // участников урока, включая учеников (тот же приём, что `activity_started`).
  roomsService.broadcastToLesson(lessonId, { type: "recording_status", active: true });

  // Режим сравнения (`both`, только явно отмеченные тестовые уроки):
  // экспериментальная запись параллельно. Её сбой не трогает запись Egress.
  if (mode === "both") {
    try {
      await rawService.startRawRecording({
        schoolId: user.schoolId,
        lessonId,
        startedBy: user.sub,
        livekitRoom,
        compareRecordingId: row.id,
      });
    } catch (err) {
      logTaskFailure("recordings.raw_start", err, { lessonId, compareRecordingId: row.id });
    }
  }
  return toSummary(row);
}

/** Только экспериментальный метод (`experimental`): Egress не запускается. */
async function startExperimentalOnly(user: AccessTokenPayload, lessonId: string): Promise<RecordingSummary> {
  const livekitRoom = await lessonsService.ensureLivekitRoom(user.schoolId, lessonId);
  const raw = await rawService.startRawRecording({
    schoolId: user.schoolId,
    lessonId,
    startedBy: user.sub,
    livekitRoom,
    compareRecordingId: null,
  });
  // 152-ФЗ: баннер согласия — так же, как у основной записи.
  roomsService.broadcastToLesson(lessonId, { type: "recording_status", active: true });
  return rawService.toRawSummary(raw);
}

/** Пауза перед повтором старта egress — за неё успевает отработать уже принятый запрос. */
export const EGRESS_START_RETRY_DELAY_MS = 1500;

/**
 * Старт egress с одним повтором. Сбой бывает временным (LiveKit/egress
 * перезапускается), а при таймауте ответа egress мог уже стартовать — тогда
 * повтор поднял бы вторую запись того же урока. Поэтому перед повтором ищем
 * активный egress с нашим путём файла и, если он есть, берём его.
 */
async function startEgressWithRetry(params: egress.StartRecordingParams): Promise<egress.StartedRecording> {
  try {
    return await egress.startRoomRecording(params);
  } catch (err) {
    logTaskFailure("recordings.egress_start", err, { roomName: params.roomName, attempt: 1 });
  }
  await new Promise((resolve) => setTimeout(resolve, EGRESS_START_RETRY_DELAY_MS));
  const adopted = await egress
    .findActiveEgressByFilepath(params.roomName, params.absoluteFilepath)
    .catch(() => null);
  if (adopted) return adopted;
  return egress.startRoomRecording(params);
}

/** Э10.3 — стоп записи. Файл финализируется асинхронно, статус едет через вебхук. */
export async function stopLessonRecording(
  user: AccessTokenPayload,
  lessonId: string,
  recordingId: string,
): Promise<RecordingSummary> {
  if (user.role !== "teacher" && user.role !== "admin") {
    throw new AppError(403, "forbidden", "Остановить запись может только учитель урока или администратор");
  }
  await assertRecordingAccess(user, lessonId);

  const row = await repo.findRecordingById(recordingId, user.schoolId);
  if ((!row || row.lessonId !== lessonId) && rawService.experimentalRecordingEnabled()) {
    const raw = await rawService.findRawRecordingForLesson(recordingId, lessonId, user.schoolId);
    if (raw) {
      const stopped = await rawService.requestRawStop(raw);
      roomsService.broadcastToLesson(lessonId, { type: "recording_status", active: false });
      return rawService.toRawSummary(stopped);
    }
  }
  if (!row || row.lessonId !== lessonId) {
    throw new AppError(404, "not_found", "Запись не найдена");
  }
  if (!ACTIVE_RECORDING_STATUSES.includes(row.status)) {
    return toSummary(row);
  }

  return stopRecordingRow(row);
}

/** Остановить идущую запись (кнопкой или автоостановкой) — общая часть. */
async function stopRecordingRow(row: RecordingRow): Promise<RecordingSummary> {
  const lessonId = row.lessonId;
  let status: RecordingStatus;
  try {
    status = await egress.stopRecording(row.egressId);
  } catch {
    throw new AppError(502, "egress_unavailable", "Сервис записи не ответил, попробуйте ещё раз");
  }
  const updated = await repo.updateRecording(row.id, {
    status: status === "recording" || status === "starting" ? "processing" : status,
  });
  // Режим `both`: учитель останавливает запись урока — и параллельную тоже.
  if (rawService.experimentalRecordingEnabled()) {
    await rawService
      .stopRawRecordingForLesson(lessonId)
      .catch((err: unknown) => logTaskFailure("recordings.raw_stop", err, { lessonId }));
  }
  // Запись больше не идёт — снимаем баннер согласия у всех участников.
  roomsService.broadcastToLesson(lessonId, { type: "recording_status", active: false });
  return toSummary(updated ?? row);
}

/**
 * Идёт ли запись урока прямо сейчас — для баннера согласия при
 * подключении сокета к уже идущему уроку (Э10.3, `rooms/ws.ts`). Без
 * тенант-скоупа: `lessonId` глобально уникален, а сам факт «идёт запись»
 * не секрет (баннер и так виден всем).
 */
export async function isLessonRecordingActive(lessonId: string): Promise<boolean> {
  if (await repo.lessonHasActiveRecording(lessonId)) return true;
  // Экспериментальная запись — тот же баннер согласия (152-ФЗ).
  return rawService.experimentalRecordingEnabled() && (await rawService.findActiveRawRecording(lessonId)) !== null;
}

/**
 * Э10.5 — снимок для метрик записи: по каждой активной записи — идёт ли
 * в её уроке живой урок (есть подключённые участники). `no publishers`
 * здесь — прокси «ноль участников на связи», см.
 * `rooms/service.ts#countConnectedParticipants`.
 */
export async function getRecordingLoadSnapshot(): Promise<
  { lessonId: string; connectedParticipants: number }[]
> {
  const active = await repo.listAllActiveRecordings();
  return Promise.all(
    active.map(async (r) => ({
      lessonId: r.lessonId,
      connectedParticipants: await roomsService.countConnectedParticipants(r.lessonId),
    })),
  );
}

export async function getLessonRecordings(
  user: AccessTokenPayload,
  lessonId: string,
): Promise<LessonRecordingsResponse> {
  await assertRecordingAccess(user, lessonId);
  const rows = await repo.listRecordingsForLesson(lessonId, user.schoolId);
  const active = rows.find((r) => ACTIVE_RECORDING_STATUSES.includes(r.status)) ?? null;
  // Идёт ли запись, видят все учителя урока: чужую тоже можно остановить.
  const recordings = await Promise.all(rows.filter((r) => canSeeRecording(user, r.startedBy)).map(toWithDownload));
  if (!rawService.experimentalRecordingEnabled()) {
    return { active: active ? toSummary(active) : null, recordings };
  }
  const experimentalAvailable = rawService.isSchoolAllowedForExperimental(user.schoolId);
  // Экспериментальные записи урока — в том же списке, со своим `method`.
  const rawRows = await rawService.listRawRecordingsForLesson(lessonId, user.schoolId);
  const rawActive = rawRows.find((r) => r.status === "requested" || r.status === "recording") ?? null;
  const visibleRaw = rawRows.filter((r) => canSeeRecording(user, r.startedBy));
  const merged = [...recordings, ...visibleRaw.map(rawService.toRawWithDownload)].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
  return {
    active: active ? toSummary(active) : rawActive ? rawService.toRawSummary(rawActive) : null,
    recordings: merged,
    experimentalAvailable,
  };
}

/**
 * «Записи» в кабинете учителя: всё, что начал он сам, по всем аудиториям —
 * и по тем, за которыми он больше не закреплён.
 */
export async function listMyRecordings(user: AccessTokenPayload): Promise<MyRecordingsResponse> {
  if ((user.role !== "teacher" && user.role !== "admin") || user.lessonScope) {
    throw new AppError(403, "forbidden", "Записи уроков доступны только персоналу");
  }
  const [rows, rawRows] = await Promise.all([
    repo.listRecordingsStartedBy(user.sub, user.schoolId),
    rawService.experimentalRecordingEnabled()
      ? rawService.listRawRecordingsStartedBy(user.sub, user.schoolId)
      : Promise.resolve([]),
  ]);
  const owned = [
    ...(await Promise.all(rows.map(toOwned))),
    ...(await Promise.all(rawRows.map(toOwnedRaw))),
  ].sort((a, b) => b.item.startedAt.localeCompare(a.item.startedAt));
  return { items: await denormalizeItems(user.schoolId, owned) };
}

const DEFAULT_ADMIN_PAGE_SIZE = 20;
const MAX_ADMIN_PAGE_SIZE = 100;
/** Внешняя ссылка (не для UI школы, а «унести за пределы приложения») — дольше обычной, но не бессрочно. */
const EXTERNAL_LINK_DEFAULT_TTL_SEC = 24 * 60 * 60;
const EXTERNAL_LINK_MAX_TTL_SEC = 7 * 24 * 60 * 60;

/**
 * Пользовательский запрос (2026-09-12) — страница администратора «Записи»:
 * весь архив школы одним списком (не по урокам), с заголовком урока и
 * именем учителя (батчем через `lessonsService`/`usersService` — без
 * прямого импорта их таблиц, CLAUDE.md). Только `admin` — это уже не
 * «записи моего урока», а инфраструктурная страница с местом на диске.
 */
export async function listAllRecordings(
  user: AccessTokenPayload,
  input: AdminRecordingsQuery,
): Promise<AdminRecordingsListResponse> {
  if (user.role !== "admin") {
    throw new AppError(403, "forbidden", "Страница записей доступна только администратору");
  }
  const pageSize = Math.min(Math.max(1, input.pageSize || DEFAULT_ADMIN_PAGE_SIZE), MAX_ADMIN_PAGE_SIZE);
  const page = Math.max(1, input.page || 1);
  const offset = (page - 1) * pageSize;
  const match = input.q ? await matchByText(user.schoolId, input.q) : undefined;
  const filter = { match, statuses: input.status ? [input.status] : undefined };
  if (!rawService.experimentalRecordingEnabled()) {
    const { rows, total } = await repo.listRecordingsForSchool(user.schoolId, { limit: pageSize, offset, ...filter });
    return { items: await denormalizeItems(user.schoolId, await Promise.all(rows.map(toOwned))), total };
  }
  // Экспериментальные записи — в том же архиве (пометка `method`). Две таблицы
  // сливаются по времени начала: берём из каждой первые offset+pageSize.
  const [egressPart, rawPart] = await Promise.all([
    repo.listRecordingsForSchool(user.schoolId, { limit: offset + pageSize, offset: 0, ...filter }),
    rawService.listRawRecordingsForSchool(user.schoolId, offset + pageSize, { status: input.status, match }),
  ]);
  const merged = [
    ...(await Promise.all(egressPart.rows.map(toOwned))),
    ...(await Promise.all(rawPart.rows.map(toOwnedRaw))),
  ]
    .sort((a, b) => b.item.startedAt.localeCompare(a.item.startedAt))
    .slice(offset, offset + pageSize);
  return { items: await denormalizeItems(user.schoolId, merged), total: egressPart.total + rawPart.total };
}

/** Поиск по архиву: название урока или имя того, кто начал запись. */
async function matchByText(schoolId: string, q: string): Promise<{ lessonIds: string[]; userIds: string[] }> {
  const [lessonIds, userIds] = await Promise.all([
    lessonsService.findLessonIdsByTitle(schoolId, q),
    usersService.findMemberIdsByName(schoolId, q),
  ]);
  return { lessonIds, userIds };
}

/** Запись и тот, кто её начал. */
interface OwnedRecording {
  item: RecordingWithDownload;
  startedBy: string;
}

const toOwned = async (row: RecordingRow): Promise<OwnedRecording> => ({
  item: await toWithDownload(row),
  startedBy: row.startedBy,
});

const toOwnedRaw = async (
  row: Parameters<typeof rawService.toRawWithDownloadAndPoster>[0],
): Promise<OwnedRecording> => ({
  item: await rawService.toRawWithDownloadAndPoster(row),
  startedBy: row.startedBy,
});

/** Докладывает `lessonTitle` и `teacherName` (кто начал запись) — общий шаг для списков и одной записи. */
async function denormalizeItems(
  schoolId: string,
  rows: OwnedRecording[],
): Promise<AdminRecordingsListResponse["items"]> {
  const lessonTitles = await lessonsService.getLessonTitles(
    schoolId,
    rows.map((r) => r.item.lessonId),
  );
  const names = await usersService.getUserNames(
    schoolId,
    rows.map((r) => r.startedBy),
  );
  return rows.map(({ item, startedBy }) => ({
    ...item,
    lessonTitle: lessonTitles.get(item.lessonId)?.title ?? "Урок удалён",
    teacherName: names.get(startedBy)?.fullName ?? "—",
  }));
}

/**
 * Одна запись по `id` — для страницы просмотра (§10.10 ТЗ, пользовательский
 * запрос 2026-09-14). Тот же денормализованный вид, что элемент списка, со
 * свежим presigned `url` (страницу могли открыть спустя время после списка).
 */
export async function getRecordingDetail(
  user: AccessTokenPayload,
  recordingId: string,
): Promise<AdminRecordingsListResponse["items"][number]> {
  if (user.role !== "admin") {
    throw new AppError(403, "forbidden", "Страница записей доступна только администратору");
  }
  const row = await repo.findRecordingById(recordingId, user.schoolId);
  if (!row) {
    const raw = await findRawForAdmin(recordingId, user.schoolId);
    if (!raw) throw new AppError(404, "not_found", "Запись не найдена");
    const [item] = await denormalizeItems(user.schoolId, [await toOwnedRaw(raw)]);
    return item!;
  }
  const [item] = await denormalizeItems(user.schoolId, [await toOwned(row)]);
  return item!;
}

/** Экспериментальная запись школы по id (страница «Записи»); метод выключен — нет. */
async function findRawForAdmin(id: string, schoolId: string) {
  return rawService.experimentalRecordingEnabled() ? rawService.findRawRecordingForSchool(id, schoolId) : null;
}

/** Место на диске (§10.10 ТЗ — «сколько места есть/занято») + отдельно сколько из занятого — именно записи. */
export async function getStorageUsage(user: AccessTokenPayload): Promise<StorageUsageResponse> {
  if (user.role !== "admin") {
    throw new AppError(403, "forbidden", "Место на диске доступно только администратору");
  }
  const [disk, recordingsBytes, rawBytes] = await Promise.all([
    getDiskUsage(),
    repo.sumRecordingsSizeForSchool(user.schoolId),
    rawService.experimentalRecordingEnabled() ? rawService.sumReadyRawSizeForSchool(user.schoolId) : Promise.resolve(0),
  ]);
  return { ...disk, recordingsBytes: recordingsBytes + rawBytes };
}

/**
 * Внешняя ссылка на скачивание — абсолютный URL (`PUBLIC_ORIGIN` + тот же
 * presigned-путь, что и обычная ссылка учителю), TTL длиннее дефолтного:
 * это ссылка «унести за пределы приложения» (§10.10 ТЗ), не для показа тут
 * же в интерфейсе.
 */
export async function createExternalDownloadLink(
  user: AccessTokenPayload,
  recordingId: string,
  ttlSeconds?: number,
): Promise<RecordingExternalLinkResponse> {
  if (user.role !== "admin") {
    throw new AppError(403, "forbidden", "Внешняя ссылка доступна только администратору");
  }
  const row = await repo.findRecordingById(recordingId, user.schoolId);
  let storageKey: string | null = row?.status === "ready" ? row.storageKey : null;
  if (!row) {
    const raw = await findRawForAdmin(recordingId, user.schoolId);
    if (raw?.status === "ready") storageKey = raw.outputKey;
  }
  if (!storageKey) {
    throw new AppError(404, "not_found", "Запись не найдена или ещё не готова");
  }
  const ttl = Math.min(Math.max(1, ttlSeconds || EXTERNAL_LINK_DEFAULT_TTL_SEC), EXTERNAL_LINK_MAX_TTL_SEC);
  const path = getSignedFileUrl(storageKey, ttl);
  return {
    url: new URL(path, env.PUBLIC_ORIGIN).toString(),
    expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
  };
}

/**
 * Ручное удаление записи админом (§10.10 ТЗ — «можно было удалять видео из
 * хранилища»), не дожидаясь ретеншна. Идущую прямо сейчас запись удалить
 * нельзя — сначала остановить (иначе egress напишет файл туда, где мы уже
 * ничего не ждём, и `applyEgressEvent` создаст висящую ссылку без файла).
 */
export async function adminDeleteRecording(
  user: AccessTokenPayload,
  recordingId: string,
): Promise<void> {
  if (user.role !== "admin") {
    throw new AppError(403, "forbidden", "Удаление записи доступно только администратору");
  }
  const row = await repo.findRecordingById(recordingId, user.schoolId);
  if (!row) {
    const raw = await findRawForAdmin(recordingId, user.schoolId);
    if (!raw) throw new AppError(404, "not_found", "Запись не найдена");
    await rawService.deleteRawRecording(raw);
    return;
  }
  if (ACTIVE_RECORDING_STATUSES.includes(row.status)) {
    throw new AppError(409, "recording_active", "Сначала остановите запись, потом можно удалить");
  }
  if (row.storageKey) {
    await deleteFile(row.storageKey);
    await removePoster(row.storageKey);
  }
  await repo.updateRecording(row.id, { status: "deleted", sizeBytes: null });
}

/**
 * Применить событие egress-вебхука (`egress_started`/`egress_updated`/
 * `egress_ended`). Идёт из rooms/livekit-webhook.ts. Подлинность уже
 * подтверждена подписью вебхука; здесь только маппинг в строку записи.
 */
export async function applyEgressEvent(input: {
  egressId: string;
  status: RecordingStatus;
  /** Из `fileResults[0]` в `egress_ended`. */
  fileSizeBytes?: number | null;
  fileDurationNanos?: bigint | number | null;
  endedAtEpochMs?: number | null;
}): Promise<void> {
  const row = await repo.findRecordingByEgressId(input.egressId);
  if (!row) return; // не наша запись или строка ещё не создана — пропускаем

  // Терминальный статус не откатываем более ранним (вебхуки могут прийти
  // не по порядку).
  if (isTerminal(row.status) && !isTerminal(input.status)) return;

  const patch: repo.RecordingUpdate = { status: input.status };

  if (input.status === "ready") {
    const durationSec =
      input.fileDurationNanos != null
        ? Math.round(Number(input.fileDurationNanos) / NANOS_PER_SEC)
        : row.durationSec;
    const endedAt = input.endedAtEpochMs ? new Date(input.endedAtEpochMs) : new Date();
    patch.durationSec = durationSec ?? null;
    patch.sizeBytes = input.fileSizeBytes ?? row.sizeBytes;
    patch.endedAt = endedAt;
    patch.expiresAt = await rawService.recordingExpiresAt(row.schoolId, endedAt);
    if (row.status !== "ready") {
      // Пережать после урока; пока идёт — учителю «обрабатывается» (toSummary).
      patch.compressState = "pending";
      patch.compressBlocking = true;
    }
  } else if (isTerminal(input.status)) {
    patch.endedAt = input.endedAtEpochMs ? new Date(input.endedAtEpochMs) : new Date();
  }

  await repo.updateRecording(row.id, patch);

  // Обложка — в фоне: вебхук не ждёт ffmpeg.
  if (input.status === "ready" && row.status !== "ready" && row.storageKey) {
    void enqueuePoster(row.storageKey, patch.durationSec ?? null);
  }

  // Запись перешла из активной в терминальную (egress завершил сам —
  // комната закрылась, лимит, сбой) — снять баннер согласия у всех.
  if (ACTIVE_RECORDING_STATUSES.includes(row.status) && isTerminal(input.status)) {
    roomsService.broadcastToLesson(row.lessonId, { type: "recording_status", active: false });
  }
}

/**
 * Обёртка над `applyEgressEvent` для сырого `EgressInfo` из вебхука
 * (rooms/livekit-webhook.ts). Держит распаковку protobuf-полей egress в
 * одном месте — модуль `rooms` не знает про формат egress.
 */
export async function applyEgressWebhook(info: EgressInfo): Promise<void> {
  const file = info.fileResults?.[0];
  await applyEgressEvent({
    egressId: info.egressId,
    status: egress.mapEgressStatus(info.status),
    fileSizeBytes: file?.size != null ? Number(file.size) : null,
    fileDurationNanos: file?.duration != null ? BigInt(file.duration) : null,
    endedAtEpochMs: info.endedAt ? Number(info.endedAt) / 1_000_000 : null,
  });
}

function isTerminal(status: RecordingStatus): boolean {
  return status === "ready" || status === "failed" || status === "aborted" || status === "deleted";
}

/**
 * Реконсиляция «зависших» записей: строка ещё `starting`/`recording`/
 * `processing`, а egress уже давно завершил (вебхук потерялся при
 * рестарте API — тот же класс проблемы, что `startDeckReconcileSweep`).
 */
export async function reconcileRecording(row: RecordingRow): Promise<void> {
  const info = await egress.getEgressInfo(row.egressId);
  if (!info) {
    // Egress о такой записи не знает (истёк из его истории) — если она у
    // нас всё ещё «активна», считаем прерванной.
    if (ACTIVE_RECORDING_STATUSES.includes(row.status)) {
      await repo.updateRecording(row.id, { status: "aborted", endedAt: new Date() });
    }
    return;
  }
  const status = egress.mapEgressStatus(info.status);
  const file = info.fileResults?.[0];
  await applyEgressEvent({
    egressId: row.egressId,
    status,
    fileSizeBytes: file?.size != null ? Number(file.size) : null,
    fileDurationNanos: file?.duration != null ? BigInt(file.duration) : null,
    endedAtEpochMs: info.endedAt ? Number(info.endedAt) / 1_000_000 : null,
  });
}

/** Записи моложе этого возраста не сверяем — их статус вот-вот придёт вебхуком. */
const RECONCILE_MIN_AGE_MS = 2 * 60 * 1000;

/**
 * Один проход сверки: все записи, застрявшие в `starting`/`recording`/
 * `processing`, сверяются с egress (`reconcileRecording`). Нужен, потому что
 * вебхук egress мог потеряться (рестарт API, 429 до 2026-10-11) — без сверки
 * запись навсегда оставалась «обрабатывается». Применяет те же правила, что
 * вебхук (`applyEgressEvent`), так что поведение записи не меняется.
 */
export async function runRecordingReconcileOnce(now = new Date()): Promise<number> {
  const rows = await repo.listUnsettledRecordings(new Date(now.getTime() - RECONCILE_MIN_AGE_MS));
  let checked = 0;
  for (const row of rows) {
    try {
      await reconcileRecording(row);
      checked += 1;
    } catch (err) {
      logTaskFailure("recordings.reconcile", err, { recordingId: row.id, egressId: row.egressId });
    }
  }
  return checked;
}

/**
 * Э10.4 — автоудаление по ретеншну (§10.10 ТЗ). Файл убираем через
 * StorageAdapter, строку оставляем в статусе `deleted` для журнала.
 */
export async function runRetentionCleanup(): Promise<number> {
  const expired = await repo.listExpiredRecordings();
  let deleted = 0;
  for (const row of expired) {
    try {
      if (row.storageKey) {
        await deleteFile(row.storageKey);
        await removePoster(row.storageKey);
      }
      await repo.updateRecording(row.id, { status: "deleted", sizeBytes: null });
      deleted += 1;
    } catch (err) {
      logTaskFailure("recordings.retention_cleanup", err, { recordingId: row.id });
    }
  }
  return deleted;
}

/**
 * Досчёт обложек: записи, готовые до появления обложек, и те, чей вебхук
 * пришёл, пока API лежал. Идёт тем же часовым свипом, по одной.
 */
export async function backfillPosters(): Promise<void> {
  const rows = await repo.listReadyRecordings();
  for (const row of rows) {
    if (row.storageKey && !(await posterExists(row.storageKey))) {
      await enqueuePoster(row.storageKey, row.durationSec);
    }
  }
}

// --- Свип ретеншна: тот же приём, что startDeckReconcileSweep (интервал,
//     unref, идемпотентный старт). Запускается из server.ts. ---
const RETENTION_SWEEP_INTERVAL_MS = 60 * 60 * 1000; // раз в час
let retentionTimer: ReturnType<typeof setInterval> | null = null;

export function startRecordingRetentionSweep(): void {
  if (retentionTimer) return;
  const sweep = () =>
    runRetentionCleanup()
      .catch((err: unknown) => logTaskFailure("recordings.retention_sweep", err))
      .then(() => backfillPosters())
      .catch((err: unknown) => logTaskFailure("recordings.poster_backfill", err));
  void sweep();
  retentionTimer = setInterval(() => void sweep(), RETENTION_SWEEP_INTERVAL_MS);
  retentionTimer.unref?.();
}

export function stopRecordingRetentionSweep(): void {
  if (retentionTimer) {
    clearInterval(retentionTimer);
    retentionTimer = null;
  }
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
}

// --- Автоостановка: запись без того, кто может её остановить ---

/**
 * Сколько запись может идти без учителя/админа/соведущего на связи.
 * Урок 2026-12-12: админ запустил запись и вышел из аккаунта, запись шла
 * дальше без конца — остановить её было некому (ученикам кнопка не
 * положена), а egress сам заканчивает только когда комната пуста.
 * 3 минуты — чтобы не обрывать запись, пока учитель обновляет страницу,
 * перезаходит или у него переподключается сеть.
 */
export const RECORDING_NO_STAFF_STOP_MS = 3 * 60 * 1000;
const AUTO_STOP_INTERVAL_MS = 30 * 1000;

/**
 * С какого момента у записи нет персонала на связи. Кеш, который можно
 * потерять: после рестарта API отсчёт начнётся заново (на 3 минуты позже).
 */
const noStaffSince = new Map<string, number>();

/** Один проход автоостановки; возвращает, сколько записей остановлено. */
export async function runRecordingAutoStopOnce(now = Date.now()): Promise<number> {
  const active = await repo.listAllActiveRecordings();
  const activeIds = new Set(active.map((r) => r.id));
  for (const id of noStaffSince.keys()) if (!activeIds.has(id)) noStaffSince.delete(id);
  let stopped = 0;
  for (const row of active) {
    try {
      if (await roomsService.hasConnectedStaff(row.lessonId)) {
        noStaffSince.delete(row.id);
        continue;
      }
      const since = noStaffSince.get(row.id);
      if (since === undefined) {
        noStaffSince.set(row.id, now);
        continue;
      }
      if (now - since < RECORDING_NO_STAFF_STOP_MS) continue;
      await stopRecordingRow(row);
      noStaffSince.delete(row.id);
      stopped += 1;
      logEvent("recording_auto_stopped", {
        lessonId: row.lessonId,
        recordingId: row.id,
        startedBy: row.startedBy,
        noStaffMs: now - since,
      });
    } catch (err) {
      logTaskFailure("recordings.auto_stop", err, { recordingId: row.id, lessonId: row.lessonId });
    }
  }
  return stopped;
}

let autoStopTimer: ReturnType<typeof setInterval> | null = null;

export function startRecordingAutoStopSweep(): void {
  if (autoStopTimer) return;
  const sweep = () => runRecordingAutoStopOnce().catch((err: unknown) => logTaskFailure("recordings.auto_stop_sweep", err));
  autoStopTimer = setInterval(() => void sweep(), AUTO_STOP_INTERVAL_MS);
  autoStopTimer.unref?.();
}

export function stopRecordingAutoStopSweep(): void {
  if (autoStopTimer) {
    clearInterval(autoStopTimer);
    autoStopTimer = null;
  }
  noStaffSince.clear();
}

// --- Сверка зависших записей с egress — тот же приём, раз в 2 минуты:
//     пользователь видит «обрабатывается» не дольше пары минут после того,
//     как egress закончил. Запускается вместе со свипом ретеншна. ---
const RECONCILE_SWEEP_INTERVAL_MS = 2 * 60 * 1000;
let reconcileTimer: ReturnType<typeof setInterval> | null = null;

export function startRecordingReconcileSweep(): void {
  if (reconcileTimer) return;
  const sweep = () =>
    runRecordingReconcileOnce().catch((err: unknown) => logTaskFailure("recordings.reconcile_sweep", err));
  reconcileTimer = setInterval(() => void sweep(), RECONCILE_SWEEP_INTERVAL_MS);
  reconcileTimer.unref?.();
}

// ─── Экспериментальная запись: API модуля для routes и других модулей ──────

export {
  claimRecordJob,
  claimRenderJob,
  experimentalRecordingEnabled,
  getJournalPage,
  getLessonRecordingMode,
  getRawRecordingDetail,
  getRawQueueSnapshot,
  getReplayData,
  recorderFinished,
  recorderHeartbeat,
  recoverWorker,
  renderFailed,
  renderFinished,
  renderHeartbeat,
  retryRawRender,
  runRawRetentionOnce,
  runRawSweepOnce,
  setLessonRecordingMode,
  startRawRecordingBackground,
  stopRawRecordingBackground,
  verifyInternalSecret,
} from "./raw-service.js";

/**
 * Вебхук LiveKit (`rooms/livekit-webhook.ts`) — в журнал экспериментальной
 * записи и стоп её при закрытии комнаты. Метод выключен — ничего не делает.
 */
export async function handleLivekitEventForRawRecording(event: {
  event: string;
  roomName: string | null;
  identity: string | null;
  trackSid: string | null;
  source: string | null;
  trackType: string | null;
}): Promise<void> {
  if (!rawService.experimentalRecordingEnabled() || !event.roomName) return;
  rawService.journalLivekitEvent(event.roomName, {
    event: event.event,
    identity: event.identity,
    trackSid: event.trackSid,
    source: event.source,
    trackType: event.trackType,
  });
  if (event.event === "room_finished") await rawService.handleRawRoomFinished(event.roomName);
}

/** Э15.6: секунд записи школы в этом календарном месяце — лимит тарифа и страница «Тариф». */
export const recordedSecondsThisMonth = (schoolId: string) => repo.recordedSecondsThisMonth(schoolId);

// --- Пережатие после урока (2026-12-21) ---
// egress пишет на лету до 3 Мбит/с (~1 ГБ за 45 мин). Воркер сборки
// (services/raw-recorder, режим render, ядра записи) пережимает файл в H.264
// CRF 23 — в ~9 раз меньше, на глаз без разницы — и заменяет его под тем же
// ключом атомарным rename.

const COMPRESS_CRF = 23;
const MAX_COMPRESS_ATTEMPTS = 3;
/**
 * Свежая запись прячется («обрабатывается») не дольше этого: если воркер
 * лежит, учитель всё равно получит исходный файл.
 */
const COMPRESS_HIDE_MAX_MS = 3 * 60 * 60 * 1000;

function compressHidesFile(row: RecordingRow, now = Date.now()): boolean {
  if (row.status !== "ready" || !row.compressBlocking) return false;
  if (row.compressState !== "pending" && row.compressState !== "running") return false;
  const ended = row.endedAt?.getTime() ?? now;
  return now - ended < COMPRESS_HIDE_MAX_MS;
}

export async function claimCompressJob(workerId: string): Promise<RecordingCompressJob | null> {
  await repo.failExhaustedCompressJobs(MAX_COMPRESS_ATTEMPTS);
  const leaseId = randomUUID();
  const row = await repo.claimCompressJob(leaseId, MAX_COMPRESS_ATTEMPTS);
  if (!row || !row.storageKey) return null;
  logEvent("recording_compress_claimed", { recordingId: row.id, attempt: row.compressAttempts, workerId });
  return {
    recordingId: row.id,
    leaseId,
    attempt: row.compressAttempts,
    storageKey: row.storageKey,
    crf: COMPRESS_CRF,
    durationSec: row.durationSec,
  };
}

export async function compressHeartbeat(id: string, leaseId: string): Promise<void> {
  if (!(await repo.touchCompressLease(id, leaseId))) {
    throw new AppError(409, "lease_lost", "Задание пережатия передано другому или завершено");
  }
}

export async function compressFinished(id: string, body: RecordingCompressFinishedRequest): Promise<void> {
  const ok = await repo.finishCompress(id, body.leaseId, {
    state: "done",
    ...(body.replaced ? { sizeBytes: body.sizeBytes } : {}),
    originalSizeBytes: body.originalSizeBytes,
  });
  if (!ok) throw new AppError(409, "lease_lost", "Задание пережатия передано другому или завершено");
  logEvent("recording_compressed", {
    recordingId: id,
    replaced: body.replaced,
    sizeBytes: body.sizeBytes,
    originalSizeBytes: body.originalSizeBytes,
  });
}

export async function compressFailed(id: string, body: RecordingCompressFailedRequest): Promise<void> {
  const ok = await repo.finishCompress(id, body.leaseId, { state: body.retryable ? "pending" : "failed" });
  if (!ok) throw new AppError(409, "lease_lost", "Задание пережатия передано другому или завершено");
  logTaskFailure("recordings.compress", new Error(body.error), { recordingId: id, retryable: body.retryable });
}
