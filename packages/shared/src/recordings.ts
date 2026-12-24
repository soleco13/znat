import { z } from "zod";
import type { PublicMaterial } from "./materials.js";
import type { ActivityProgress } from "./activities.js";

/**
 * Э10 — Запись уроков (§10.4 ТЗ). Формат — общий для фронта и бэка, без
 * логики (CLAUDE.md). Запись идёт через LiveKit Egress на ВТОРОЙ машине
 * (RoomComposite съедает 2–6 CPU + headless-Chrome, на монолит не
 * помещается) — эти схемы описывают то, что API отдаёт клиенту, а не то,
 * как устроен egress.
 */

/**
 * Жизненный цикл записи. Сжатая проекция `livekit.EgressStatus` (7
 * значений) на то, что различает пользователь:
 * - `starting`   — egress запрошен, файл ещё не пишется (EGRESS_STARTING)
 * - `recording`  — идёт запись (EGRESS_ACTIVE)
 * - `processing` — запись остановлена, файл финализируется/выгружается
 *                  (EGRESS_ENDING)
 * - `ready`      — файл в хранилище, доступен по presigned-ссылке
 *                  (EGRESS_COMPLETE)
 * - `failed`     — egress упал или уперся в лимит
 *                  (EGRESS_FAILED / EGRESS_LIMIT_REACHED)
 * - `aborted`    — остановлен до появления пригодного файла (EGRESS_ABORTED)
 * - `deleted`    — файл удалён по ретеншну (30–90 дней), строка оставлена
 *                  для журнала; своего значения в EgressStatus нет
 */
export const recordingStatusSchema = z.enum([
  "starting",
  "recording",
  "processing",
  "ready",
  "failed",
  "aborted",
  "deleted",
]);
export type RecordingStatus = z.infer<typeof recordingStatusSchema>;

/** Статусы, в которых запись ещё «живая» на стороне egress (можно/нужно останавливать). */
export const ACTIVE_RECORDING_STATUSES: readonly RecordingStatus[] = ["starting", "recording"];

/** Терминальные статусы — egress больше ничего с записью не сделает. */
export const TERMINAL_RECORDING_STATUSES: readonly RecordingStatus[] = [
  "ready",
  "failed",
  "aborted",
  "deleted",
];

export const recordingSummarySchema = z.object({
  id: z.string().uuid(),
  lessonId: z.string().uuid(),
  status: recordingStatusSchema,
  /** Длительность готового файла. `null`, пока запись не финализирована. */
  durationSec: z.number().int().nonnegative().nullable(),
  /** Размер файла в хранилище. `null` до финализации и после удаления по ретеншну. */
  sizeBytes: z.number().int().nonnegative().nullable(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  /**
   * Когда файл будет удалён по ретеншну (§10.10 ТЗ: «ретеншн 90 дней»).
   * `null`, если запись ещё не `ready` или уже `deleted`.
   */
  expiresAt: z.string().datetime().nullable(),
  /**
   * Каким методом записано (docs/experimental-recording.md). Нет поля —
   * основная запись Egress; `experimental` — новая архитектура, строка
   * `raw_recordings`, статус спроецирован на шкалу выше.
   */
  method: z.enum(["egress", "experimental"]).optional(),
});
export type RecordingSummary = z.infer<typeof recordingSummarySchema>;

/**
 * Запись вместе с presigned-ссылкой на скачивание (§10.10 ТЗ: «только
 * presigned URL с TTL 1 час, доступ по роли, ученикам — нет»). `url` !==
 * null только при `status === "ready"` И роль запросившего это позволяет
 * (проверяется на сервере, не здесь).
 */
export const recordingWithDownloadSchema = recordingSummarySchema.extend({
  // Не `.url()`: `getSignedFileUrl` (storage/service.ts) отдаёт путь вида
  // `/files/<key>?exp=...&sig=...` относительно текущего origin — так же,
  // как для материалов/канваса/слайдов, а не абсолютный URL.
  url: z.string().nullable(),
  /** Момент протухания `url`. `null`, если `url === null`. */
  urlExpiresAt: z.string().datetime().nullable(),
  /** Кадр из записи для обложки (JPEG, тот же TTL, что у `url`). `null`, пока не посчитан. */
  posterUrl: z.string().nullable(),
});
export type RecordingWithDownload = z.infer<typeof recordingWithDownloadSchema>;

export const lessonRecordingsResponseSchema = z.object({
  /** Идёт ли запись прямо сейчас — для баннера согласия и кнопки «Стоп». */
  active: recordingSummarySchema.nullable(),
  /** Записи урока, новые сверху: админу — все, учителю — только начатые им самим. */
  recordings: z.array(recordingWithDownloadSchema),
  /**
   * Школе разрешена экспериментальная запись (docs/experimental-recording.md)
   * — в диалоге старта есть кнопка «Тестовая запись». Нет поля — нельзя.
   */
  experimentalAvailable: z.boolean().optional(),
});
export type LessonRecordingsResponse = z.infer<typeof lessonRecordingsResponseSchema>;

/**
 * Э10.3 — старт записи. Тело пустое: что и как писать (layout, битрейт,
 * формат) — решает сервер по конфигу, не клиент. Ответ — созданная
 * запись в статусе `starting`.
 */
/**
 * Тело старта (необязательное). `test: true` — тестовая запись: только
 * экспериментальным методом, без Egress; только для школ, допущенных на
 * сервере (`RECORDING_EXPERIMENTAL_SCHOOL_IDS`).
 */
export const startRecordingRequestSchema = z.object({ test: z.boolean().optional() });
export type StartRecordingRequest = z.infer<typeof startRecordingRequestSchema>;

export const startRecordingResponseSchema = recordingSummarySchema;
export type StartRecordingResponse = z.infer<typeof startRecordingResponseSchema>;

export const stopRecordingResponseSchema = recordingSummarySchema;
export type StopRecordingResponse = z.infer<typeof stopRecordingResponseSchema>;

/**
 * Э10.6 — recorder-токен. Минтится ОДИН раз при старте RoomComposite Egress
 * вместе с LiveKit access-токеном (`apps/api/recordings/service.ts`) и уходит
 * headless-Chrome шаблону записи (`/egress`) через `customBaseUrl` — тот же
 * приём, что `GUEST_CANVAS_TOKEN_MARKER`, но recorder не прячет токен за
 * куку (страница `/egress` не публичная, читает свой же query-параметр).
 *
 * Даёт read-only доступ ровно к тому, что нужно для композитинга кадра
 * записи — WS-сигналам стейджа урока, доске (Hocuspocus, read-only),
 * агрегированному виду текущего задания (`RecorderActivityView` ниже).
 * НЕ персонал: не проходит `app.authenticate`/`requireRole`, не видит
 * ключи ответов, не попадает в presence/посещаемость урока.
 */
export const recorderTokenPayloadSchema = z.object({
  typ: z.literal("recorder"),
  lessonId: z.string().uuid(),
  /**
   * `recordings.id` (наш собственный UUID, не LiveKit `egressId`) — минтится
   * ДО вызова `startRoomCompositeEgress`, потому что сам `egressId` LiveKit
   * выдаёт только в ответ на этот вызов, а токен должен уйти внутрь его
   * параметров (`customBaseUrl`). Токен привязан к одному запуску записи.
   */
  recordingId: z.string().uuid(),
});
export type RecorderTokenPayload = z.infer<typeof recorderTokenPayloadSchema>;

/**
 * Ответ `GET /activities/:id/recorder-view` — «лист с заданиями» в записи
 * урока, когда стейдж = activity. Решение пользователя (2026-09-11):
 * учительский вид мониторинга — материал БЕЗ ключей ответов
 * (`stripMaterialAnswerKeys`) + агрегированный прогресс класса, ни одного
 * личного ответа ученика и ни одного ключа.
 */
export interface RecorderActivityView {
  activityId: string;
  materialTitle: string;
  material: PublicMaterial;
  progress: ActivityProgress;
}

/**
 * Пользовательский запрос (2026-09-12): страница администратора для
 * управления видеозаписями всей школы — сколько занято места на диске,
 * список всех записей (не только одного урока), внешняя ссылка на
 * скачивание, ручное удаление. `lessonTitle`/`teacherName` — денормализованы
 * сервером (`recordings/service.ts`, батч через `lessonsService`/
 * `usersService` — без прямого импорта чужих таблиц, CLAUDE.md), чтобы
 * страница не делала по запросу на каждую запись.
 */
export const adminRecordingSummarySchema = recordingWithDownloadSchema.extend({
  lessonTitle: z.string(),
  teacherName: z.string(),
});
export type AdminRecordingSummary = z.infer<typeof adminRecordingSummarySchema>;

/**
 * `GET /admin/recordings` — архив школы. Поиск и отбор делает сервер: в
 * архиве тысячи записей, и поиск по загруженной странице молча терял бы старые.
 */
export const adminRecordingsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
  /** Название урока или имя того, кто начал запись. */
  q: z.string().trim().max(100).optional(),
  status: recordingStatusSchema.optional(),
});
export type AdminRecordingsQuery = z.infer<typeof adminRecordingsQuerySchema>;

export const adminRecordingsListResponseSchema = z.object({
  items: z.array(adminRecordingSummarySchema),
  total: z.number().int().nonnegative(),
});
/** `GET /recordings` — записи, которые начал сам учитель, по всем аудиториям (решение владельца 2026-12-23). */
export const myRecordingsResponseSchema = z.object({ items: z.array(adminRecordingSummarySchema) });
export type MyRecordingsResponse = z.infer<typeof myRecordingsResponseSchema>;

export type AdminRecordingsListResponse = z.infer<typeof adminRecordingsListResponseSchema>;

/**
 * Пользовательский запрос (2026-09-14): страница просмотра одной записи —
 * тот же денормализованный вид, что элемент списка `adminRecordingSummarySchema`,
 * но по одному `id`, со свежим presigned `url` (список мог быть загружен
 * давно, TTL ссылки короче времени жизни страницы).
 */
export const adminRecordingDetailResponseSchema = adminRecordingSummarySchema;
export type AdminRecordingDetailResponse = z.infer<typeof adminRecordingDetailResponseSchema>;

/**
 * Место на диске под хранилище (`STORAGE_ROOT`, см. `storage/service.ts`).
 * Это место ВСЕГО тома (там же живут материалы/слайды/канвас-загрузки, не
 * только записи) — `recordingsBytes` отдельно показывает, сколько из
 * занятого — именно записи уроков, для которых и открыта эта страница.
 */
export const storageUsageResponseSchema = z.object({
  totalBytes: z.number().nonnegative(),
  usedBytes: z.number().nonnegative(),
  freeBytes: z.number().nonnegative(),
  recordingsBytes: z.number().nonnegative(),
});
export type StorageUsageResponse = z.infer<typeof storageUsageResponseSchema>;

/**
 * Внешняя ссылка на скачивание — абсолютный URL (с `PUBLIC_ORIGIN`), в
 * отличие от `recordingWithDownloadSchema.url` (относительный путь для
 * фронта того же origin). TTL длиннее обычного — ссылку админ отправляет
 * за пределы приложения не мгновенно.
 */
export const recordingExternalLinkResponseSchema = z.object({
  url: z.string().url(),
  expiresAt: z.string().datetime(),
});
export type RecordingExternalLinkResponse = z.infer<typeof recordingExternalLinkResponseSchema>;

/**
 * Пережатие готовой записи после урока (2026-12-21). Внутренний протокол
 * воркера сборки (services/raw-recorder, режим render) — те же правила, что
 * у рендера экспериментальной записи: взять задание, продлевать лизу, отчитаться.
 */
export const recordingCompressClaimRequestSchema = z.object({ workerId: z.string().min(1).max(200) });
export type RecordingCompressClaimRequest = z.infer<typeof recordingCompressClaimRequestSchema>;

export const recordingCompressJobSchema = z.object({
  recordingId: z.string().uuid(),
  leaseId: z.string().min(1),
  attempt: z.number().int().positive(),
  /** Ключ файла в хранилище; результат кладётся под тем же ключом. */
  storageKey: z.string().min(1),
  /** Качество H.264 (CRF): меньше — лучше и тяжелее. */
  crf: z.number().int().min(15).max(35),
  durationSec: z.number().int().nonnegative().nullable(),
});
export type RecordingCompressJob = z.infer<typeof recordingCompressJobSchema>;

export const recordingCompressHeartbeatRequestSchema = z.object({ leaseId: z.string().min(1) });
export type RecordingCompressHeartbeatRequest = z.infer<typeof recordingCompressHeartbeatRequestSchema>;

export const recordingCompressFinishedRequestSchema = z.object({
  leaseId: z.string().min(1),
  /** `true` — файл заменён пережатым; `false` — пережатый вышел не меньше, оставлен исходный. */
  replaced: z.boolean(),
  sizeBytes: z.number().int().nonnegative(),
  originalSizeBytes: z.number().int().nonnegative(),
  durationSec: z.number().nonnegative().nullable(),
});
export type RecordingCompressFinishedRequest = z.infer<typeof recordingCompressFinishedRequestSchema>;

export const recordingCompressFailedRequestSchema = z.object({
  leaseId: z.string().min(1),
  error: z.string().max(4000),
  retryable: z.boolean(),
});
export type RecordingCompressFailedRequest = z.infer<typeof recordingCompressFailedRequestSchema>;
