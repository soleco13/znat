/**
 * Выдача заданий на уроке (Э8.6 → Э12.5, §7.3/§8 ТЗ, §1.3 план-ТЗ).
 * Единственный экспорт модуля.
 *
 * **Задание уходит каждому ученику индивидуально, не через Y.Doc урока**
 * (DoD Э8.6: «ученик не видит ответы соседа»). `POST /lessons/:id/activities`
 * заводит строку `activities` и шлёт в WS-канал урока (модуль `rooms`, не
 * Yjs) короткий сигнал `activity_started`. Дальше каждый клиент сам зовёт
 * `GET /activities/:id/my` — получает свою копию материала БЕЗ ключей
 * ответов (`stripMaterialAnswerKeys`, Э8.1), со своим `attemptId` и своим
 * порядком перемешанных вариантов.
 *
 * **Э12.5 — личность отвечающего.** У учеников новой модели нет аккаунта:
 * они входят по ссылке урока с введённым именем (Э12.4). Ответы на задания
 * привязаны к строке участника урока (`lesson_participants`,
 * `responses.participant_id`), а не к `users.id`. «Каноническую» строку
 * участника (стабильную на всё время урока, переживающую переподключения)
 * выдаёт `roomsService.ensureParticipant` — единственная точка входа
 * (правило модульности CLAUDE.md). Отвечать может только гость-ученик;
 * персонал (учитель/админ) задание запускает и разбирает, но не проходит.
 *
 * Область «логика прав доступа» + «движок проверки заданий» (§ «Что не
 * делегировать вслепую» CLAUDE.md) — `assertLessonTeacher`/
 * `assertActivityOwner`/`assertLessonActorAccess`/`submitActivity` ниже
 * читать построчно.
 */
import { createHash } from "node:crypto";
import {
  stripMaterialAnswerKeys,
  type AccessTokenPayload,
  type ActivityDto,
  type CreateActivityRequest,
  type Material,
  type MyActivity,
  type SaveResponseRequest,
  type SaveResponseResult,
  type ActivityProgress,
  type StudentProgress,
  type ActivityStudentAttempt,
  type ActivityAnalytics,
  type QuestionAnalytics,
  type QuestionResponse,
  type ActivityReview,
  type StartReviewResult,
  type ReviewQuestionResponses,
  type ReviewStudentResponse,
  type PushAnswerToBoardRequest,
  type SubmitActivityResult,
  type SubmitFeedbackItem,
  type TeacherFeedbackItem,
  type GradingQueueItem,
  type GradeManualResponseRequest,
  type GradeManualResponseResult,
  type MaterialAnnotationsResponse,
  type SaveAnnotationsRequest,
  type RecorderActivityView,
} from "@school/shared";
import { buildDistribution, formatResponseText } from "./analytics.js";
import { AppError } from "../../plugins/errors.js";
import { redis } from "../../db/redis.js";
import type { LessonActor } from "../guests/service.js";
import * as lessonsService from "../lessons/service.js";
import * as materialsService from "../materials/service.js";
import * as roomsService from "../rooms/service.js";
import * as canvasService from "../canvas/service.js";
import * as repo from "./repo.js";
import type { ActivityRow } from "./repo.js";

/** Namespace для name-based UUID (RFC 4122 §4.3) — привязка `attemptId` к тройке (активность, участник, номер попытки). */
const ATTEMPT_NAMESPACE = "a1e4d2c7-3b8f-4e6a-9d0c-5f7b1a2e8c34";

/** TTL метки старта попытки в Redis — «кеш, который можно потерять» (§ Железные правила): при потере таймер стартует заново, абсолютный `deadline` в БД от этого не страдает. */
const ATTEMPT_START_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Детерминированный UUID v5 (SHA-1) — один и тот же `attemptId` для одной
 * тройки (activityId, participantId, attemptNumber) без отдельной таблицы
 * `attempts` (Э8.2 сознательно её не завёл). `participantId` — id
 * «канонической» строки участника урока (`lesson_participants.id`),
 * стабильной пока жива гостевая сессия. Стабильность важна: `attemptId` —
 * сид перемешивания вариантов (Э8.1), перезагрузка страницы посреди попытки
 * не должна менять порядок ответов под рукой у ученика.
 */
export function deriveAttemptId(
  activityId: string,
  participantId: string,
  attemptNumber: number,
): string {
  const ns = Buffer.from(ATTEMPT_NAMESPACE.replace(/-/g, ""), "hex");
  const name = `${activityId}:${participantId}:${attemptNumber}`;
  const h = createHash("sha1").update(ns).update(name, "utf8").digest();
  const b = Buffer.alloc(16);
  h.copy(b, 0, 0, 16);
  b.writeUInt8((b.readUInt8(6) & 0x0f) | 0x50, 6); // версия 5
  b.writeUInt8((b.readUInt8(8) & 0x3f) | 0x80, 8); // вариант RFC 4122
  const hex = b.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function toDto(row: ActivityRow): ActivityDto {
  return {
    id: row.id,
    lessonId: row.lessonId,
    materialId: row.materialId,
    materialVersion: row.materialVersion,
    deadline: row.deadline ? row.deadline.toISOString() : null,
    timerSeconds: row.timerSeconds,
    revealResults: row.revealResults,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
  };
}

// ─── Права доступа (§ «Что не делегировать вслепую» CLAUDE.md) ────────────

/** Управлять заданиями урока может только его учитель или админ. Читать построчно. */
async function assertLessonTeacher(user: AccessTokenPayload, lessonId: string) {
  // Гость с правами учителя — только в своём уроке (`plugins/authenticate.ts`).
  if (user.lessonScope && user.lessonScope !== lessonId) {
    throw new AppError(403, "forbidden", "Запускать задания в уроке может только его учитель");
  }
  const lesson = await lessonsService.getLesson(user.schoolId, lessonId);
  if (user.role === "admin") return lesson;
  if (user.role === "teacher" && lesson.teacherIds.includes(user.sub)) return lesson;
  throw new AppError(403, "forbidden", "Запускать задания в уроке может только его учитель");
}

/**
 * Управлять УЖЕ СУЩЕСТВУЮЩЕЙ активностью — админ либо учитель урока
 * (Э12.5: активность всегда на уроке, режима `homework` больше нет).
 * Читать построчно.
 */
async function assertActivityOwner(user: AccessTokenPayload, activity: ActivityRow): Promise<void> {
  if (user.lessonScope && user.lessonScope !== activity.lessonId) {
    throw new AppError(403, "forbidden", "Управлять заданием урока может только его учитель");
  }
  if (user.role === "admin") return;
  const lesson = await lessonsService.getLesson(user.schoolId, activity.lessonId);
  if (user.role === "teacher" && lesson.teacherIds.includes(user.sub)) return;
  throw new AppError(403, "forbidden", "Управлять заданием урока может только его учитель");
}

/**
 * Доступ actor'а (Э12.4) к уроку задания — для эндпоинтов, доступных и
 * гостю-ученику, и персоналу (`GET /activities/:id/my`, `/responses`,
 * `/submit`, `GET /review`, список заданий урока). Читать построчно:
 *  - гость: его сессия жёстко привязана к одному `lessonId` (подписанный
 *    JWT, проверен `resolveLessonActor`) — сверяем, что это тот же урок;
 *  - staff/admin: любой урок школы;
 *  - staff/teacher: только свой урок;
 *  - staff/methodist: к заданиям урока не допускается.
 */
async function assertLessonActorAccess(actor: LessonActor, lessonId: string): Promise<void> {
  if (actor.kind === "guest") {
    if (actor.lessonId !== lessonId) {
      throw new AppError(403, "forbidden", "Гостевая сессия относится к другому уроку");
    }
    return;
  }
  const lesson = await lessonsService.getLesson(actor.schoolId, lessonId);
  if (actor.role === "admin") return;
  if (actor.role === "teacher" && lesson.teacherIds.includes(actor.participantId)) return;
  throw new AppError(403, "forbidden", "Нет доступа к заданиям этого урока");
}

async function loadActivityForSchool(activityId: string, schoolId: string): Promise<ActivityRow> {
  const row = await repo.findActivityById(activityId);
  // Чужая школа — отвечаем 404, а не 403: существование активности другой школы наружу не подтверждаем.
  if (!row || row.schoolId !== schoolId) {
    throw new AppError(404, "activity_not_found", "Задание не найдено");
  }
  return row;
}

/** Активность + проверка, что actor вправе её видеть/проходить. */
async function loadActivityForActor(actor: LessonActor, activityId: string): Promise<ActivityRow> {
  const activity = await loadActivityForSchool(activityId, actor.schoolId);
  await assertLessonActorAccess(actor, activity.lessonId);
  return activity;
}

/**
 * Активность, привязанная к уроку по `lessonId`, а не по школе — для
 * recorder'а (Э10.6): у него нет `schoolId` (это не персонал), только
 * `lessonId` из подписанного recorder-токена. Чужой урок — 404, тот же
 * приём, что и `loadActivityForSchool` (наружу не подтверждаем, что
 * активность вообще существует).
 */
async function loadActivityForLesson(activityId: string, lessonId: string): Promise<ActivityRow> {
  const row = await repo.findActivityById(activityId);
  if (!row || row.lessonId !== lessonId) {
    throw new AppError(404, "activity_not_found", "Задание не найдено");
  }
  return row;
}

/** Только гость-ученик проходит задание (персонал его запускает/разбирает). */
function assertGuest(actor: LessonActor): asserts actor is Extract<LessonActor, { kind: "guest" }> {
  if (actor.kind !== "guest") {
    throw new AppError(403, "forbidden", "Проходить задание может только ученик");
  }
}

// ─── Запуск и список ────────────────────────────────────────────────────

export async function createActivity(
  user: AccessTokenPayload,
  lessonId: string,
  input: CreateActivityRequest,
): Promise<ActivityDto> {
  await assertLessonTeacher(user, lessonId);

  // Закрепляем ИМЕННО ту версию, что учитель видит сейчас (Э8.2): разбор и
  // пересчёт баллов после публикации новой версии (Э9.8) должны сверяться
  // с тем содержимым, которое реально увидит ученик.
  const loaded = await materialsService.getLatestMaterial(user.schoolId, input.materialId, user.sub);

  const deadline = input.deadline ? new Date(input.deadline) : null;
  if (deadline && Number.isNaN(deadline.getTime())) {
    throw new AppError(400, "bad_deadline", "Некорректный дедлайн");
  }

  const id = await repo.insertActivity({
    materialVersionId: loaded.versionId,
    lessonId,
    assignedBy: user.sub,
    deadline,
    timerSeconds: input.timerSeconds ?? null,
    revealResults: input.revealResults ?? true,
  });

  const row = await repo.findActivityById(id);
  if (!row) throw new AppError(500, "activity_lost", "Активность не найдена сразу после создания");

  // Сигнал «откройте задание» — по WS-каналу урока, НЕ через Y.Doc. Сам
  // материал и ответы этот канал не переносит (см. докстринг файла).
  await roomsService.setCurrentActivity(lessonId, id);
  roomsService.broadcastToLesson(lessonId, { type: "activity_started", activityId: id });

  return toDto(row);
}

export async function listLessonActivities(
  actor: LessonActor,
  lessonId: string,
): Promise<ActivityDto[]> {
  await assertLessonActorAccess(actor, lessonId);
  const rows = await repo.listActivitiesByLesson(lessonId);
  return rows.map(toDto);
}

/**
 * Индивидуальная копия задания для ОДНОГО ученика — своя на попытку, без
 * ключей ответов. Возвращает и ранее сохранённые черновики этой же попытки
 * (Э8.7), чтобы перезагрузка страницы не теряла ответы.
 */
export async function getMyActivity(actor: LessonActor, activityId: string): Promise<MyActivity> {
  assertGuest(actor);
  const activity = await loadActivityForActor(actor, activityId);
  const participant = await roomsService.ensureParticipant(actor, activity.lessonId);

  const { attemptNumber, attemptId } = await resolveAttempt(activityId, participant.id);
  const startedAt = await ensureAttemptStart(attemptId);

  const loaded = await materialsService.getMaterialVersion(activity.materialVersionId);
  const publicMaterial = stripMaterialAnswerKeys(loaded.material, attemptId);

  const saved = await repo.findResponsesByAttempt(attemptId);
  const savedResponses: MyActivity["savedResponses"] = {};
  for (const r of saved) savedResponses[r.questionId] = r.response;

  const [submittedAt, currentBlockId] = await Promise.all([
    repo.attemptSubmittedAt(attemptId),
    redis.get(attemptPositionKey(attemptId)),
  ]);

  // Итог ручной проверки — после сдачи и только если результаты открыты,
  // как и баллы сабмита (`revealResults`).
  const teacherFeedback: TeacherFeedbackItem[] = [];
  if (submittedAt && activity.revealResults) {
    for (const g of await repo.findManualGradesByAttempt(attemptId)) {
      const question = findQuestion(loaded.material, g.questionId);
      if (!question) continue;
      teacherFeedback.push({
        questionId: g.questionId,
        score: g.score,
        maxScore: question.points,
        comment: g.comment,
        gradedAt: g.gradedAt.toISOString(),
      });
    }
  }

  return {
    activityId,
    attemptId,
    attemptNumber,
    deadline: activity.deadline ? activity.deadline.toISOString() : null,
    timerSeconds: activity.timerSeconds,
    startedAt,
    material: publicMaterial,
    savedResponses,
    submittedAt: submittedAt ? submittedAt.toISOString() : null,
    currentBlockId: currentBlockId ?? null,
    teacherFeedback,
  };
}

/**
 * Текущая попытка участника по активности. `attemptNumber` = наибольший
 * существующий или 1. Один и тот же результат у `getMyActivity` и
 * `saveResponse` — черновик пишется в ту же попытку, что отдаётся плееру.
 */
async function resolveAttempt(
  activityId: string,
  participantId: string,
): Promise<{ attemptNumber: number; attemptId: string }> {
  const attemptNumber = Math.max(await repo.maxAttemptNumber(activityId, participantId), 1);
  return { attemptNumber, attemptId: deriveAttemptId(activityId, participantId, attemptNumber) };
}

function findQuestion(material: Material, questionId: string) {
  for (const block of material.blocks) {
    if (block.type === "question" && block.id === questionId) return block;
  }
  return null;
}

/**
 * Автосохранение черновика одного ответа (Э8.7, §8 ТЗ). DoD: «обрыв связи не
 * теряет ответы» — идемпотентный upsert по `(attemptId, questionId)`,
 * клиент шлёт раз в ~5 сек и при потере фокуса/выгрузке вкладки.
 *
 * Черновик НЕ оценивается (движок Э8.3 — на сабмите). Тип ответа сверяется
 * с типом взаимодействия вопроса по ЗАКРЕПЛЁННОЙ версии материала — плеер не
 * может подсунуть ответ не того типа, а `gradeResponse` (Э8.3) бросил бы на
 * таком рассогласовании.
 */
export async function saveResponse(
  actor: LessonActor,
  activityId: string,
  input: SaveResponseRequest,
): Promise<SaveResponseResult> {
  assertGuest(actor);
  const activity = await loadActivityForActor(actor, activityId);
  const participant = await roomsService.ensureParticipant(actor, activity.lessonId);

  if (activity.deadline && activity.deadline.getTime() < Date.now()) {
    throw new AppError(409, "deadline_passed", "Дедлайн прошёл — ответы больше не принимаются");
  }

  const loaded = await materialsService.getMaterialVersion(activity.materialVersionId);
  const question = findQuestion(loaded.material, input.questionId);
  if (!question) {
    throw new AppError(404, "question_not_found", "Вопрос не найден в материале");
  }
  if (question.interaction.type !== input.response.type) {
    throw new AppError(
      400,
      "response_type_mismatch",
      `Тип ответа (${input.response.type}) не соответствует типу вопроса (${question.interaction.type})`,
    );
  }

  const { attemptNumber, attemptId } = await resolveAttempt(activityId, participant.id);
  if (await repo.attemptSubmittedAt(attemptId)) {
    throw new AppError(409, "already_submitted", "Работа уже сдана — ответы больше нельзя менять");
  }
  const startedAt = await ensureAttemptStart(attemptId);
  if (isTimerExpired(activity.timerSeconds, startedAt, Date.now())) {
    throw new AppError(409, "time_is_up", "Время на задание вышло — сдайте работу");
  }

  const savedAt = await repo.upsertDraftResponse({
    attemptId,
    activityId,
    materialId: activity.materialId,
    lessonId: activity.lessonId,
    participantId: participant.id,
    questionId: input.questionId,
    response: input.response,
    attemptNumber,
    timeSpentMs: input.timeSpentMs ?? 0,
  });

  return { saved: true, savedAt: savedAt.toISOString() };
}

/** Запас на задержку сети: автосохранение, отправленное в последнюю секунду, не теряется. */
const TIMER_GRACE_MS = 30_000;

/**
 * Таймер раньше считал только клиент — ответы принимались и после конца
 * времени. Сдать работу после таймера можно (клиент сдаёт её сам по
 * истечении), менять ответы — нет.
 */
export function isTimerExpired(timerSeconds: number | null, startedAtIso: string, nowMs: number): boolean {
  if (timerSeconds == null) return false;
  const startedMs = Date.parse(startedAtIso);
  if (Number.isNaN(startedMs)) return false;
  return nowMs > startedMs + timerSeconds * 1000 + TIMER_GRACE_MS;
}

function attemptStartKey(attemptId: string): string {
  return `activity:attempt-start:${attemptId}`;
}

/** Ключ «на каком слайде ученик» (доп. Э13) — кеш, потеря = открыть с первого слайда. */
function attemptPositionKey(attemptId: string): string {
  return `activity:attempt-pos:${attemptId}`;
}

/** TTL позиции слайда — как у метки старта попытки: попытка живёт не дольше. */
const ATTEMPT_POSITION_TTL_SECONDS = ATTEMPT_START_TTL_SECONDS;

/**
 * Ученик сообщает, на каком слайде материала он сейчас (доп. Э13, материал
 * слайдами). `blockId` — id первого блока слайда (переживает перенарезку).
 * Хранится в Redis с TTL — «кеш, который можно потерять» (§ Железные
 * правила): потеря просто открывает учителю материал с первого слайда.
 */
export async function saveMyPosition(
  actor: LessonActor,
  activityId: string,
  blockId: string,
): Promise<void> {
  assertGuest(actor);
  const activity = await loadActivityForActor(actor, activityId);
  const participant = await roomsService.ensureParticipant(actor, activity.lessonId);
  const { attemptId } = await resolveAttempt(activityId, participant.id);
  await redis.set(attemptPositionKey(attemptId), blockId, "EX", ATTEMPT_POSITION_TTL_SECONDS);
}

/** Позиции слайда перечисленных участников (по первой попытке — как `openedParticipantIds`). */
async function participantPositions(
  activityId: string,
  participantIds: string[],
): Promise<Map<string, string>> {
  if (participantIds.length === 0) return new Map();
  const keys = participantIds.map((pid) =>
    attemptPositionKey(deriveAttemptId(activityId, pid, 1)),
  );
  const values = await redis.mget(keys);
  const positions = new Map<string, string>();
  participantIds.forEach((pid, i) => {
    const v = values[i];
    if (v != null) positions.set(pid, v);
  });
  return positions;
}

/** Момент старта попытки — точка отсчёта таймера. Пишется один раз (NX), переживает перезагрузку; потеря Redis = таймер стартует заново (deadline в БД абсолютный, не страдает). */
async function ensureAttemptStart(attemptId: string): Promise<string> {
  const key = attemptStartKey(attemptId);
  const now = new Date().toISOString();
  await redis.set(key, now, "EX", ATTEMPT_START_TTL_SECONDS, "NX");
  const stored = await redis.get(key);
  return stored ?? now;
}

/** «Застрял» — открыл задание, но не сохранял ответ дольше этого срока и ответил не на все вопросы (§7.3 ТЗ). */
const STUCK_AFTER_MS = 3 * 60 * 1000;

/**
 * Общий подсчёт «живой картины класса» — используется и `getProgress`
 * (учителю), и `getRecorderView` (recorder шаблона записи, Э10.6). Сама
 * агрегация не содержит проверки прав — вызывающий обязан авторизовать
 * ДО вызова (см. оба места ниже).
 */
async function computeActivityProgress(activity: ActivityRow): Promise<ActivityProgress> {
  const activityId = activity.id;
  const [stats, loaded] = await Promise.all([
    repo.answeredStatsByActivity(activityId, BLANK_RESPONSES),
    materialsService.getMaterialVersion(activity.materialVersionId),
  ]);
  const roster = await roomsService.listLessonParticipants(activity.lessonId, {
    around: activity.createdAt,
    engagedIds: stats.map((s) => s.participantId),
  });
  const students = roster.filter((p) => p.kind === "guest");
  const total = loaded.material.blocks.filter((b) => b.type === "question").length;
  const statByParticipant = new Map(stats.map((s) => [s.participantId, s]));

  const [opened, positions] = await Promise.all([
    openedParticipantIds(
      activityId,
      students.map((p) => p.id),
    ),
    participantPositions(
      activityId,
      students.map((p) => p.id),
    ),
  ]);

  const now = Date.now();
  const rows: StudentProgress[] = students.map((p) => {
    const s = statByParticipant.get(p.id);
    const answered = s?.answered ?? 0;
    const lastAt = s?.lastAt ?? null;
    const hasStarted = answered > 0 || opened.has(p.id);

    let status: StudentProgress["status"];
    if (s?.submitted) {
      // Раньше сдавших не было видно: статус оставался «в работе», а пустые
      // ответы, которые сдача дописывает на неотвеченные вопросы, считались
      // ответами — сдавший 4 из 139 выглядел как «ответил на всё».
      status = "submitted";
    } else if (!hasStarted) {
      status = "not_started";
    } else if (
      answered < total &&
      lastAt !== null &&
      now - new Date(lastAt).getTime() > STUCK_AFTER_MS
    ) {
      status = "stuck";
    } else {
      status = "in_progress";
    }

    return {
      participantId: p.id,
      identityId: p.identityId,
      displayName: p.displayName,
      status,
      answered,
      total,
      lastActivityAt: lastAt ? new Date(lastAt).toISOString() : null,
      currentBlockId: positions.get(p.id) ?? null,
    };
  });

  return { activityId, total, students: rows };
}

/**
 * Живая картина класса по заданию (Э8.8, §7.3 ТЗ) — учителю. Не пуш, а
 * опрос: учитель тянет этот эндпоинт раз в несколько секунд (панель
 * прогресса). Э12.5: ростер — участники-ученики урока (`lesson_participants`,
 * введённые имена), а не список группы.
 */
export async function getProgress(
  user: AccessTokenPayload,
  activityId: string,
): Promise<ActivityProgress> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);
  return computeActivityProgress(activity);
}

/**
 * Э10.6 — «лист с заданиями» в записи урока (шаблон `/egress`, только
 * recorder-токен, см. plugins/recorder-access.ts). Решение пользователя
 * (2026-09-11): учительский вид мониторинга — материал БЕЗ ключей ответов
 * (`stripMaterialAnswerKeys`, тот же приём, что `getMyActivity`/§8.1 ТЗ) +
 * агрегированный прогресс (`computeActivityProgress`, как у `getProgress`).
 * НИ ОДНОГО личного ответа/ключа — читать построчно (CLAUDE.md: «ключи
 * ответов никогда не уходят на клиент до сабмита», recorder — тоже клиент).
 */
export async function getRecorderView(
  recorder: { lessonId: string; recordingId: string },
  activityId: string,
): Promise<RecorderActivityView> {
  const activity = await loadActivityForLesson(activityId, recorder.lessonId);

  const [loaded, progress] = await Promise.all([
    materialsService.getMaterialVersion(activity.materialVersionId),
    computeActivityProgress(activity),
  ]);
  // Сид — recordingId, не attemptId (у recorder'а нет попытки): детерминизм
  // перемешивания вариантов ученику здесь не нужен, важно лишь, что ключей нет.
  const material = stripMaterialAnswerKeys(loaded.material, recorder.recordingId);

  return { activityId, materialTitle: loaded.material.title, material, progress };
}

/**
 * Полная попытка ОДНОГО ученика — учителю урока (§7.3 ТЗ: «открыть материал
 * ученика, который он выполняет»). Read-only: не трогает `ensureAttemptStart`
 * (не создаёт метку старта у ещё не начавшего), не оценивает черновики.
 * `attemptId` детерминирован по тройке (activity, participant, номер попытки)
 * — тот же, что отдаётся ученику в `getMyActivity`, поэтому учитель видит
 * ровно то, над чем ученик работает прямо сейчас. Материал отдаётся ПОЛНЫМ
 * (с ключами) — учителю верные ответы видны по определению.
 */
export async function getStudentAttempt(
  user: AccessTokenPayload,
  activityId: string,
  participantId: string,
): Promise<ActivityStudentAttempt> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);

  const roster = await roomsService.listLessonParticipants(activity.lessonId, {
    around: activity.createdAt,
    engagedIds: [participantId],
  });
  const participant = roster.find((p) => p.id === participantId && p.kind === "guest");
  if (!participant) {
    throw new AppError(404, "participant_not_found", "Ученик не найден на этом уроке");
  }

  const attemptNumber = Math.max(await repo.maxAttemptNumber(activityId, participantId), 1);
  const attemptId = deriveAttemptId(activityId, participantId, attemptNumber);

  const [loaded, saved, submittedAt, stats, currentBlockId] = await Promise.all([
    materialsService.getMaterialVersion(activity.materialVersionId),
    repo.findResponsesByAttempt(attemptId),
    repo.attemptSubmittedAt(attemptId),
    repo.answeredStatsByActivity(activityId, BLANK_RESPONSES),
    redis.get(attemptPositionKey(attemptId)),
  ]);

  const responses: Record<string, QuestionResponse> = {};
  for (const r of saved) responses[r.questionId] = r.response;

  const stat = stats.find((s) => s.participantId === participantId);
  const total = loaded.material.blocks.filter((b) => b.type === "question").length;

  return {
    activityId,
    participantId,
    displayName: participant.displayName,
    attemptNumber,
    submittedAt: submittedAt ? submittedAt.toISOString() : null,
    lastActivityAt: stat?.lastAt ? new Date(stat.lastAt).toISOString() : null,
    answered: saved.length,
    total,
    material: loaded.material,
    responses,
    currentBlockId: currentBlockId ?? null,
  };
}

// ─── Э13: пометки учителя поверх материала ученика ────────────────────────
//
// Учитель на уроке открывает материал конкретного ученика, берёт «карандаш»,
// помечает/объясняет и выходит — ученик продолжает работу, видя пометки.
// Одностороннее: учитель пишет (`saveStudentAnnotations`), ученик читает с
// задержкой опроса (`getMyAnnotations`, тот же приём, что опрос прогресса
// Э8.8). Не совместный холст — поэтому обычный JSON, не Y.Doc (в отличие от
// доски урока). Область «логика прав доступа» CLAUDE.md — читать построчно:
// учитель правит пометки ЛЮБОГО ученика своего урока, ученик читает ТОЛЬКО
// свои (личность = каноническая строка участника, как у ответов Э12.5).

/** Учитель/админ: пометки, которые он оставил ученику по этому заданию. */
export async function getStudentAnnotations(
  user: AccessTokenPayload,
  activityId: string,
  participantId: string,
): Promise<MaterialAnnotationsResponse> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);
  await assertParticipantOnRoster(activity.lessonId, participantId);

  const row = await repo.loadAnnotations(activityId, participantId);
  return {
    strokes: row?.strokes ?? [],
    updatedAt: row ? row.updatedAt.toISOString() : null,
  };
}

/** Учитель/админ: сохранить пометки ученику (автосейв с фронта, debounced). */
export async function saveStudentAnnotations(
  user: AccessTokenPayload,
  activityId: string,
  participantId: string,
  body: SaveAnnotationsRequest,
): Promise<MaterialAnnotationsResponse> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);
  await assertParticipantOnRoster(activity.lessonId, participantId);

  const updatedAt = await repo.saveAnnotations({
    activityId,
    participantId,
    strokes: body.strokes,
    updatedBy: user.sub,
  });
  const presenceId = await roomsService.getPresenceId(participantId);
  if (presenceId) {
    roomsService.broadcastToLesson(activity.lessonId, { type: "annotations_updated", userId: presenceId, activityId });
  }
  return { strokes: body.strokes, updatedAt: updatedAt.toISOString() };
}

/** Ученик: пометки, которые учитель оставил ЕМУ по этому заданию (read-only). */
export async function getMyAnnotations(
  actor: LessonActor,
  activityId: string,
): Promise<MaterialAnnotationsResponse> {
  assertGuest(actor);
  const activity = await loadActivityForActor(actor, activityId);
  const participant = await roomsService.ensureParticipant(actor, activity.lessonId);

  const row = await repo.loadAnnotations(activityId, participant.id);
  return {
    strokes: row?.strokes ?? [],
    updatedAt: row ? row.updatedAt.toISOString() : null,
  };
}

/** Тот же приём, что `getStudentAttempt`: `participantId` обязан быть учеником этого урока. */
async function assertParticipantOnRoster(lessonId: string, participantId: string): Promise<void> {
  const roster = await roomsService.listLessonParticipants(lessonId, {
    around: new Date(),
    engagedIds: [participantId],
  });
  if (!roster.some((p) => p.id === participantId && p.kind === "guest")) {
    throw new AppError(404, "participant_not_found", "Ученик не найден на этом уроке");
  }
}

/**
 * Агрегированная аналитика по вопросам задания (Э8.9, §7.3 ТЗ) — учителю.
 * Тоже опрос, не пуш (как Э8.8). `interaction` берётся ПОЛНЫМ (с ключом
 * ответа): аналитику видит только учитель, подсветка верного варианта —
 * весь смысл разбора («сразу разобрать ошибку»).
 */
export async function getAnalytics(
  user: AccessTokenPayload,
  activityId: string,
): Promise<ActivityAnalytics> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);

  const [loaded, rows] = await Promise.all([
    materialsService.getMaterialVersion(activity.materialVersionId),
    repo.listResponsesByActivity(activityId),
  ]);

  const byQuestion = new Map<string, QuestionResponse[]>();
  for (const r of rows) {
    const list = byQuestion.get(r.questionId) ?? [];
    list.push(r.response);
    byQuestion.set(r.questionId, list);
  }

  const respondents = new Set(rows.map((r) => r.participantId)).size;
  const questions: QuestionAnalytics[] = [];
  for (const block of loaded.material.blocks) {
    if (block.type !== "question") continue;
    // Рассинхронизацию type (saveResponse её не пускает, но БД могла быть
    // заполнена иначе) молча отсекаем — движок проверки на ней бросил бы.
    const answers = (byQuestion.get(block.id) ?? []).filter(
      (r) => r.type === block.interaction.type,
    );
    questions.push({
      questionId: block.id,
      promptHtml: block.prompt.html,
      interactionType: block.interaction.type,
      totalAnswered: answers.length,
      distribution: buildDistribution(block.interaction, answers),
    });
  }

  return { activityId, respondents, questions };
}

// ─── Разбор (Э8.10, §7.3 ТЗ) ────────────────────────────────────────────

/**
 * Учитель начинает разбор — с этого момента `GET /activities/:id/review`
 * отдаёт ПОЛНЫЙ материал (с ключами ответов) и ученикам тоже. До этого
 * вызова тот же эндпоинт отвечает 409 — идемпотентно (`repo.markReviewed`
 * не двигает уже выставленный `reviewedAt`), поэтому повторный клик
 * учителя (например, после перезагрузки страницы) безопасен.
 */
export async function startReview(
  user: AccessTokenPayload,
  activityId: string,
): Promise<StartReviewResult> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);

  const reviewedAt = await repo.markReviewed(activityId);

  // Сигнал «начался разбор» — по WS-каналу урока, тем же путём, что
  // activity_started (Э8.6): сам материал ученик заберёт отдельным
  // HTTP-запросом (см. getReview ниже), это только пуш «обнови экран».
  roomsService.broadcastToLesson(activity.lessonId, { type: "activity_reviewed", activityId });

  return { activityId, reviewedAt: reviewedAt.toISOString() };
}

/**
 * Учитель снова открывает выданный материал всему классу («На экране у
 * учеников» → «Материал»). Тот же сигнал, что при выдаче: и урок, и запись
 * уже умеют переходить по нему в материал.
 */
export async function showActivity(user: AccessTokenPayload, activityId: string): Promise<void> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);
  await roomsService.setCurrentActivity(activity.lessonId, activityId);
  roomsService.broadcastToLesson(activity.lessonId, { type: "activity_started", activityId });
}

/**
 * Полный материал (с ключами ответов) — и ученику, и учителю, но только
 * когда разбор уже начат (`reviewedAt` не `null`). До этого — 409: та же
 * граница «ключи ответов не текут раньше времени», что и `stripMaterialAnswerKeys`
 * в `getMyActivity`, просто с другой стороны — здесь как раз момент, когда
 * их МОЖНО показывать.
 */
export async function getReview(actor: LessonActor, activityId: string): Promise<ActivityReview> {
  const activity = await loadActivityForActor(actor, activityId);
  if (!activity.reviewedAt) {
    throw new AppError(409, "not_reviewed", "Разбор ещё не начат");
  }

  const loaded = await materialsService.getMaterialVersion(activity.materialVersionId);
  return { activityId, reviewedAt: activity.reviewedAt.toISOString(), material: loaded.material };
}

/**
 * Ответы класса на один вопрос, с именами — учителю, для выбора «чей ответ
 * вынести на доску». Тоже гейтится `reviewedAt`: раскрывать чужие ответы
 * поимённо раньше явного начала разбора не нужно (аналитика Э8.9 уже даёт
 * агрегат без привязки к ученику до этого момента).
 */
export async function getReviewResponses(
  user: AccessTokenPayload,
  activityId: string,
  questionId: string,
): Promise<ReviewQuestionResponses> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);
  if (!activity.reviewedAt) {
    throw new AppError(409, "not_reviewed", "Разбор ещё не начат");
  }

  const loaded = await materialsService.getMaterialVersion(activity.materialVersionId);
  const question = findQuestion(loaded.material, questionId);
  if (!question) {
    throw new AppError(404, "question_not_found", "Вопрос не найден в материале");
  }

  const rows = await repo.listResponsesByActivity(activityId);
  const roster = await roomsService.listLessonParticipants(activity.lessonId, {
    around: activity.createdAt,
    engagedIds: [...new Set(rows.map((r) => r.participantId))],
  });
  const byParticipant = new Map(
    rows
      .filter((r) => r.questionId === questionId && r.response.type === question.interaction.type)
      .map((r) => [r.participantId, r.response]),
  );

  const responses: ReviewStudentResponse[] = [];
  for (const p of roster) {
    if (p.kind !== "guest") continue;
    const response = byParticipant.get(p.id);
    if (response) responses.push({ participantId: p.id, displayName: p.displayName, response });
  }

  return { questionId, responses };
}

/**
 * Учитель выносит ответ ОДНОГО ученика на доску урока (§7.3 ТЗ: «анонимно
 * или с именем») — дописывает текстовый элемент в Y.Doc холста через
 * `canvasService.postAnswerToBoard` (единственная точка входа модуля
 * `canvas`, правило модульности CLAUDE.md). Гейтится `reviewedAt` тем же
 * образом, что `getReviewResponses`.
 */
export async function pushAnswerToBoard(
  user: AccessTokenPayload,
  activityId: string,
  input: PushAnswerToBoardRequest,
): Promise<void> {
  const activity = await loadActivityForSchool(activityId, user.schoolId);
  await assertActivityOwner(user, activity);
  if (!activity.reviewedAt) {
    throw new AppError(409, "not_reviewed", "Разбор ещё не начат");
  }

  const loaded = await materialsService.getMaterialVersion(activity.materialVersionId);
  const question = findQuestion(loaded.material, input.questionId);
  if (!question) {
    throw new AppError(404, "question_not_found", "Вопрос не найден в материале");
  }

  const rows = await repo.listResponsesByActivity(activityId);
  const responseRow = rows.find(
    (r) =>
      r.questionId === input.questionId &&
      r.participantId === input.participantId &&
      r.response.type === question.interaction.type,
  );
  if (!responseRow) {
    throw new AppError(404, "response_not_found", "У этого ученика нет ответа на этот вопрос");
  }

  let label = "Ответ ученика";
  if (!input.anonymous) {
    const roster = await roomsService.listLessonParticipants(activity.lessonId, {
      around: activity.createdAt,
      engagedIds: [input.participantId],
    });
    const participant = roster.find((p) => p.id === input.participantId);
    label = participant ? participant.displayName : label;
  }

  const answerText = formatResponseText(question.interaction, responseRow.response);
  await canvasService.postAnswerToBoard(activity.lessonId, `${label}:\n${answerText}`);
}

/** Кто из перечисленных участников уже открывал задание (метка старта попытки в Redis). */
async function openedParticipantIds(
  activityId: string,
  participantIds: string[],
): Promise<Set<string>> {
  if (participantIds.length === 0) return new Set();
  const keys = participantIds.map((pid) => attemptStartKey(deriveAttemptId(activityId, pid, 1)));
  const values = await redis.mget(keys);
  const opened = new Set<string>();
  participantIds.forEach((pid, i) => {
    if (values[i] != null) opened.add(pid);
  });
  return opened;
}

// ─── Сабмит (Э8.12, §8 ТЗ: `POST /activities/:id/submit`) ─────────────────

/** Пустые ответы всех типов — их сдача пишет на неотвеченные вопросы (`answeredStatsByActivity`). */
const BLANK_RESPONSES: readonly QuestionResponse[] = (
  [
    "single_choice", "multiple_choice", "true_false", "text_input", "numeric_input", "open_answer", "cloze_dropdown",
    "cloze_text", "matching", "ordering", "categorize", "highlight_text", "table_fill",
  ] as const
).map((type) => emptyResponseFor(type));

/** Пустой ответ своего типа — вопрос, на который ученик вообще не сохранил черновик, идёт через ТОТ ЖЕ движок проверки, что и отвеченный (см. докстринг `submitActivity`), а не отдельную ветку «нет ответа». */
function emptyResponseFor(type: QuestionResponse["type"]): QuestionResponse {
  switch (type) {
    case "single_choice":
      return { type, selectedOptionId: null };
    case "multiple_choice":
      return { type, selectedOptionIds: [] };
    case "true_false":
      return { type, value: null };
    case "text_input":
      return { type, value: "" };
    case "numeric_input":
      return { type, value: null };
    case "open_answer":
      return { type, text: "", attachmentIds: [] };
    case "cloze_dropdown":
      return { type, values: {} };
    case "cloze_text":
      return { type, values: {} };
    case "matching":
      return { type, pairs: [] };
    case "ordering":
      return { type, order: [] };
    case "categorize":
      return { type, values: {} };
    case "highlight_text":
      return { type, selectedIds: [] };
    case "table_fill":
      return { type, values: {} };
  }
}

/**
 * Сдать текущую попытку (§8 ТЗ: `POST /activities/:id/submit → { score,
 * maxScore, feedback[] }`). Единственное место, которое реально ЗАПИСЫВАЕТ
 * результат движка проверки (Э8.3) в БД — `getAnalytics` (Э8.9) тоже зовёт
 * `gradeResponse`, но только для агрегатов, ничего не сохраняя.
 *
 * Идемпотентна: повторный вызов пересчитывает автопроверяемые вопросы
 * (детерминированно — тот же материал, тот же ответ, тот же результат) и
 * НЕ трогает уже выставленную учителем ручную оценку (гарантия —
 * `repo.upsertGradedResponse`, читать её докстринг). Все ответы попытки
 * пишутся одной транзакцией (`repo.upsertGradedResponses`): сдача либо
 * целиком, либо никак. После первого успешного вызова `saveResponse` (Э8.7)
 * отказывает — попытка зафиксирована.
 *
 * `score`/`maxScore` в ответе считают ТОЛЬКО автопроверяемые вопросы —
 * `settings.showFeedback` (когда его когда-либо доделают) здесь не
 * учитывается: этот пробел уже существовал в `stripQuestionBlockAnswerKey`
 * (Э8.1) и `MaterialPlayer`/`ReviewPanel` (Э8.6/8.10) до Э8.12, не заводится
 * заново — вне рамок стоп-листа этого этапа.
 */
export async function submitActivity(
  actor: LessonActor,
  activityId: string,
): Promise<SubmitActivityResult> {
  assertGuest(actor);
  const activity = await loadActivityForActor(actor, activityId);
  const participant = await roomsService.ensureParticipant(actor, activity.lessonId);

  if (activity.deadline && activity.deadline.getTime() < Date.now()) {
    throw new AppError(409, "deadline_passed", "Дедлайн прошёл — сдать работу больше нельзя");
  }

  const { attemptNumber, attemptId } = await resolveAttempt(activityId, participant.id);
  const loaded = await materialsService.getMaterialVersion(activity.materialVersionId);

  const saved = await repo.findResponsesByAttempt(attemptId);
  const savedByQuestion = new Map(saved.map((r) => [r.questionId, r.response]));

  const feedback: SubmitFeedbackItem[] = [];
  const graded: repo.GradedResponseInput[] = [];
  let score = 0;
  let maxScore = 0;

  for (const block of loaded.material.blocks) {
    if (block.type !== "question") continue;

    const existing = savedByQuestion.get(block.id);
    const response =
      existing && existing.type === block.interaction.type
        ? existing
        : emptyResponseFor(block.interaction.type);

    const result = materialsService.gradeResponse(block.interaction, response, block.points);

    graded.push({
      attemptId,
      activityId,
      materialId: activity.materialId,
      lessonId: activity.lessonId,
      participantId: participant.id,
      questionId: block.id,
      response,
      attemptNumber,
      result,
    });

    feedback.push({
      questionId: block.id,
      score: result.autoGraded ? result.score : 0,
      maxScore: result.maxScore,
      correct: result.correct,
      autoGraded: result.autoGraded,
    });
    maxScore += result.maxScore;
    if (result.autoGraded) score += result.score;
  }
  await repo.upsertGradedResponses(graded);

  if (!activity.revealResults) {
    return { attemptId, revealed: false, score: 0, maxScore: 0, feedback: [] };
  }
  return { attemptId, revealed: true, score, maxScore, feedback };
}

// ─── Ручная проверка (Э8.12, §6.4/§8 ТЗ) ─────────────────────────────────

/**
 * Очередь ручной проверки — учителю/админу. `submitted = true, autoGraded =
 * false, gradedBy IS NULL` (`repo.listPendingManualGrading`) после сабмита
 * однозначно означает `open_answer` (Э8.3: единственный тип, где движок
 * возвращает `autoGraded: false`). Учитель видит только то, что сам выдал
 * (`assignedBy`), админ — всю школу. Э12.5: имя отвечавшего берётся из
 * строки участника урока (`roomsService.getParticipantNames`).
 */
export async function getGradingQueue(user: AccessTokenPayload): Promise<GradingQueueItem[]> {
  if (user.role !== "teacher" && user.role !== "admin") {
    throw new AppError(403, "forbidden", "Очередь ручной проверки доступна только учителю");
  }
  const rows = await repo.listPendingManualGrading(
    user.schoolId,
    user.role === "teacher" ? user.sub : null,
  );

  const names = await roomsService.getParticipantNames(rows.map((r) => r.participantId));
  const materialCache = new Map<
    string,
    Awaited<ReturnType<typeof materialsService.getMaterialVersion>>
  >();
  const items: GradingQueueItem[] = [];
  for (const row of rows) {
    let loaded = materialCache.get(row.materialVersionId);
    if (!loaded) {
      loaded = await materialsService.getMaterialVersion(row.materialVersionId);
      materialCache.set(row.materialVersionId, loaded);
    }
    const question = findQuestion(loaded.material, row.questionId);
    // Рассинхронизацию (вопрос удалён из версии, чужой тип ответа) молча пропускаем — та же защита, что в getAnalytics.
    if (!question || question.interaction.type !== "open_answer" || row.response.type !== "open_answer")
      continue;

    items.push({
      responseId: row.responseId,
      activityId: row.activityId,
      materialTitle: loaded.material.title,
      questionId: row.questionId,
      promptHtml: question.prompt.html,
      rubric: question.interaction.rubric,
      maxScore: question.points,
      participantId: row.participantId,
      participantName: names.get(row.participantId)?.displayName ?? "Участник",
      response: { text: row.response.text, attachmentIds: row.response.attachmentIds },
      submittedAt: row.submittedAt.toISOString(),
    });
  }
  return items;
}

/**
 * Учитель ставит баллы за `open_answer` (§8 ТЗ: `POST /grading/:responseId
 * { score, rubricScores, comment }`). `rubricScores` сверяется с реальной
 * рубрикой вопроса (закреплённая версия материала — та же, что видел
 * ученик), `score` не обязан буквально совпадать с суммой отмеченных
 * критериев (§6.4 ТЗ «ручная проверка» — рубрика ориентир, не формула).
 * Атомарная защита от повторной/гонки-проверки — в `repo.persistManualGrade`
 * (`WHERE graded_by IS NULL`), эта проверка здесь — только для быстрого и
 * понятного сообщения об ошибке.
 */
export async function gradeManualResponse(
  user: AccessTokenPayload,
  responseId: string,
  input: GradeManualResponseRequest,
): Promise<GradeManualResponseResult> {
  if (user.role !== "teacher" && user.role !== "admin") {
    throw new AppError(403, "forbidden", "Проверять ответы может только учитель");
  }
  const target = await repo.findResponseForGrading(responseId);
  if (!target || target.schoolId !== user.schoolId) {
    throw new AppError(404, "response_not_found", "Ответ не найден");
  }
  if (user.role === "teacher" && target.assignedBy !== user.sub) {
    throw new AppError(403, "forbidden", "Проверять этот ответ может только тот, кто выдал задание");
  }
  if (!target.submitted || target.autoGraded) {
    throw new AppError(409, "not_pending_manual_grading", "Этот ответ не ждёт ручной проверки");
  }
  if (target.gradedBy) {
    throw new AppError(409, "already_graded", "Этот ответ уже проверен");
  }

  const loaded = await materialsService.getMaterialVersion(target.materialVersionId);
  const question = findQuestion(loaded.material, target.questionId);
  if (!question || question.interaction.type !== "open_answer") {
    throw new AppError(500, "not_open_answer", "Вопрос не является заданием с ручной проверкой");
  }

  const criteriaIds = new Set(question.interaction.rubric.map((c) => c.id));
  for (const id of Object.keys(input.rubricScores)) {
    if (!criteriaIds.has(id)) {
      throw new AppError(400, "unknown_rubric_criterion", `Критерий "${id}" не найден в рубрике вопроса`);
    }
  }
  if (input.score > question.points) {
    throw new AppError(400, "score_exceeds_max", `Балл (${input.score}) больше максимального (${question.points})`);
  }

  const gradedAt = await repo.persistManualGrade(responseId, {
    score: input.score,
    rubricScores: input.rubricScores,
    comment: input.comment ?? null,
    gradedBy: user.sub,
  });
  if (!gradedAt) {
    throw new AppError(409, "already_graded", "Этот ответ уже проверен");
  }
  // Сигнал ученику перечитать свою копию задания: там появятся баллы и комментарий.
  roomsService.broadcastToLesson(target.lessonId, { type: "activity_graded", activityId: target.activityId });

  return { responseId, score: input.score, maxScore: question.points, gradedAt: gradedAt.toISOString() };
}
