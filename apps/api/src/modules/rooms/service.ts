import { randomUUID } from "node:crypto";
import type {
  AccessTokenPayload,
  ChatFile,
  ChatFilePage,
  ChatMessage,
  ClaimScreenShareResponse,
  JoinLessonResponse,
  LessonKnock,
  LessonMode,
  LessonPeople,
  LessonSettings,
  LessonStage,
  ListChatQuery,
  ParticipantPermissions,
  ParticipantSnapshot,
  ServerRoomMessage,
  UpdateParticipantPermissionsRequest,
} from "@school/shared";
import { MAX_STAFF_SESSIONS, lessonSettingsSchema } from "@school/shared";
import { env } from "../../plugins/env.js";
import { AppError } from "../../plugins/errors.js";
import * as canvasService from "../canvas/service.js";
import * as guestsService from "../guests/service.js";
import type { LessonActor } from "../guests/service.js";
import * as billingService from "../billing/service.js";
import * as lessonsService from "../lessons/service.js";
import * as usersService from "../users/service.js";
import * as mediaService from "../media/service.js";
import * as schoolSettingsService from "../school-settings/service.js";
import * as chatFiles from "./chat-files.js";
import { toLessonPeople } from "./lesson-people.js";
import * as presence from "./presence.js";
import type { PresenceEntry } from "./presence.js";
import * as repo from "./repo.js";
import { emitRoomEvent, onAnyRoomEvent, statsRelay } from "./events.js";
import { logTaskFailure, logger } from "../../plugins/logger.js";

const RECONNECT_GRACE_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 60_000;
const EMPTY_ROOM_AUTOEND_MS = 15 * 60 * 1000;
const SWEEP_INTERVAL_MS = 15_000;
/** §10.8 ТЗ: тот же порог, что Grafana-алерт Э6.6 (80% медиа-бюджета ~750 Мбит/с) — одно число на автоматическую деградацию (Э6.5) и уведомление человека (Э6.6). */
const PLATFORM_TRAFFIC_LIMIT_MBPS = 600;

/**
 * Уроки с живой комнатой — для фоновой зачистки и оценки трафика. Кеш в
 * памяти процесса: после перезапуска его восстанавливает сам sweep по
 * ключам presence в Redis (см. `runPresenceSweepOnce`).
 */
const activeLessons = new Set<string>();
const emptyRoomTimers = new Map<string, NodeJS.Timeout>();
let sweepInterval: NodeJS.Timeout | null = null;

// Доска спрашивает право рисовать у presence (Redis), если в памяти процесса
// его нет — например, после рестарта сервера посреди урока.
canvasService.setGuestAccessGate(assertGuestNotLockedOut);
canvasService.setDrawPermissionResolver(async (lessonId, participantId) => {
  const entry = await presence.getParticipant(lessonId, participantId);
  return entry ? entry.permissions.canDraw : null;
});

/** Невидимка только смотрит, слушает и пишет в чат (решение владельца 2026-10-17). */
const HIDDEN_PERMISSIONS: ParticipantPermissions = { canDraw: false, canSpeak: false, canShareScreen: false, canPublishVideo: false };

function toSnapshot(participantId: string, entry: PresenceEntry): ParticipantSnapshot {
  return {
    userId: participantId,
    fullName: entry.fullName,
    kind: entry.kind,
    role: entry.role,
    connected: entry.connected,
    handRaised: entry.handRaised,
    handRaisedAt: entry.handRaised ? (entry.handRaisedAt ?? null) : null,
    pinned: entry.pinned,
    permissions: entry.permissions,
    cohost: entry.cohost === true,
    ...(entry.hidden ? { hidden: true } : {}),
    joinedAt: entry.joinedAt,
  };
}

/**
 * Событие о participant'е — всем, кроме случая невидимки (2026-10-17): о
 * вошедшем невидимкой админе остальным не сообщается ничего.
 */
function emitPresenceEvent(lessonId: string, entry: PresenceEntry | null | undefined, message: ServerRoomMessage): void {
  if (entry?.hidden) return;
  emitRoomEvent(lessonId, message);
}

/**
 * Э4.4: мост для других модулей (`decks`) — отправить своё серверное
 * сообщение в тот же WS-канал урока `/ws`. `rooms` владеет этим каналом,
 * поэтому широковещание по уроку — легитимная часть его API. Обратная
 * зависимость `decks → rooms` цикла не создаёт: `rooms` не импортирует `decks`.
 */
export function broadcastToLesson(lessonId: string, message: ServerRoomMessage): void {
  emitRoomEvent(lessonId, message);
}

/**
 * Подписка на все события всех уроков — для журнала экспериментальной
 * записи (recordings). Возвращает отписку. `rooms` не импортирует
 * `recordings` — подписка идёт в обратную сторону, без цикла.
 */
export function subscribeToAllRoomEvents(
  listener: (lessonId: string, message: ServerRoomMessage) => void,
): () => void {
  return onAnyRoomEvent(listener);
}

/**
 * Э12.5 — «каноническая» строка участника урока (`lesson_participants.id`),
 * к которой привязываются ответы на задания (`responses.participant_id`).
 * Единственная точка входа для модуля `activities` (правило модульности
 * CLAUDE.md — чужой `repo.ts` не импортируют). Идемпотентно: если строки
 * для этой личности в уроке ещё нет (гость открыл задание, не пройдя через
 * `join` — на практике не бывает, но защищаемся), создаёт её.
 */
export async function ensureParticipant(
  actor: LessonActor,
  lessonId: string,
): Promise<{ id: string; displayName: string }> {
  const isStaff = actor.kind === "staff";
  const identity = {
    userId: isStaff ? actor.participantId : null,
    guestId: isStaff ? null : actor.participantId,
  };
  const existing = await repo.findCanonicalParticipant(lessonId, identity);
  if (existing) return { id: existing.id, displayName: existing.displayName };
  const row = await repo.insertJoin({
    lessonId,
    kind: actor.kind,
    userId: identity.userId,
    guestId: identity.guestId,
    displayName: isStaff ? null : actor.displayName,
  });
  return { id: row!.id, displayName: actor.displayName };
}

/** Presence-id участника по его строке журнала — адресовать WS-сообщение урока конкретному ученику. */
export async function getPresenceId(lessonParticipantId: string): Promise<string | null> {
  return repo.findPresenceId(lessonParticipantId);
}

/** Ростер участников урока для учительских панелей заданий (Э12.5). */
export async function listLessonParticipants(
  lessonId: string,
  scope: { around: Date; engagedIds: string[] },
): Promise<{ id: string; kind: "staff" | "guest"; displayName: string; identityId: string }[]> {
  return repo.listCanonicalParticipants(lessonId, scope.around, scope.engagedIds);
}

/** Имена участников по id строк `lesson_participants` (Э12.5) — для очереди ручной проверки. */
export async function getParticipantNames(
  ids: string[],
): Promise<Map<string, { displayName: string; kind: "staff" | "guest" }>> {
  return repo.findParticipantNames(ids);
}

/** Список участников для рассылки — без невидимок. */
export async function listParticipantsSnapshot(lessonId: string): Promise<ParticipantSnapshot[]> {
  const participants = await presence.listParticipants(lessonId);
  return [...participants.entries()].filter(([, entry]) => !entry.hidden).map(([id, entry]) => toSnapshot(id, entry));
}

/** Кто уже на уроке — для экрана входа, без имён. Право видеть проверяет вызывающий: гость — по ссылке. */
export async function lessonPeople(lessonId: string): Promise<LessonPeople> {
  return toLessonPeople(await listParticipantsSnapshot(lessonId), lessonId);
}

/** То же для вошедшего: сотрудник этого урока или гость с действующей сессией. */
export async function lessonPeopleFor(actor: LessonActor, lessonId: string): Promise<LessonPeople> {
  await assertMembership(actor, lessonId);
  return lessonPeople(lessonId);
}

/**
 * Проверяет, что actor имеет право находиться в этом уроке (Э12.4). Читать
 * построчно (§1.2 CLAUDE.md) — это гейт доступа к живому уроку.
 *  - `guest`: гостевая сессия уже проверена `requireLessonAccess` (подпись,
 *    срок, актуальность ссылки) и жёстко привязана к одному `lessonId` —
 *    здесь только сверяем, что это тот же урок, и что урок существует;
 *  - `staff/admin`: любой урок школы;
 *  - `staff/teacher`: только свой урок;
 *  - `staff/methodist`: в комнату урока не допускается (у методиста нет роли
 *    на живом уроке — только библиотека/материалы).
 */
async function assertMembership(actor: LessonActor, lessonId: string) {
  const lesson = await lessonsService.getLesson(actor.schoolId, lessonId);
  if (actor.kind === "guest") {
    if (actor.lessonId !== lessonId) {
      throw new AppError(403, "forbidden", "Гостевая сессия относится к другому уроку");
    }
    return lesson;
  }
  if (actor.role === "admin") return lesson;
  if (actor.role === "teacher") {
    if (!lesson.teacherIds.includes(actor.participantId)) {
      throw new AppError(403, "forbidden", "Вы не ведёте этот урок");
    }
    return lesson;
  }
  throw new AppError(403, "forbidden", "Роль не допускается к участию в уроке");
}

function clearEmptyRoomTimer(lessonId: string): void {
  const timer = emptyRoomTimers.get(lessonId);
  if (timer) {
    clearTimeout(timer);
    emptyRoomTimers.delete(lessonId);
  }
}

/**
 * Э12 (§0 план-ТЗ): урок постоянный, без статус-машины. Когда комната
 * пустеет, урок НЕ «завершается» — он остаётся доступен по ссылке всегда.
 * Освобождаем только эфемерные ресурсы: выгружаем Y.Doc холста и снимаем
 * урок с учёта активного трафика. Название функции историческое.
 */
async function scheduleAutoEndIfEmpty(lessonId: string): Promise<void> {
  const participants = await presence.listParticipants(lessonId);
  if (participants.size > 0) {
    clearEmptyRoomTimer(lessonId);
    return;
  }
  if (emptyRoomTimers.has(lessonId)) return;

  const timer = setTimeout(() => {
    emptyRoomTimers.delete(lessonId);
    void (async () => {
      try {
        const stillEmpty = (await presence.listParticipants(lessonId)).size === 0;
        if (!stillEmpty) return;
        canvasService.closeCanvasDocument(lessonId);
        // Урок постоянный: закрытый вход не переносится на следующее занятие.
        await presence.setEntryLocked(lessonId, false);
        activeLessons.delete(lessonId);
      } catch (err) {
        logTaskFailure("rooms.cleanup", err, { lessonId });
      }
    })();
  }, EMPTY_ROOM_AUTOEND_MS);
  timer.unref?.();
  emptyRoomTimers.set(lessonId, timer);
}

/**
 * Грубая оценка исходящего трафика ОДНОГО урока по режиму и числу
 * участников (Э6.5) — коэффициенты выведены из §5.2/§5.2.1 ТЗ (класс 30:
 * Лекция ~50 Мбит/с — только даунлинк камеры учителя; Обсуждение ~180
 * Мбит/с — плюс 9 видимых учеников). Оба числа линейны по числу
 * подписчиков в исходном расчёте ТЗ, поэтому коэффициент — просто
 * табличное число, делённое на 30. `assignment` («Работа над заданием,
 * любой размер») в таблице §5.2.1 ТЗ ~5 Мбит/с ПЛОСКО, не растёт с числом
 * участников — видео там выключено целиком (Э6.4), остаётся только
 * аудио учителя. `spotlight` ТЗ отдельно не табулирует — приближение по
 * аналогии с `lecture` (тоже один канал видео на подписчика вниз), но
 * потоков не один, а два (учитель + один ученик), коэффициент удвоен.
 * ТЗ прямо предупреждает: настоящие цифры даёт только `livekit-cli
 * load-test` (гейт Э6) — это ОЦЕНКА для решения «пускать ли новую комнату
 * сразу в Обсуждение», а не замена измерению.
 */
export function estimateLessonMbit(mode: LessonMode, participantCount: number): number {
  const CLASS_SIZE = 30;
  switch (mode) {
    case "lecture":
      return (50 / CLASS_SIZE) * participantCount;
    case "discussion":
      return (180 / CLASS_SIZE) * participantCount;
    case "spotlight":
      return (100 / CLASS_SIZE) * participantCount;
    case "assignment":
      return 5;
  }
}

/** Сумма оценок по всем урокам — вынесена отдельно от сбора данных (`activeLessons`/Redis), чтобы саму арифметику можно было проверить юнит-тестом без presence-моков. */
export function estimateTotalTrafficMbit(lessons: { mode: LessonMode; participantCount: number }[]): number {
  return lessons.reduce((sum, l) => sum + estimateLessonMbit(l.mode, l.participantCount), 0);
}

/**
 * Суммарная оценка по ВСЕМ активным урокам, кроме `excludeLessonId`
 * (обычно — только что открываемая комната, которая ещё не должна сама
 * себя учитывать при решении, форсировать ли ей Лекцию). Источник списка
 * уроков — `activeLessons` (тот же in-memory кеш, что уже используют
 * auto-end/sweep — «состояние, которое можно потерять», допустимо по
 * CLAUDE.md); при рестарте `apps/api` он пуст, и до первого нового `join()`
 * ограничитель просто не видит уже идущие уроки — то же ограничение, что
 * уже принято для остального in-memory состояния этого модуля.
 */
async function getLessonTrafficInfo(
  lessonId: string,
): Promise<{ lessonId: string; mode: LessonMode; participantCount: number; estimatedMbit: number }> {
  const [mode, participantCount] = await Promise.all([
    presence.getLessonMode(lessonId),
    presence.countConnected(lessonId),
  ]);
  return { lessonId, mode, participantCount, estimatedMbit: estimateLessonMbit(mode, participantCount) };
}

async function estimatePlatformTrafficMbit(excludeLessonId?: string): Promise<number> {
  const others = [...activeLessons.keys()].filter((id) => id !== excludeLessonId);
  const lessons = await Promise.all(others.map((id) => getLessonTrafficInfo(id)));
  return estimateTotalTrafficMbit(lessons);
}

/**
 * Снимок расчётного трафика по каждому активному уроку (Э6.6, §10.8 ТЗ:
 * «трафик по урокам» в Grafana, «видно, кто ест канал») — экспортируется
 * для `plugins/metrics.ts#lesson_traffic_mbit`, тот же паттерн, что уже
 * есть у `canvas/service.ts#getActiveCanvasDocumentsCount` для
 * `canvas_active_ydocs` (Э3.3): вычисляемая метрика читает состояние
 * модуля напрямую в момент скрейпа, без параллельного счётчика, который
 * мог бы разойтись с реальностью.
 */
/**
 * Сколько участников урока сейчас реально на связи (Э10.5). `recordings`
 * спрашивает это, чтобы отличить «идёт запись живого урока» от «egress
 * жжёт CPU на пустой комнате» — метрика `lesson_recording_no_publishers`
 * и алерт «egress без публикующих». Это ПРОКСИ (кто-то может быть в
 * комнате, но не публиковать ни звук, ни видео — валидный аудио-урок с
 * выключёнными камерами тоже сюда попадёт как «есть участники»), а не
 * прямой подсчёт публикуемых дорожек: точный ответ есть только у самого
 * LiveKit/egress, дёргать его на каждый скрейп Prometheus — дорого.
 */
export async function countConnectedParticipants(lessonId: string): Promise<number> {
  return presence.countConnected(lessonId);
}

/** Есть ли на связи учитель, админ или соведущий — для автоостановки записи. */
export async function hasConnectedStaff(lessonId: string): Promise<boolean> {
  return presence.hasConnectedStaff(lessonId);
}

/**
 * Сколько человек сейчас в каждом из перечисленных уроков (Э12 полировка —
 * список уроков в админке/учителя показывает присутствие, не только
 * расписание). `lessonsService.getLesson` заодно проверяет, что урок
 * действительно принадлежит школе запрашивающего — чужой id молча не
 * попадает в ответ, без отдельной ошибки на весь список.
 */
export async function getPresenceCounts(
  schoolId: string,
  lessonIds: string[],
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  await Promise.all(
    lessonIds.map(async (id) => {
      try {
        await lessonsService.getLesson(schoolId, id);
      } catch {
        return;
      }
      result[id] = await presence.countConnected(id);
    }),
  );
  return result;
}

/** «Сейчас идёт» в кабинете администратора: уроки, в комнатах которых есть люди. Невидимка-администратор не в счёт. */
export async function getLiveLessons(user: AccessTokenPayload): Promise<Record<string, number>> {
  const ids = await lessonsService.listLessonIds(user.schoolId, user);
  const counts = await Promise.all(ids.map(async (id) => [id, await presence.countConnected(id)] as const));
  return Object.fromEntries(counts.filter(([, n]) => n > 0));
}

export async function getActiveLessonTrafficSnapshot(): Promise<
  { lessonId: string; mode: LessonMode; participantCount: number; estimatedMbit: number }[]
> {
  return Promise.all([...activeLessons.keys()].map((id) => getLessonTrafficInfo(id)));
}

/**
 * Права гостя-ученика при входе в урок — из настроек урока (`lesson.settings`,
 * §1.4 план-ТЗ). Учитель поверх этого может выдать/забрать право конкретному
 * ученику живым грантом (`updateParticipantPermissions`). `settings` —
 * внешняя граница (jsonb в БД), парсим схемой и не доверяем форме.
 */
function guestPermissionsFromSettings(rawSettings: unknown): ParticipantPermissions {
  const parsed = lessonSettingsSchema.safeParse(rawSettings ?? {});
  const s: LessonSettings = parsed.success ? parsed.data : lessonSettingsSchema.parse({});
  return {
    canDraw: s.studentsCanDraw,
    canSpeak: s.studentsCanSpeak,
    canShareScreen: s.studentsCanShareScreen,
    canPublishVideo: s.studentsCanPublishVideo,
  };
}

/**
 * Закрытый вход пускает только гостей, которые уже были в уроке. Проверяется
 * не только при входе в комнату: выдача гостевой сессии, доска, чат и
 * задания принимали новую гостевую куку и при закрытом входе — удалённый
 * ученик возвращался по той же ссылке под другим именем.
 */
export async function assertGuestNotLockedOut(lessonId: string, guestId: string): Promise<void> {
  if (!(await presence.isEntryLocked(lessonId))) return;
  // Учитель впустил из комнаты ожидания — как будто уже был в уроке.
  if (await presence.isAdmitted(lessonId, guestId)) return;
  const wasHere = await repo.findCanonicalParticipant(lessonId, { userId: null, guestId });
  if (!wasHere) {
    throw new AppError(403, "lesson_entry_locked", "Учитель закрыл вход в урок");
  }
}

/**
 * Потолок учеников в уроке (`LESSON_MAX_GUESTS`) — защита от утёкшей ссылки.
 * Проверяется атомарно вместе с записью в presence (`presence.admitGuest`);
 * закрытый вход — отдельно (`assertGuestNotLockedOut`).
 */
function lessonFullError(max: number): AppError {
  return new AppError(403, "lesson_full", `В уроке уже ${max} учеников — это максимум по тарифу`);
}

export async function join(
  actor: LessonActor,
  lessonId: string,
  opts: { invisible?: boolean; tabId?: string } = {},
): Promise<JoinLessonResponse> {
  const lesson = await assertMembership(actor, lessonId);
  // Невидимка (2026-10-17) — только администратор (не соведущий-гость, у
  // которого делегированный `role: "teacher"`, и не учитель).
  const hidden = opts.invisible === true;
  if (hidden && !(actor.kind === "staff" && actor.role === "admin")) {
    throw new AppError(403, "forbidden", "Входить невидимкой может только администратор");
  }
  // Э12 (§0 план-ТЗ): урок постоянный, без статуса — войти можно всегда,
  // проверка `ended`/`cancelled` убрана.

  const schoolId = actor.schoolId;
  const participantId = actor.participantId;
  const isStaff = actor.kind === "staff";
  // Э15.6: аудитория сверх лимита тарифа не открывается; учеников — не больше, чем даёт тариф.
  await lessonsService.assertRoomWithinPlan(schoolId, lessonId);
  const maxGuests = Math.min(env.LESSON_MAX_GUESTS, (await billingService.planLimits(schoolId)).limits.studentsPerLesson ?? Infinity);

  // Несколько вкладок с аккаунта персонала (2026-10-17): слот выбираем до
  // любых изменений — шестой вход отказом, ничего не тронув. Без `tabId`
  // (старая страница) — как раньше: первый слот, прежняя вкладка вытесняется.
  let livekitRoom: string | null = null;
  let slot = 1;
  if (isStaff && opts.tabId) {
    livekitRoom = await lessonsService.ensureLivekitRoom(schoolId, lessonId);
    slot = await claimStaffSlot(lessonId, participantId, opts.tabId, livekitRoom, hidden);
  }

  activeLessons.add(lessonId);
  clearEmptyRoomTimer(lessonId);

  // Э12.9: раньше «новую» комнату распознавали по переходу урока
  // scheduled→live. Статуса больше нет (урок постоянный), поэтому признак
  // «комната только что открылась» — в ней ещё никого не было.
  const roomWasEmpty = (await presence.countConnected(lessonId)) === 0;

  const patched = await presence.patchParticipant(lessonId, participantId, {
    connected: true,
    lastSeenAt: Date.now(),
    // Персоналу права и видимость — заново на каждый вход: вошёл видимым
    // после невидимки — снова все права сотрудника.
    ...(isStaff ? { hidden, permissions: hidden ? HIDDEN_PERMISSIONS : presence.defaultPermissions("staff") } : {}),
  });
  const existing = patched?.after;
  /** Был невидимкой и стал видимым (или наоборот) — для других это вход (выход). */
  const visibilityChanged = patched ? (patched.before.hidden === true) !== hidden : false;
  if (!existing && !isStaff) await assertGuestNotLockedOut(lessonId, participantId);
  const granted = existing || isStaff ? null : await presence.getGrantedPermissions(lessonId, participantId);
  const cohost = !existing && !isStaff && (await presence.isCohost(lessonId, participantId));
  const entry: PresenceEntry = existing
    ? existing
    : {
        fullName: actor.displayName,
        kind: actor.kind,
        role: actor.role,
        connected: true,
        handRaised: false,
        pinned: false,
        // Персонал — всё разрешено по роли. Гость-ученик — по настройкам
        // урока (`lesson.settings`, §1.4 план-ТЗ: «права гостя выводятся
        // отсюда + из живых грантов учителя»). Раньше настройки урока сюда
        // не доходили вовсе — гость всегда получал `defaultPermissions`
        // (всё запрещено), а чекбоксы «ученики включают камеру/экран» в
        // диалоге урока ни на что не влияли. Живой грант учителя
        // (`togglePermission`) поверх этого работает как и работал.
        permissions: hidden
          ? HIDDEN_PERMISSIONS
          : actor.kind === "staff"
            ? presence.defaultPermissions("staff")
            : (granted ?? guestPermissionsFromSettings(lesson.settings)),
        ...(cohost ? { cohost: true } : {}),
        ...(hidden ? { hidden: true } : {}),
        joinedAt: new Date().toISOString(),
        lastSeenAt: Date.now(),
      };
  // Новый участник: персонал — просто запись; гость — атомарно с проверкой
  // потолка (`admitGuest`), чтобы одновременные входы его не обходили.
  let isNew = !existing;
  // G-06: журнал посещений личности — до записи в presence: новую гостевую
  // личность считаем в потолок новых входов (атомарно в `admitGuest`).
  const identity = { userId: isStaff ? participantId : null, guestId: isStaff ? null : participantId };
  const history = isNew
    ? await repo.findSessionHistory(lessonId, identity, new Date(Date.now() - SESSION_HISTORY_WINDOW_MS))
    : null;
  if (isNew && isStaff) {
    await presence.setParticipant(lessonId, participantId, entry);
  } else if (isNew) {
    const admitted = await presence.admitGuest(
      lessonId,
      participantId,
      entry,
      maxGuests,
      history?.latest ? undefined : { max: newGuestsPerWindow(), windowMs: NEW_GUESTS_WINDOW_MS },
    );
    if (admitted === "full") throw lessonFullError(maxGuests);
    if (admitted === "throttled") {
      throw new AppError(429, "lesson_entry_busy", "Сейчас в урок входит слишком много новых участников — попробуйте через минуту");
    }
    // Тот же гость параллельным запросом уже записан — дальше как повторный вход.
    if (admitted === "exists") isNew = false;
  }
  // Вход через `/join` — законный: снимаем отметку прошлого выхода (см. `leave`).
  await presence.clearLeft(lessonId, participantId);
  // Без явного пуша доска знает только дефолт по роли (гость — read-only), а
  // presence гостя берёт canDraw из настроек урока или сохранённого гранта —
  // клиент рисует, а сервер доски молча отбрасывает штрихи.
  canvasService.setDrawPermission(lessonId, participantId, entry.permissions.canDraw);
  // Невидимка в посещаемость не попадает.
  if (isNew && !hidden) {
    await recordSession(actor, lessonId, identity, history);
  } else if (!hidden) {
    // Для урока не уходил, но вебхук прошлого подключения мог закрыть строку.
    await repo.reopenLatestIfClosed(lessonId, identity);
  }

  if (roomWasEmpty && isStaff && actor.role !== "methodist") {
    // Э6.5, §10.8 ТЗ: НОВАЯ комната (её открывает первым персонал, кроме
    // методиста) принудительно стартует в Лекции, если платформа уже
    // перегружена — независимо от того, что могло быть выставлено в режиме
    // этого урока раньше (ephemeral-ключ Redis без TTL, Э6.4). Уже идущие
    // уроки этой проверкой не трогаются — переключить их обратно при
    // превышении порога задача не просит (см. docs/CURRENT_STAGE.md, Э6.5).
    const platformTrafficMbit = await estimatePlatformTrafficMbit(lessonId);
    if (platformTrafficMbit > PLATFORM_TRAFFIC_LIMIT_MBPS) {
      await presence.setLessonMode(lessonId, "lecture");
      emitRoomEvent(lessonId, { type: "lesson_mode", mode: "lecture" });
    }
  }

  const snapshot = toSnapshot(participantId, entry);
  if (hidden) {
    // Стал невидимым, будучи видимым, — для остальных он вышел.
    if (visibilityChanged) emitRoomEvent(lessonId, { type: "participant_left", userId: participantId });
  } else if (isNew || visibilityChanged) {
    emitRoomEvent(lessonId, { type: "participant_joined", participant: snapshot });
  } else {
    emitRoomEvent(lessonId, { type: "participant_updated", participant: snapshot });
  }

  livekitRoom ??= await lessonsService.ensureLivekitRoom(schoolId, lessonId);
  // Предел комнаты LiveKit = ученики + места персонала и записи. Сбой не
  // блокирует вход: медиа поднимется в комнате, созданной LiveKit, а лимит
  // учеников по-прежнему держит presence.
  try {
    await mediaService.ensureRoom(livekitRoom, env.LESSON_MAX_GUESTS + env.LIVEKIT_ROOM_EXTRA_SLOTS);
  } catch (err) {
    logTaskFailure("rooms.ensure_livekit_room", err, { lessonId });
  }
  const media = await mediaService.createParticipantConnection({
    livekitRoom,
    userId: participantId,
    fullName: entry.fullName,
    kind: entry.kind,
    permissions: entry.permissions,
    hidden,
    slot,
  });

  const lessonMode = await presence.getLessonMode(lessonId);
  const stage = await presence.getLessonStage(lessonId);
  const entryLocked = await presence.isEntryLocked(lessonId);
  const chatLocked = await presence.isChatLocked(lessonId);
  const chatFilesLocked = await presence.isChatFilesLocked(lessonId);
  // Параметры школы (§10.10 ТЗ, запрос 2026-09-14) — мягкие дефолты
  // качества медиа + флаги демонстрации/PiP, и staff, и гостю.
  const clientMediaSettings = await schoolSettingsService.getClientMediaSettings(schoolId);

  const participants = await listParticipantsSnapshot(lessonId);
  return {
    lessonMode,
    stage,
    // Невидимка видит в списке и себя (остальным его нет).
    participants: hidden ? [...participants, snapshot] : participants,
    self: snapshot,
    media,
    clientMediaSettings,
    entryLocked,
    chatLocked,
    chatFilesLocked,
  };
}

/** Слоты этого участника, подключённые к LiveKit сейчас (LiveKit недоступен — пусто). */
async function connectedSlots(livekitRoom: string, participantId: string): Promise<Set<number>> {
  const out = new Set<number>();
  try {
    for (const identity of await mediaService.listConnectedIdentities(livekitRoom)) {
      const parsed = mediaService.parseMediaIdentity(identity);
      if (parsed.participantId === participantId) out.add(parsed.slot);
    }
  } catch (err) {
    logger().warn({ err, livekitRoom, integration: "livekit" }, "rooms: livekit participants unavailable");
  }
  return out;
}

async function claimStaffSlot(
  lessonId: string,
  participantId: string,
  tabId: string,
  livekitRoom: string,
  hidden: boolean,
): Promise<number> {
  const connected = await connectedSlots(livekitRoom, participantId);
  const slots = await presence.listSessionSlots(lessonId, participantId);
  const slot = presence.pickSessionSlot(slots, tabId, connected, MAX_STAFF_SESSIONS, Date.now());
  if (slot === null) {
    throw new AppError(
      409,
      "too_many_sessions",
      `С этого аккаунта урок уже открыт на ${MAX_STAFF_SESSIONS} устройствах — закройте его на одном из них`,
    );
  }
  // Невидимка — один на аккаунт: видимость общая для человека в списке.
  if (hidden && [...connected].some((s) => s !== slot)) {
    throw new AppError(
      409,
      "invisible_needs_single_session",
      "Чтобы войти невидимкой, закройте урок в других вкладках и на других устройствах",
    );
  }
  await presence.claimSessionSlot(lessonId, participantId, slot, tabId);
  return slot;
}

/**
 * G-06: строка журнала посещений на вход в урок. Раньше — новая строка на
 * каждый вход без записи в presence: после «Выйти» или зачистки за долгий
 * обрыв. Цикл «вошёл → вышел» одной личностью растил таблицу без предела
 * (замер: 20 циклов → 20 строк), а строки не удаляются — к самой ранней
 * привязаны ответы (`responses.participant_id`, ON DELETE CASCADE).
 *
 * Теперь новая сессия — не чаще SESSIONS_PER_IDENTITY_WINDOW раз за окно на
 * личность; сверх того продолжается последняя (left_at снова пуст):
 * посещаемость остаётся непрерывной от первого входа до последнего выхода,
 * самая ранняя строка (ответы) не меняется. Вход при этом не блокируется.
 */
const SESSION_HISTORY_WINDOW_MS = 60 * 60 * 1000;
const SESSIONS_PER_IDENTITY_WINDOW = 5;
/** Окно потолка новых гостевых личностей урока (`presence.admitGuest`). */
const NEW_GUESTS_WINDOW_MS = 10 * 60 * 1000;
/**
 * Новых гостевых личностей на урок за окно: вдвое больше мест — весь класс
 * входит разом, плюс вторые устройства и вход заново после истёкшей сессии.
 */
function newGuestsPerWindow(): number {
  return env.LESSON_MAX_GUESTS * 2;
}

async function recordSession(
  actor: LessonActor,
  lessonId: string,
  identity: { userId: string | null; guestId: string | null },
  history: Awaited<ReturnType<typeof repo.findSessionHistory>> | null,
): Promise<void> {
  const latest = history?.latest ?? null;
  if (latest && latest.leftAt === null) return;
  if (latest && (history?.recent ?? 0) >= SESSIONS_PER_IDENTITY_WINDOW) {
    await repo.reopenSession(latest.id);
    return;
  }
  await repo.insertJoin({
    lessonId,
    kind: actor.kind,
    userId: identity.userId,
    guestId: identity.guestId,
    displayName: actor.kind === "staff" ? null : actor.displayName,
  });
}

/** Явный выход (кнопка «Выйти»/POST leave) — без grace-периода на переподключение. */
export async function leave(actor: LessonActor, lessonId: string, tabId?: string): Promise<void> {
  // Закрыл одну из нескольких вкладок персонала — уходит только она: человек
  // остаётся в уроке и в посещаемости, пока открыта хоть одна.
  let slot = 1;
  if (actor.kind === "staff" && tabId) {
    const slots = await presence.listSessionSlots(lessonId, actor.participantId);
    slot = [...slots].find(([, e]) => e.tabId === tabId)?.[0] ?? 1;
    const room = await lessonsService.findLivekitRoom(lessonId);
    const others = room ? await connectedSlots(room, actor.participantId) : new Set<number>();
    others.delete(slot);
    if (others.size > 0) {
      await presence.releaseSessionSlot(lessonId, actor.participantId, slot);
      try {
        await mediaService.removeParticipant(room!, mediaService.mediaIdentity(actor.participantId, slot));
      } catch (err) {
        logTaskFailure("rooms.leave_livekit", err, { lessonId, participantId: actor.participantId });
      }
      return;
    }
  }
  await presence.clearSessionSlots(lessonId, actor.participantId);
  const leaving = await presence.getParticipant(lessonId, actor.participantId);
  await presence.removeParticipant(lessonId, actor.participantId);
  // Выход — и из медиа тоже: раньше участник оставался в комнате LiveKit, а
  // его токен позволял вернуться в неё в обход урока, невидимым для сетки
  // учителя (аудит 2026-10-05, G-01). Отметка живёт дольше любого токена,
  // который у него мог остаться; новый `/join` её снимает.
  await presence.markLeft(lessonId, actor.participantId, mediaService.mediaTokenTtlSeconds(actor.kind) + LEFT_MARK_MARGIN_SECONDS);
  await repo.closeOpenSession(lessonId, actor.participantId);
  await presence.releaseScreenShare(lessonId, actor.participantId);
  emitPresenceEvent(lessonId, leaving, { type: "participant_left", userId: actor.participantId });
  const livekitRoom = await lessonsService.findLivekitRoom(lessonId);
  if (livekitRoom) {
    try {
      await mediaService.removeParticipant(livekitRoom, mediaService.mediaIdentity(actor.participantId, slot));
    } catch (err) {
      logTaskFailure("rooms.leave_livekit", err, { lessonId, participantId: actor.participantId });
    }
  }
  await scheduleAutoEndIfEmpty(lessonId);
}

/**
 * Запас отметки выхода сверх TTL токена приложения: LiveKit сам продлевает
 * токен подключённому клиенту, и у вышедшего мог остаться продлённый.
 */
const LEFT_MARK_MARGIN_SECONDS = 30 * 60;

/**
 * Пользовательский баг (2026-09-14): «2 демонстрации разом ломают сетку камер».
 * Раньше клиент публиковал трек сразу, а сервер разруливал конфликт УЖЕ
 * ПОСЛЕ публикации, вебхуком (`handleScreenShareStartedWebhook`) — окно
 * гонки между «оба трека уже летят» и «вебхук погасил лишний» давало на
 * клиенте на миг 2 живых демонстрации разом (что-то в рендере/подписке на
 * них ломалось). Теперь клиент СНАЧАЛА спрашивает разрешение здесь и
 * публикует трек, только если `granted: true` — гонки между двумя claim'ами
 * не бывает, `SET NX` в Redis атомарен.
 *
 * Не-персонал (гость/ученик): отказ, если лок уже занят кем угодно —
 * значит кто-то уже делится, показываем чьё имя.
 * Персонал (учитель/админ): безусловный перехват (приоритет, Э7.2, как и
 * раньше) — если лок был занят другим участником, тот получает
 * `screen_share_preempted` по WS и обязан сам остановить свой трек
 * локально (см. `RoomPage.tsx`) — сервер его трек не публикует и не может
 * заставить браузер прекратить захват экрана без участия клиента.
 */
export async function claimScreenShare(
  actor: LessonActor,
  lessonId: string,
): Promise<ClaimScreenShareResponse> {
  await assertMembership(actor, lessonId);

  if (actor.kind === "staff" || (await presence.isCohost(lessonId, actor.participantId))) {
    const previousHolder = await presence.getScreenShareHolder(lessonId);
    await presence.forceClaimScreenShare(lessonId, actor.participantId);
    await presence.clearActivityOverShare(lessonId);
    if (previousHolder && previousHolder !== actor.participantId) {
      emitRoomEvent(lessonId, { type: "screen_share_preempted", userId: previousHolder });
    }
    return { granted: true, holderName: null };
  }

  const granted = await presence.claimScreenShare(lessonId, actor.participantId);
  if (granted) {
    await presence.clearActivityOverShare(lessonId);
    return { granted: true, holderName: null };
  }

  const holderId = await presence.getScreenShareHolder(lessonId);
  const holder = holderId ? await presence.getParticipant(lessonId, holderId) : null;
  return { granted: false, holderName: holder?.fullName ?? null };
}

/** Явный отказ от лока — по клику «Стоп» (до/без ожидания вебхука `track_unpublished`, тот освободит и сам — подстраховка на разрыв связи). */
export async function releaseScreenShareClaim(actor: LessonActor, lessonId: string): Promise<void> {
  await presence.releaseScreenShare(lessonId, actor.participantId);
}

/**
 * Подключение WS к уже созданному через POST /join участнику комнаты.
 * Возвращает null, если участник ещё не входил в урок через HTTP — сокет должен закрыться.
 */
export async function attachSocket(lessonId: string, userId: string): Promise<ParticipantSnapshot | null> {
  const result = await presence.patchParticipant(lessonId, userId, { connected: true, lastSeenAt: Date.now() });
  if (!result) return null;
  if (!result.before.connected) {
    emitPresenceEvent(lessonId, result.after, { type: "participant_updated", participant: toSnapshot(userId, result.after) });
  }
  return toSnapshot(userId, result.after);
}

/** Разрыв WS-соединения (не намеренный выход) — даём grace-период на переподключение. */
export async function markDisconnected(lessonId: string, userId: string): Promise<void> {
  const result = await presence.patchParticipant(
    lessonId,
    userId,
    { connected: false, lastSeenAt: Date.now() },
    { connected: true },
  );
  if (!result) return;
  emitPresenceEvent(lessonId, result.after, { type: "participant_updated", participant: toSnapshot(userId, result.after) });
}

/**
 * Pong живого сокета. Возвращает `false`, если участника в комнате уже нет
 * (sweep удалил после долгого молчания) — сокет тогда нужно закрыть, чтобы
 * клиент вошёл заново, иначе он висит «на связи», невидимый для остальных.
 */
export async function touchHeartbeat(lessonId: string, userId: string): Promise<boolean> {
  const result = await presence.patchParticipant(lessonId, userId, { connected: true, lastSeenAt: Date.now() });
  if (!result) return false;
  // Sweep мог снять `connected` за пропуск pong-ов (короткий обрыв сети), а
  // сокет при этом выжил — без восстановления участник остаётся скрытым из
  // сетки камер до перезагрузки страницы.
  if (!result.before.connected) {
    emitPresenceEvent(lessonId, result.after, { type: "participant_updated", participant: toSnapshot(userId, result.after) });
  }
  return true;
}

export async function setHandRaised(
  actor: LessonActor,
  lessonId: string,
  raised: boolean,
): Promise<void> {
  await assertMembership(actor, lessonId);
  // Повторное «поднять» не сдвигает ученика в конец очереди.
  const current = raised ? await presence.getParticipant(lessonId, actor.participantId) : null;
  const raisedAt = raised ? (current?.handRaised && current.handRaisedAt ? current.handRaisedAt : new Date().toISOString()) : null;
  const result = await presence.patchParticipant(lessonId, actor.participantId, {
    handRaised: raised,
    handRaisedAt: raisedAt,
    lastSeenAt: Date.now(),
  });
  if (!result) {
    throw new AppError(409, "not_in_room", "Сначала войдите в урок");
  }
  emitRoomEvent(lessonId, { type: "hand_raised", userId: actor.participantId, raised, raisedAt });
}

/**
 * Учитель опускает руку одному ученику (`targetUserId`) или всем сразу.
 * Авторизация — как у закрепления и мьюта: учитель-владелец урока или админ.
 */
export async function lowerHands(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  targetUserId?: string,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может опускать руки участникам");
  }
  const participants = await presence.listParticipants(lessonId);
  for (const [userId, entry] of participants) {
    if (!entry.handRaised || (targetUserId && userId !== targetUserId)) continue;
    const result = await presence.patchParticipant(lessonId, userId, { handRaised: false, handRaisedAt: null });
    if (result) emitRoomEvent(lessonId, { type: "hand_raised", userId, raised: false, raisedAt: null });
  }
}

/**
 * Учитель закрепляет/открепляет участника в видимой сетке видео (Э6.3,
 * §5.3 ТЗ) — не право (не в `ParticipantPermissions`, участник сам себя
 * закрепить не может), обычное ephemeral-состояние на presence-записи, тот
 * же паттерн, что `setHandRaised`, но выставляет не сам участник, а учитель
 * над кем-то другим — авторизация как у `updatePermissions`/
 * `muteParticipantNow`.
 */
export async function setPinned(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  targetUserId: string,
  pinned: boolean,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может закреплять участников в сетке видео");
  }
  const result = await presence.patchParticipant(lessonId, targetUserId, { pinned });
  if (!result) {
    throw new AppError(404, "not_found", "Участник не найден в комнате");
  }
  emitRoomEvent(lessonId, { type: "participant_pinned", userId: targetUserId, pinned });
}

/**
 * Учитель переключает режим урока (Э6.4, §5.3 ТЗ) — управляет медиапрофилем
 * видео (какой видимый набор строит `VideoSubscriptionManager` на клиенте),
 * не правами участников. Хранится в Redis (`presence.ts`), не в Postgres —
 * ephemeral переключатель одного текущего урока, не аудируемая история, тот
 * же характер хранения, что у presence-записей участников.
 */
export async function setLessonMode(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  mode: LessonMode,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может менять режим урока");
  }
  await presence.setLessonMode(lessonId, mode);
  emitRoomEvent(lessonId, { type: "lesson_mode", mode });
}

/**
 * Учитель переключает стейдж урока (доска/плитки) — тот же результат
 * должны увидеть все участники, не только он сам (Э12 полировка «синхрон
 * открытия доски у всех»). Право то же, что у `setLessonMode` выше: только
 * admin или сам учитель этого урока — не методист (наблюдатель) и не гость.
 */
/**
 * Э10.6 — текущий стейдж без похода в БД/авторизации персонала: recorder
 * шаблона записи (`rooms/ws.ts`) шлёт его сразу при подключении, чтобы не
 * ждать следующего `stage_changed`, если запись стартовала уже при открытой
 * доске. Сам факт «какой сейчас стейдж» не секрет (см. `isLessonRecordingActive`
 * — тот же принцип, recordings/service.ts).
 */
/**
 * Состояние урока, которое участник получает только событиями: при каждом
 * (пере)подключении канала урока шлём его заново. Пока сокет был разорван или
 * брошен клиентом как зависший, `stage_changed`/`lesson_mode`/`entry_locked`
 * терялись — ученик оставался на старом стейдже до следующего переключения.
 */
export async function getLessonStateSnapshot(
  lessonId: string,
): Promise<{
  stage: LessonStage;
  mode: LessonMode;
  entryLocked: boolean;
  chatLocked: boolean;
  chatFilesLocked: boolean;
  currentActivityId: string | null;
  activityOverShare: boolean;
}> {
  const [stage, mode, entryLocked, chatLocked, chatFilesLocked, currentActivityId, activityOverShare] = await Promise.all([
    presence.getLessonStage(lessonId),
    presence.getLessonMode(lessonId),
    presence.isEntryLocked(lessonId),
    presence.isChatLocked(lessonId),
    presence.isChatFilesLocked(lessonId),
    presence.getCurrentActivity(lessonId),
    presence.isActivityOverShare(lessonId),
  ]);
  return { stage, mode, entryLocked, chatLocked, chatFilesLocked, currentActivityId, activityOverShare };
}

export async function getCurrentLessonStage(lessonId: string): Promise<LessonStage> {
  return presence.getLessonStage(lessonId);
}

export async function setLessonStage(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  stage: LessonStage,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может переключать стейдж");
  }
  await presence.setLessonStage(lessonId, stage);
  // Учитель перешёл к доске или участникам — выданное раньше задание больше
  // не «текущее»: вошедшим позже его не открываем.
  await presence.setCurrentActivity(lessonId, null);
  emitRoomEvent(lessonId, { type: "stage_changed", stage });
}

/**
 * Учитель выдал задание — запомнить как текущее урока. Сигнал
 * `activity_started` получают только те, кто уже в уроке; вошедшие позже
 * (опоздали, переподключились с другого устройства) раньше задания не
 * видели — оно было только в «Материалах» (UX-аудит 2026-10-13).
 */
export async function setCurrentActivity(lessonId: string, activityId: string): Promise<void> {
  await presence.setCurrentActivity(lessonId, activityId);
}

/**
 * Меняет права участника (Э1) и, если это влияет на аудио, синхронизирует уже
 * выданный LiveKit-грант вживую (Э2.5) — токен неизменяем, простое обновление
 * presence само по себе звук не включит/не выключит. Читать построчно (§1.2
 * CLAUDE.md): порядок шагов важен — LiveKit обновляется ДО presence/WS-broadcast,
 * чтобы при сетевом сбое учитель увидел ошибку и не думал, что ученика
 * замьютили, пока тот технически всё ещё может говорить.
 */
export async function updatePermissions(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  targetUserId: string,
  patch: UpdateParticipantPermissionsRequest,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может менять права участников");
  }
  const entry = await presence.getParticipant(lessonId, targetUserId);
  if (!entry) {
    throw new AppError(404, "not_found", "Участник не найден в комнате");
  }

  // Лимита «не более 4 говорящих учеников» (§5.2 ТЗ) больше нет — снят
  // решением владельца 2026-10-11 вместе с микрофоном учеников по умолчанию
  // (studentsCanSpeak, packages/shared/src/lessons.ts).

  const permissions = { ...entry.permissions, ...patch };
  const livekitRoom = await lessonsService.ensureLivekitRoom(schoolId, lessonId);
  await mediaService.updateLivePermissions(livekitRoom, targetUserId, permissions, entry.kind);

  const result = await presence.patchParticipant(lessonId, targetUserId, { permissions });
  if (!result) {
    throw new AppError(404, "not_found", "Участник не найден в комнате");
  }
  if (entry.kind === "guest") await presence.setGrantedPermissions(lessonId, targetUserId, permissions);
  // Э3.8: живой пуш canDraw в canvas — тем же способом (rooms → canvas,
  // не наоборот, см. заметки Э3.2), что closeCanvasDocument. Только когда
  // patch реально трогает canDraw — иначе бессмысленный вызов на каждое
  // изменение canSpeak/canShareScreen.
  if (patch.canDraw !== undefined) {
    canvasService.setDrawPermission(lessonId, targetUserId, permissions.canDraw);
  }
  emitRoomEvent(lessonId, { type: "permissions_updated", userId: targetUserId, permissions: result.after.permissions });
}

/**
 * Глобальный тумблер «ученики могут рисовать» (Э3.8) — массово меняет
 * canDraw у всех подключённых учеников разом, учителя/со-учителей не
 * трогает. Не переиспользует `updatePermissions` в цикле: там есть
 * проверка лимита микрофонов и синхронизация LiveKit-гранта — оба
 * нерелевантны для canDraw (право рисования не влияет на аудио-грант).
 */
export async function setDrawForAllStudents(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  canDraw: boolean,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может управлять правом рисования всех участников");
  }
  const participants = await presence.listParticipants(lessonId);
  for (const [userId, entry] of participants) {
    if (entry.kind !== "guest" || entry.cohost) continue;
    const result = await presence.patchParticipant(lessonId, userId, { permissions: { canDraw } });
    if (!result) continue;
    await presence.setGrantedPermissions(lessonId, userId, result.after.permissions);
    canvasService.setDrawPermission(lessonId, userId, canDraw);
  }
  emitRoomEvent(lessonId, { type: "presence", participants: await listParticipantsSnapshot(lessonId) });
}

/** Учитель принудительно глушит одного ученика (Э2.5) — право говорить не отзывается, ученик может включить микрофон обратно сам. */
export async function muteParticipantNow(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  targetUserId: string,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может глушить микрофоны участников");
  }
  const livekitRoom = await lessonsService.ensureLivekitRoom(schoolId, lessonId);
  await mediaService.muteParticipant(livekitRoom, targetUserId);
  // Сотрудник открыл урок в нескольких вкладках — глушим и остальные.
  for (const extra of await connectedSlots(livekitRoom, targetUserId)) {
    if (extra > 1) await mediaService.muteParticipant(livekitRoom, mediaService.mediaIdentity(targetUserId, extra));
  }
  emitRoomEvent(lessonId, { type: "microphones_muted", userIds: [targetUserId] });
}

/** «Мьют всех» (Э2.5) — глушит микрофоны всех подключённых учеников одной кнопкой, учителя не трогает. */
export async function muteAllNow(schoolId: string, lessonId: string, requester: AccessTokenPayload): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может заглушить всех участников");
  }
  const livekitRoom = await lessonsService.ensureLivekitRoom(schoolId, lessonId);
  const participants = await presence.listParticipants(lessonId);
  const studentIds = [...participants.entries()]
    .filter(([, entry]) => entry.kind === "guest" && !entry.cohost)
    .map(([userId]) => userId);
  await mediaService.muteMicrophones(livekitRoom, studentIds);
  if (studentIds.length > 0) emitRoomEvent(lessonId, { type: "microphones_muted", userIds: studentIds });
}

async function assertLessonTeacher(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  message: string,
): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", message);
  }
}

/** Участник сейчас в уроке (есть в presence и на связи). */
export async function isParticipantConnected(lessonId: string, participantId: string): Promise<boolean> {
  const entry = await presence.getParticipant(lessonId, participantId);
  return entry?.connected === true;
}

/** Гость с правами учителя — для `app.authenticate` (гейт эндпоинтов учителя). */
export async function isLessonCohost(lessonId: string, guestId: string): Promise<boolean> {
  return presence.isCohost(lessonId, guestId);
}

/**
 * Выдать/забрать у гостя права учителя. Только администратор (решение
 * владельца 2026-10-13) — ни учитель урока, ни сам гость с правами учителя
 * (`role: "teacher"` у делегированного `request.user`) сюда не проходят.
 * Читать построчно: это выдача прав.
 *  - выдача: все медиаправа (LiveKit-грант обновляется до presence, как в
 *    `updatePermissions`), рисование, приоритет демонстрации, и эндпоинты
 *    учителя этого урока (`plugins/authenticate.ts#DELEGATED_ROUTES`);
 *  - отзыв: права ученика по настройкам урока; эндпоинты учителя закрываются
 *    со следующего же запроса (флаг проверяется на каждом).
 */
export async function setCohost(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  targetUserId: string,
  cohost: boolean,
): Promise<void> {
  if (requester.role !== "admin" || requester.lessonScope) {
    throw new AppError(403, "forbidden", "Выдать права учителя может только администратор");
  }
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const entry = await presence.getParticipant(lessonId, targetUserId);
  if (!entry) {
    throw new AppError(404, "not_found", "Участник не найден в комнате");
  }
  if (entry.kind !== "guest") {
    throw new AppError(409, "not_a_guest", "Права учителя выдаются только внешнему участнику");
  }
  const permissions: ParticipantPermissions = cohost
    ? { canDraw: true, canSpeak: true, canShareScreen: true, canPublishVideo: true }
    : guestPermissionsFromSettings(lesson.settings);
  const livekitRoom = await lessonsService.ensureLivekitRoom(schoolId, lessonId);
  await mediaService.updateLivePermissions(livekitRoom, targetUserId, permissions, entry.kind);

  await presence.setCohost(lessonId, targetUserId, cohost);
  const result = await presence.patchParticipant(lessonId, targetUserId, { permissions, cohost });
  if (!result) {
    throw new AppError(404, "not_found", "Участник не найден в комнате");
  }
  await presence.setGrantedPermissions(lessonId, targetUserId, permissions);
  canvasService.setDrawPermission(lessonId, targetUserId, permissions.canDraw);
  emitRoomEvent(lessonId, { type: "participant_updated", participant: toSnapshot(targetUserId, result.after) });
  emitRoomEvent(lessonId, { type: "permissions_updated", userId: targetUserId, permissions: result.after.permissions });
}

/** Учитель закрыл/открыл чат ученикам: писать могут только учитель, админ и гости с правами учителя. */
export async function setChatLocked(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  locked: boolean,
): Promise<void> {
  await assertLessonTeacher(schoolId, lessonId, requester, "Только учитель урока может закрыть чат");
  await presence.setChatLocked(lessonId, locked);
  emitRoomEvent(lessonId, { type: "chat_locked", locked });
}

/** Учитель запретил/разрешил ученикам отправлять файлы; писать они могут по-прежнему. */
export async function setChatFilesLocked(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  locked: boolean,
): Promise<void> {
  await assertLessonTeacher(schoolId, lessonId, requester, "Только учитель урока может запретить файлы");
  await presence.setChatFilesLocked(lessonId, locked);
  emitRoomEvent(lessonId, { type: "chat_files_locked", locked });
}

/**
 * «Удалить из урока» — только ученика (гостя). Читать построчно: это гейт
 * доступа. Гостевая сессия отзывается первой — после этого ученик не пройдёт
 * ни `POST /join`, ни WS, ни доску, ни задания, даже если какой-то шаг ниже
 * упадёт. Дальше — выкинуть из presence, LiveKit и доски. Вернуться по ссылке
 * с новым именем он может, пока вход не закрыт (`setEntryLocked`).
 */
export async function removeParticipant(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  targetUserId: string,
): Promise<void> {
  await assertLessonTeacher(schoolId, lessonId, requester, "Только учитель урока может удалять участников");
  const entry = await presence.getParticipant(lessonId, targetUserId);
  if (!entry) {
    throw new AppError(404, "not_found", "Участник не найден в комнате");
  }
  if (entry.kind !== "guest") {
    throw new AppError(409, "cannot_remove_staff", "Из урока можно удалить только ученика");
  }

  await guestsService.revokeGuestSession(targetUserId);
  await evictGuest(schoolId, lessonId, targetUserId, "removed");
  await scheduleAutoEndIfEmpty(lessonId);
}

/** Убрать гостя из presence, WS, доски и LiveKit. Доступ к уроку уже отозван вызывающим. */
async function evictGuest(
  schoolId: string,
  lessonId: string,
  guestId: string,
  reason: "removed" | "link_rotated",
): Promise<void> {
  await presence.removeParticipant(lessonId, guestId);
  await presence.clearGrantedPermissions(lessonId, guestId);
  await presence.setCohost(lessonId, guestId, false);
  await presence.releaseScreenShare(lessonId, guestId);
  await repo.closeOpenSession(lessonId, guestId);
  // Сначала сообщение: WS удалённого закрывается по нему (rooms/ws.ts), и
  // клиент показывает «вас удалили», а не переподключается.
  emitRoomEvent(lessonId, { type: "participant_removed", userId: guestId, reason });
  canvasService.disconnectCanvasParticipant(lessonId, guestId);
  const livekitRoom = await lessonsService.ensureLivekitRoom(schoolId, lessonId);
  await mediaService.removeParticipant(livekitRoom, guestId);
}

/**
 * Ссылка урока перевыпущена — все гости выходят: их сессии и так больше не
 * проходят проверку (хеш ссылки в токене не совпадает), но уже открытые WS,
 * доска и медиа жили дальше. Персонал остаётся.
 */
async function evictAllGuestsAfterLinkRotation(lessonId: string): Promise<void> {
  const participants = await presence.listParticipants(lessonId);
  const guests = [...participants.entries()].filter(([, e]) => e.kind === "guest").map(([id]) => id);
  if (guests.length === 0) return;
  const lesson = await lessonsService.getLessonForGuestSession(lessonId);
  if (!lesson) return;
  for (const guestId of guests) {
    // Отзыв нужен ради медиа: LiveKit-токен гостя живёт до конца его сессии,
    // и вебхук participant_joined выкидывает только отозванных.
    await guestsService.revokeGuestSession(guestId);
    await evictGuest(lesson.schoolId, lessonId, guestId, "link_rotated").catch((err: unknown) =>
      logTaskFailure("rooms.remove_guest_after_link_rotation", err, { lessonId, participantId: guestId }),
    );
  }
  await scheduleAutoEndIfEmpty(lessonId);
}

lessonsService.onJoinLinkRotated(evictAllGuestsAfterLinkRotation);

/**
 * Администратор убрал учителей из аудитории: новые запросы и так не проходят
 * (список учителей читается на каждом), но открытые WS, доска и медиа жили бы
 * дальше. Администратор школы доступ сохраняет — он входит в любой урок.
 * Отметка «вышел» закрывает возврат в медиа старым токеном
 * (`handleParticipantJoinedWebhook`); новый `/join` её снимает.
 */
async function evictUnassignedTeachers(schoolId: string, lessonId: string, userIds: string[]): Promise<void> {
  for (const userId of userIds) {
    try {
      const user = await usersService.getUserForAuth(schoolId, userId);
      if (user?.role === "admin") continue;
      const slots = [...(await presence.listSessionSlots(lessonId, userId)).keys()];
      await presence.markLeft(lessonId, userId, mediaService.mediaTokenTtlSeconds("staff") + LEFT_MARK_MARGIN_SECONDS);
      if (!(await presence.getParticipant(lessonId, userId))) continue;
      await presence.clearSessionSlots(lessonId, userId);
      await presence.removeParticipant(lessonId, userId);
      await presence.releaseScreenShare(lessonId, userId);
      await repo.closeOpenSession(lessonId, userId);
      emitRoomEvent(lessonId, { type: "participant_removed", userId, reason: "unassigned" });
      canvasService.disconnectCanvasParticipant(lessonId, userId);
      const livekitRoom = await lessonsService.findLivekitRoom(lessonId);
      if (!livekitRoom) continue;
      for (const slot of new Set([1, ...slots])) {
        await mediaService.removeParticipant(livekitRoom, mediaService.mediaIdentity(userId, slot));
      }
    } catch (err) {
      logTaskFailure("rooms.evict_unassigned_teacher", err, { lessonId, participantId: userId });
    }
  }
  await scheduleAutoEndIfEmpty(lessonId);
}

lessonsService.onTeachersUnassigned(evictUnassignedTeachers);

/** «Закрыть вход» — новые ученики по ссылке не попадут, уже бывшие на уроке вернуться могут. */
export async function setEntryLocked(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  locked: boolean,
): Promise<void> {
  await assertLessonTeacher(schoolId, lessonId, requester, "Только учитель урока может закрывать вход");
  await presence.setEntryLocked(lessonId, locked);
  emitRoomEvent(lessonId, { type: "entry_locked", locked });
}

/**
 * LiveKit-вебхук `participant_joined`: медиа-токен гостя живёт до конца его
 * сессии, и удалённый ученик мог бы подключиться к комнате им напрямую, в
 * обход приложения. Выкидываем такого сразу после входа.
 */
export async function handleParticipantJoinedWebhook(livekitRoom: string, identity: string): Promise<void> {
  const userId = mediaService.parseMediaIdentity(identity).participantId;
  if (await guestsService.isGuestSessionRevoked(userId)) {
    await mediaService.removeParticipant(livekitRoom, identity);
    return;
  }
  // Медиа-токен гостя живёт всю гостевую сессию, а права в нём — на момент
  // выдачи. Отозванное учителем право (микрофон/камера/экран) возвращалось,
  // если ученик переподключался к LiveKit со старым токеном в обход join —
  // при каждом подключении приводим грант к текущим правам из presence.
  const lesson = await lessonsService.getLessonByLivekitRoom(livekitRoom);
  if (!lesson) return;
  const entry = await presence.getParticipant(lesson.id, userId);
  if (entry) {
    if (entry.kind === "staff") return;
    await mediaService.updateLivePermissions(livekitRoom, userId, entry.permissions, entry.kind);
    return;
  }
  // Сам вышел из урока и подключился к медиа снова не через `/join` (старым
  // токеном) — в уроке его нет, и учитель его не видит: выкидываем (G-01).
  if (await presence.hasLeft(lesson.id, userId)) {
    logger().warn({ lessonId: lesson.id, participantId: userId }, "livekit: участник вне урока подключился к медиа — удалён");
    await mediaService.removeParticipant(livekitRoom, identity);
    return;
  }
  // Presence уже снят зачисткой (связь пропала дольше grace) — права как у
  // входящего заново гостя: сохранённый грант учителя или настройки урока.
  const wasGuest = await repo.findCanonicalParticipant(lesson.id, { userId: null, guestId: userId });
  if (!wasGuest) return;
  const permissions =
    (await presence.getGrantedPermissions(lesson.id, userId)) ?? guestPermissionsFromSettings(lesson.settings);
  await mediaService.updateLivePermissions(livekitRoom, userId, permissions, "guest");
}

/**
 * LiveKit-вебхук `participant_left` (Э2.7) — дополнительная страховка для
 * журнала посещаемости, не замена основного пути. Обычный выход (`leave()`)
 * и sweep по heartbeat уже закрывают `lesson_participants.left_at`; этот
 * путь ловит случаи, где ни то, ни другое не сработало вовремя (авария
 * браузера/сети, где WS не успел штатно закрыться). Осознанно НЕ трогает
 * `presence`/WS-бродкаст — вебхук не знает про grace-период на
 * переподключение (`RECONNECT_GRACE_MS`), и его наивное «участник вышел»
 * могло бы конфликтовать с более аккуратной логикой в `markDisconnected`.
 * Идемпотентно (`repo.closeOpenSession` бьёт по `WHERE left_at IS NULL`).
 */
export async function handleParticipantLeftWebhook(livekitRoom: string, identity: string): Promise<void> {
  const lesson = await lessonsService.getLessonByLivekitRoom(livekitRoom);
  if (!lesson) return;
  const userId = mediaService.parseMediaIdentity(identity).participantId;
  // Ушла одна из вкладок сотрудника, другие на месте — он всё ещё на уроке.
  if ((await connectedSlots(livekitRoom, userId)).size > 0) return;
  await repo.closeOpenSession(lesson.id, userId);
  // Подстраховка на разрыв связи без явного leave()/track_unpublished (см. releaseScreenShare выше).
  await presence.releaseScreenShare(lesson.id, userId);
}

/**
 * LiveKit-вебхук `room_finished` (Э2.7) — авторитетный сигнал от самого
 * медиасервера, что комната реально закрылась (краш процесса, ручное
 * `deleteRoom`, истёкший `emptyTimeout`), независимо от нашего собственного
 * 15-минутного таймера пустой комнаты.
 *
 * Э12.9: урок постоянный, «завершать» его больше нечем — вебхук освобождает
 * ресурсы закрывшейся комнаты (таймер, Y.Doc, отметка активности) и на этом
 * всё. Идемпотентно: повторный вызов на уже убранной комнате безвреден.
 */
export async function handleRoomFinishedWebhook(livekitRoom: string): Promise<void> {
  const lesson = await lessonsService.getLessonByLivekitRoom(livekitRoom);
  if (!lesson) return;
  clearEmptyRoomTimer(lesson.id);
  canvasService.closeCanvasDocument(lesson.id);
  activeLessons.delete(lesson.id);
}

/**
 * LiveKit-вебхук `track_published` для источника SCREEN_SHARE (Э7.2 + Э7.3).
 * Читать построчно (§1.2 CLAUDE.md) — область «не делегировать вслепую»
 * (логика прав + WebRTC): порядок здесь важен, каждый шаг меняет то, что
 * реально видят участники урока.
 *
 * Э7.2, §5.2 ТЗ: «максимум 1 демонстрация одновременно, приоритет
 * учителю». LiveKit сам это не ограничивает (грант лишь разрешает ИСТОЧНИК
 * SCREEN_SHARE, не следит, сколько таких треков уже опубликовано в
 * комнате) — решение принимается здесь, ПОСЛЕ факта публикации, не
 * заранее: WebRTC-негоциацию на клиенте нельзя отменить с сервера ДО того,
 * как трек уже пошёл, можно только замьютить его сразу после.
 *   - Новый публикатор — учитель/админ: гасим ЧУЖИЕ демонстрации (приоритет
 *     учителю — не важно, кто уже делился).
 *   - Новый публикатор — ученик, и кто-то уже делится (не важно, кто): гасим
 *     СВЕЖУЮ демонстрацию сразу — конфликтующие демонстрации учеников не
 *     разрешаются по принципу «кто первый», а мы верны формулировке задачи
 *     («максимум 1»), не изобретаем очередь.
 *
 * Э7.3, §5.3 ТЗ: «автопереход урока в режим Лекция на время демонстрации» —
 * только если демонстрация РЕАЛЬНО состоялась (не была тут же погашена
 * веткой Э7.2 выше). Текущий режим сохраняется в `modeBeforeShare`
 * (`presence.ts`), ТОЛЬКО если он ещё не был сохранён — повторный старт
 * демонстрации (например, вторая от того же участника, пока первая ещё не
 * закончилась) не должен затереть исходный режим значением `lecture`,
 * которое сам же и выставил.
 */
export async function handleScreenShareStartedWebhook(livekitRoom: string, identity: string): Promise<void> {
  const lesson = await lessonsService.getLessonByLivekitRoom(livekitRoom);
  if (!lesson) return;

  const publisher = await presence.getParticipant(lesson.id, mediaService.parseMediaIdentity(identity).participantId);
  const isPublisherStaff = publisher?.kind === "staff" || publisher?.cohost === true;
  const others = await mediaService.findOtherActiveScreenShares(livekitRoom, identity);

  if (others.length > 0) {
    if (!isPublisherStaff) {
      // Не учитель, а демонстрация уже идёт — новую гасим, старая продолжается.
      await mediaService.muteScreenShare(livekitRoom, identity);
      return;
    }
    // Учитель — приоритет, гасим все чужие демонстрации.
    await Promise.all(others.map((identity) => mediaService.muteScreenShare(livekitRoom, identity)));
  }

  const currentMode = await presence.getLessonMode(lesson.id);
  if (currentMode !== "lecture") {
    const alreadySaved = await presence.getLessonModeBeforeShare(lesson.id);
    if (alreadySaved === null) {
      await presence.setLessonModeBeforeShare(lesson.id, currentMode);
    }
  }
  await presence.setLessonMode(lesson.id, "lecture");
  emitRoomEvent(lesson.id, { type: "lesson_mode", mode: "lecture" });
}

/**
 * LiveKit-вебхук `track_unpublished` для источника SCREEN_SHARE (Э7.3) —
 * возвращает режим урока, сохранённый `handleScreenShareStartedWebhook` до
 * начала демонстрации. Проверяет через LiveKit (`findOtherActiveScreenShares`
 * без исключения), что демонстраций в комнате больше не осталось вовсе —
 * иначе преждевременно вернул бы режим, пока другая демонстрация (или та
 * же, переподключившаяся) ещё идёт. Если сохранённого режима нет (`null`)
 * — режим уже был `lecture` до демонстрации, восстанавливать нечего.
 */
export async function handleScreenShareStoppedWebhook(livekitRoom: string, identity?: string): Promise<void> {
  const lesson = await lessonsService.getLessonByLivekitRoom(livekitRoom);
  if (!lesson) return;

  // Подстраховка на случай, если клиент не успел/не смог сам вызвать
  // release (обрыв связи, закрытая вкладка) — реальное состояние LiveKit
  // надёжнее клиентского вызова. `releaseScreenShare` — compare-and-delete,
  // чужой уже перехваченный лок не тронет.
  if (identity) await presence.releaseScreenShare(lesson.id, mediaService.parseMediaIdentity(identity).participantId);

  const stillSharing = await mediaService.findOtherActiveScreenShares(livekitRoom);
  if (stillSharing.length > 0) return;

  const before = await presence.getLessonModeBeforeShare(lesson.id);
  if (before === null) return;

  await presence.setLessonMode(lesson.id, before);
  await presence.setLessonModeBeforeShare(lesson.id, null);
  emitRoomEvent(lesson.id, { type: "lesson_mode", mode: before });
}

/** Сколько повтор ждёт, пока первый запрос с тем же ключом допишет сообщение. */
const CHAT_IDEMPOTENCY_WAIT_MS = 5000;
const CHAT_IDEMPOTENCY_POLL_MS = 100;

/**
 * G-05: потолок чата. Каждое сообщение — INSERT и рассылка всем сокетам
 * урока, а отдельного лимита не было (только общий 300 запросов в минуту на
 * личность). Ученик в активном чате пишет раз в несколько секунд; 8 сообщений
 * за 10 с — уже вставка подряд. Класс на 30 человек, где все разом отвечают в
 * чат, — 30 сообщений за 10 с при потолке урока 120. Учителю — только
 * потолок урока: он может вставить несколько строк подряд.
 */
export const CHAT_RATE_WINDOW_MS = 10_000;
export const CHAT_MESSAGES_PER_PARTICIPANT_WINDOW = 8;
export const CHAT_MESSAGES_PER_LESSON_WINDOW = 120;

async function assertChatRate(actor: LessonActor, lessonId: string): Promise<void> {
  const counts = await presence.hitChatRate(
    lessonId,
    actor.kind === "staff" ? null : actor.participantId,
    CHAT_RATE_WINDOW_MS,
  );
  if (counts.participant > CHAT_MESSAGES_PER_PARTICIPANT_WINDOW || counts.lesson > CHAT_MESSAGES_PER_LESSON_WINDOW) {
    throw new AppError(429, "chat_rate_limited", "Слишком много сообщений подряд — подождите несколько секунд");
  }
}

/** Кто сейчас в уроке и может писать в чат (а с `withFile` — и отправлять файлы). */
async function assertCanChat(actor: LessonActor, lessonId: string, withFile: boolean): Promise<PresenceEntry> {
  await assertMembership(actor, lessonId);
  const entry = await presence.getParticipant(lessonId, actor.participantId);
  if (!entry) {
    throw new AppError(409, "not_in_room", "Сначала войдите в урок");
  }
  if (actor.kind === "guest" && !entry.cohost) {
    if (await presence.isChatLocked(lessonId)) throw new AppError(403, "chat_locked", "Учитель закрыл чат");
    if (await presence.isGameChatLocked(lessonId)) {
      throw new AppError(403, "chat_locked", "Идёт игра — чат откроется после хода");
    }
    if (withFile && (await presence.isChatFilesLocked(lessonId))) {
      throw new AppError(403, "chat_files_locked", "Учитель запретил отправлять файлы");
    }
  }
  return entry;
}

/** Каждый файл — антивирус и пересборка в конвертере, поэтому потолок ниже, чем у сообщений. */
export const CHAT_FILE_RATE_WINDOW_MS = 60_000;
export const CHAT_FILES_PER_PARTICIPANT_WINDOW = 15;
export const CHAT_FILES_PER_LESSON_WINDOW = 90;

/** До чтения тела запроса: чужой, закрытый чат и поток файлов отсекаются, не заняв диск. */
export async function assertCanUploadChatFile(actor: LessonActor, lessonId: string): Promise<void> {
  await assertCanChat(actor, lessonId, true);
  const counts = await presence.hitChatRate(lessonId, actor.participantId, CHAT_FILE_RATE_WINDOW_MS, Date.now(), "chat-file-rate");
  if (counts.participant > CHAT_FILES_PER_PARTICIPANT_WINDOW || counts.lesson > CHAT_FILES_PER_LESSON_WINDOW) {
    throw new AppError(429, "chat_rate_limited", "Слишком много файлов подряд — подождите минуту");
  }
}

/** Принять и проверить файл. Классу он виден только после `sendChatMessage` с его `fileId`. */
export async function uploadChatFile(
  actor: LessonActor,
  lessonId: string,
  file: { stream: NodeJS.ReadableStream; mimetype: string; filename: string },
): Promise<ChatFile> {
  return chatFiles.acceptUpload({
    schoolId: actor.schoolId,
    lessonId,
    uploaderId: actor.participantId,
    stream: file.stream,
    mimeType: file.mimetype,
    filename: file.filename,
  });
}

export async function getChatFilePage(actor: LessonActor, lessonId: string, fileId: string, page: number): Promise<ChatFilePage> {
  await assertMembership(actor, lessonId);
  return chatFiles.getPage(lessonId, fileId, page);
}

export async function sendChatMessage(
  actor: LessonActor,
  lessonId: string,
  body: string,
  clientMessageId?: string,
  fileId?: string,
): Promise<ChatMessage> {
  const entry = await assertCanChat(actor, lessonId, fileId !== undefined);
  // Повтор того же сообщения (ключ идемпотентности уже занят) лимит не тратит:
  // переотправка после обрыва не должна упираться в 429.
  if (!clientMessageId || !(await presence.getChatIdempotencyResult(lessonId, actor.participantId, clientMessageId))) {
    await assertChatRate(actor, lessonId);
  }
  if (clientMessageId && !(await presence.claimChatIdempotency(lessonId, actor.participantId, clientMessageId))) {
    // Повтор того же сообщения: отдаём созданное, второе не пишем и не рассылаем.
    const deadline = Date.now() + CHAT_IDEMPOTENCY_WAIT_MS;
    for (;;) {
      const done = await presence.getChatIdempotencyResult(lessonId, actor.participantId, clientMessageId);
      if (done) return JSON.parse(done) as ChatMessage;
      if (Date.now() > deadline) throw new AppError(409, "chat_duplicate_in_flight", "Сообщение уже отправляется");
      await new Promise((resolve) => setTimeout(resolve, CHAT_IDEMPOTENCY_POLL_MS));
    }
  }
  const isStaff = actor.kind === "staff";
  let row: Awaited<ReturnType<typeof repo.insertChatMessage>>;
  let file: ChatFile | null = null;
  try {
    if (fileId) file = chatFiles.toChatFile(await chatFiles.findUnsent(lessonId, actor.participantId, fileId));
    row = await repo.insertChatMessage({
      lessonId,
      userId: isStaff ? actor.participantId : null,
      guestId: isStaff ? null : actor.participantId,
      authorName: entry.fullName,
      body,
      fileId: fileId ?? null,
    });
  } catch (err) {
    if (clientMessageId) await presence.releaseChatIdempotency(lessonId, actor.participantId, clientMessageId).catch(() => undefined);
    throw err;
  }
  const message: ChatMessage = {
    id: row.id,
    lessonId: row.lessonId,
    userId: row.userId,
    authorId: actor.participantId,
    authorName: entry.fullName,
    body: row.body,
    file,
    createdAt: row.createdAt.toISOString(),
  };
  if (clientMessageId) {
    await presence.setChatIdempotencyResult(lessonId, actor.participantId, clientMessageId, JSON.stringify(message));
  }
  emitRoomEvent(lessonId, { type: "chat_message", message });
  return message;
}

export async function listChatHistory(
  actor: LessonActor,
  lessonId: string,
  query: ListChatQuery,
): Promise<ChatMessage[]> {
  await assertMembership(actor, lessonId);
  const rows = await repo.listChatMessages(lessonId, query.before ? new Date(query.before) : undefined, query.limit);
  return rows.map((row) => ({
    id: row.id,
    lessonId: row.lessonId,
    userId: row.userId,
    authorId: row.userId ?? row.guestId ?? null,
    authorName: row.authorName,
    body: row.body,
    file: row.file ? chatFiles.toChatFile(row.file) : null,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function assertCanModerateChat(schoolId: string, lessonId: string, requester: AccessTokenPayload): Promise<void> {
  const lesson = await lessonsService.getLesson(schoolId, lessonId);
  const isOwnerTeacher = requester.role === "teacher" && lesson.teacherIds.includes(requester.sub);
  if (requester.role !== "admin" && !isOwnerTeacher) {
    throw new AppError(403, "forbidden", "Только учитель урока может модерировать чат");
  }
}

export async function deleteChatMessage(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  messageId: string,
): Promise<void> {
  await assertCanModerateChat(schoolId, lessonId, requester);
  const row = await repo.softDeleteChatMessage(lessonId, messageId, requester.sub);
  if (!row) {
    throw new AppError(404, "not_found", "Сообщение не найдено");
  }
  emitRoomEvent(lessonId, { type: "chat_deleted", messageId });
}

/** «Вернуть» сразу после удаления: пока файл ещё лежит на диске. */
export async function restoreChatMessage(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  messageId: string,
): Promise<void> {
  await assertCanModerateChat(schoolId, lessonId, requester);
  const row = await repo.restoreChatMessage(lessonId, messageId, new Date(Date.now() - chatFiles.DELETED_TTL_MS));
  if (!row) throw new AppError(404, "not_found", "Вернуть уже нельзя");
  const file = row.fileId ? await repo.findChatFile(row.fileId) : null;
  emitRoomEvent(lessonId, {
    type: "chat_message",
    message: {
      id: row.id,
      lessonId: row.lessonId,
      userId: row.userId,
      authorId: row.userId ?? row.guestId ?? null,
      authorName: row.authorName ?? "Участник",
      body: row.body,
      file: file ? chatFiles.toChatFile(file) : null,
      createdAt: row.createdAt.toISOString(),
    },
    restored: true,
  });
}

/** Правило зачистки без сайд-эффектов — вынесено для юнит-тестов. */
export function isStaleEntry(entry: PresenceEntry, now: number): boolean {
  return presence.isStaleEntry(entry, now, RECONNECT_GRACE_MS, HEARTBEAT_TIMEOUT_MS);
}

/**
 * Кто из участников урока подключён к медиа (LiveKit). LiveKit недоступен —
 * пустое множество: зачистка работает по одному heartbeat, как раньше.
 */
async function mediaConnectedIds(lessonId: string): Promise<Set<string>> {
  try {
    const livekitRoom = await lessonsService.findLivekitRoom(lessonId);
    if (!livekitRoom) return new Set();
    const identities = await mediaService.listConnectedIdentities(livekitRoom);
    return new Set([...identities].map((identity) => mediaService.parseMediaIdentity(identity).participantId));
  } catch (err) {
    logger().warn({ err, lessonId, integration: "livekit" }, "rooms: livekit participants unavailable");
    return new Set();
  }
}

async function sweepRoom(lessonId: string): Promise<void> {
  const now = Date.now();
  const participants = await presence.listParticipants(lessonId);
  const stale = [...participants].filter(([, entry]) => isStaleEntry(entry, now));
  if (stale.length === 0) return;
  // Служебный WebSocket (TCP) на мобильной сети с потерями молчит минутами:
  // повторные передачи TCP уходят в экспоненциальные паузы, а канал на
  // отдачу забит видео. Звук и видео (LiveKit, UDP) при этом идут. Раньше
  // такого ученика выкидывало из урока каждые ~2 минуты, он перезаходил,
  // и так по кругу. Подключён к медиа — значит на уроке: продлеваем.
  const inMedia = await mediaConnectedIds(lessonId);
  let changed = false;
  for (const [userId, entry] of stale) {
    // Условие на lastSeenAt: пока sweep думал, участник мог прислать pong —
    // тогда его не трогаем (раньше запись перетиралась устаревшей копией).
    const stillStale = { connected: entry.connected, maxLastSeenAt: entry.lastSeenAt };
    if (inMedia.has(userId)) {
      await presence.patchParticipant(lessonId, userId, { lastSeenAt: now }, stillStale);
      continue;
    }
    if (entry.connected) {
      const result = await presence.patchParticipant(
        lessonId,
        userId,
        { connected: false, lastSeenAt: now },
        stillStale,
      );
      if (!result) continue;
      emitPresenceEvent(lessonId, result.after, { type: "participant_updated", participant: toSnapshot(userId, result.after) });
    } else {
      if (!(await presence.removeParticipantIf(lessonId, userId, stillStale))) continue;
      await repo.closeOpenSession(lessonId, userId);
      emitPresenceEvent(lessonId, entry, { type: "participant_left", userId });
    }
    changed = true;
  }
  if (changed) {
    await scheduleAutoEndIfEmpty(lessonId);
  }
}

/**
 * Один проход зачистки. Комнаты берём не только из `activeLessons`: тот
 * пополняется лишь через POST /join, а после перезапуска сервера участники
 * возвращаются переподключением сокета, без join — зачистка для их урока
 * не работала вовсе, и ушедшие навсегда оставались «на связи» пустыми
 * плитками (на стенде нашлась запись 17-часовой давности).
 */
export async function runPresenceSweepOnce(): Promise<void> {
  for (const lessonId of await presence.listRoomIds()) activeLessons.add(lessonId);
  await Promise.all(
    [...activeLessons].map((lessonId) =>
      sweepRoom(lessonId).catch((err) => logTaskFailure("rooms.presence_sweep", err, { lessonId })),
    ),
  );
}

export function startPresenceSweep(): void {
  if (sweepInterval) return;
  sweepInterval = setInterval(() => {
    runPresenceSweepOnce().catch((err) => logTaskFailure("rooms.presence_sweep", err));
  }, SWEEP_INTERVAL_MS);
  sweepInterval.unref?.();
}

export function stopPresenceSweep(): void {
  if (sweepInterval) {
    clearInterval(sweepInterval);
    sweepInterval = null;
  }
}

const CHAT_RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
let chatRetentionTimer: NodeJS.Timeout | null = null;

/** Удаляет сообщения чата старше `CHAT_RETENTION_DAYS`. */
export async function runChatRetentionOnce(now = new Date()): Promise<number> {
  return repo.deleteChatMessagesBefore(new Date(now.getTime() - env.CHAT_RETENTION_DAYS * 24 * 60 * 60 * 1000));
}

export function startChatRetentionSweep(): void {
  chatFiles.startSweep();
  if (chatRetentionTimer) return;
  chatRetentionTimer = setInterval(() => {
    runChatRetentionOnce().catch((err) => logTaskFailure("rooms.chat_retention", err));
  }, CHAT_RETENTION_SWEEP_INTERVAL_MS);
  chatRetentionTimer.unref?.();
}

export function stopChatRetentionSweep(): void {
  chatFiles.stopSweep();
  if (chatRetentionTimer) {
    clearInterval(chatRetentionTimer);
    chatRetentionTimer = null;
  }
}

// ── Комната ожидания (2026-10-17) ──────────────────────────────────────────
// Вход закрыт — ученик просит войти (`POST /j/:token/knock`), учитель, админ
// или соведущий видит плашку и впускает/отклоняет. Впущенный входит обычным
// `POST /j/:token/enter` с `knockId` — под той личностью, что выдана здесь.

/** Ученик просит войти. Возвращает id запроса. */
export async function createKnock(lessonId: string, name: string): Promise<string> {
  const knockId = randomUUID();
  const now = Date.now();
  await presence.createKnock(lessonId, knockId, { name, guestId: randomUUID(), since: now, seen: now, status: "pending" });
  emitRoomEvent(lessonId, { type: "knocks_changed" });
  return knockId;
}

/**
 * Статус запроса для страницы ученика (заодно отметка «ещё жду»). Вход
 * открыли, пока ждал, — впускаем сразу. Нет такого запроса — `null`.
 */
export async function getKnockStatus(lessonId: string, knockId: string): Promise<presence.KnockStatus | null> {
  const entry = await presence.touchKnock(lessonId, knockId);
  if (!entry) return null;
  if (entry.status === "pending" && !(await presence.isEntryLocked(lessonId))) {
    await presence.setKnockStatus(lessonId, knockId, "admitted");
    emitRoomEvent(lessonId, { type: "knocks_changed" });
    return "admitted";
  }
  return entry.status;
}

/** Впущенный по запросу: личность и имя для гостевой сессии; иначе `null`. */
export async function admittedKnock(lessonId: string, knockId: string): Promise<{ guestId: string; name: string } | null> {
  const entry = await presence.getKnock(lessonId, knockId);
  return entry?.status === "admitted" ? { guestId: entry.guestId, name: entry.name } : null;
}

export async function listKnocks(schoolId: string, lessonId: string, requester: AccessTokenPayload): Promise<LessonKnock[]> {
  await assertLessonTeacher(schoolId, lessonId, requester, "Запросы на вход видит только учитель урока");
  return (await presence.listPendingKnocks(lessonId)).map((k) => ({
    id: k.id,
    name: k.name,
    since: new Date(k.since).toISOString(),
  }));
}

/** Впустить или отклонить один запрос; `knockId` не указан — впустить всех ожидающих. */
export async function decideKnock(
  schoolId: string,
  lessonId: string,
  requester: AccessTokenPayload,
  knockId: string | null,
  admit: boolean,
): Promise<void> {
  await assertLessonTeacher(schoolId, lessonId, requester, "Впускать в урок может только учитель урока");
  const ids = knockId ? [knockId] : (await presence.listPendingKnocks(lessonId)).map((k) => k.id);
  let changed = false;
  for (const id of ids) {
    if (await presence.setKnockStatus(lessonId, id, admit ? "admitted" : "denied")) changed = true;
  }
  if (knockId && !changed) throw new AppError(404, "not_found", "Запрос на вход не найден");
  if (changed) emitRoomEvent(lessonId, { type: "knocks_changed" });
}

// ─── Для игр внутри урока (модуль games) ───────────────────────────────────

export interface LessonMember {
  id: string;
  name: string;
  /** Ведёт урок: персонал или гость с правами учителя. */
  teacher: boolean;
  connected: boolean;
  joinedAt: string;
}

/** Кто сейчас в уроке — без невидимок. */
export async function listLessonMembers(lessonId: string): Promise<LessonMember[]> {
  const participants = await presence.listParticipants(lessonId);
  return [...participants.entries()]
    .filter(([, entry]) => !entry.hidden)
    .map(([id, entry]) => ({
      id,
      name: entry.fullName,
      teacher: entry.kind === "staff" || entry.cohost === true,
      connected: entry.connected,
      joinedAt: entry.joinedAt,
    }));
}

/**
 * Участник урока по id или `null`. Персонал в presence попал через `join`, где
 * проверено, что это учитель этого урока или администратор.
 */
export async function getLessonMember(lessonId: string, userId: string): Promise<LessonMember | null> {
  const entry = await presence.getParticipant(lessonId, userId);
  if (!entry) return null;
  return {
    id: userId,
    name: entry.fullName,
    teacher: entry.kind === "staff" || entry.cohost === true,
    connected: entry.connected,
    joinedAt: entry.joinedAt,
  };
}

/** Сообщение одному участнику: мимо общей рассылки урока и журнала записи. */
export function sendToParticipant(lessonId: string, userId: string, message: ServerRoomMessage): void {
  statsRelay.emit(`${lessonId}:${userId}`, message);
}

/** Сообщение всему уроку (и журналу записи). */
export function publishToLesson(lessonId: string, message: ServerRoomMessage): void {
  emitRoomEvent(lessonId, message);
}

export async function setGameChatLocked(lessonId: string, locked: boolean): Promise<void> {
  await presence.setGameChatLocked(lessonId, locked);
}

/** «Платформа»: все уроки, в комнатах которых сейчас есть люди, — во всех пространствах. Невидимок нет. */
export async function listLiveRooms() {
  const rooms = await Promise.all(
    (await presence.listRoomIds()).map(async (lessonId) => ({
      lessonId,
      people: [...(await presence.listParticipants(lessonId)).entries()]
        .filter(([, e]) => e.connected && !e.hidden)
        .map(([id, e]) => ({ id, fullName: e.fullName, kind: e.kind, joinedAt: e.joinedAt })),
    })),
  );
  return rooms.filter((r) => r.people.length > 0);
}
