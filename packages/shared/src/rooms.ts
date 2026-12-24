import { z } from "zod";
import { roleSchema, participantKindSchema } from "./roles.js";
import { mediaConnectionSchema } from "./media.js";
import { chatFileSchema } from "./chat-files.js";
import { deckProgressEventSchema } from "./decks.js";
import { guessViewSchema } from "./games.js";
import { clientMediaSettingsSchema } from "./school-settings.js";

export const participantPermissionsSchema = z.object({
  canDraw: z.boolean(),
  canSpeak: z.boolean(),
  canShareScreen: z.boolean(),
  /** Э6.1, §5.2 ТЗ: камера ученика публикуется только по этому праву от учителя, максимум 360p (см. media/service.ts#buildPublishGrant). */
  canPublishVideo: z.boolean(),
});
export type ParticipantPermissions = z.infer<typeof participantPermissionsSchema>;

export const updateParticipantPermissionsRequestSchema = participantPermissionsSchema.partial();
export type UpdateParticipantPermissionsRequest = z.infer<
  typeof updateParticipantPermissionsRequestSchema
>;

export const participantSnapshotSchema = z.object({
  /**
   * Идентичность участника на уроке (Э12.4): для персонала — `users.id`,
   * для гостя-ученика — стабильный `guestId` из гостевой сессии. Совпадает
   * с LiveKit-identity участника. Имя поля историческое (`userId`), но это
   * уже не всегда id из `users`.
   */
  userId: z.string().uuid(),
  fullName: z.string(),
  /** Э12.4: `staff` — персонал с аккаунтом, `guest` — ученик по ссылке. Права на уроке привязаны к этому, а не к `role`. */
  kind: participantKindSchema,
  /** Роль из аккаунта персонала; `null` у гостя (у ученика аккаунта нет). */
  role: roleSchema.nullable(),
  connected: z.boolean(),
  handRaised: z.boolean(),
  /** Когда поднята рука (ISO) — порядок очереди рук у учителя. Нет у записей до 2026-10-07. */
  handRaisedAt: z.string().nullable().optional(),
  /** Э6.3, §5.3 ТЗ: закреплено учителем в видимой сетке видео — ephemeral-состояние, не право (см. participantPermissionsSchema). */
  pinned: z.boolean(),
  permissions: participantPermissionsSchema,
  /** Гость с правами учителя (выдаёт только администратор). Нет у старых серверов. */
  cohost: z.boolean().optional(),
  /**
   * Админ вошёл невидимкой (2026-10-17): другим участникам о нём не
   * сообщается вовсе — поле видит только он сам в своём `self`.
   */
  hidden: z.boolean().optional(),
  joinedAt: z.string(),
});
export type ParticipantSnapshot = z.infer<typeof participantSnapshotSchema>;

/**
 * Э6.4, §5.3 ТЗ: режим урока — управляет медиапрофилем видео, не правами
 * участников. `lecture` — по умолчанию (продуктовый рычаг §5.2 ТЗ: экономит
 * 3–4× трафика, переключение в `discussion` — осознанное действие учителя).
 */
export const lessonModeSchema = z.enum(["lecture", "discussion", "assignment", "spotlight"]);
export type LessonMode = z.infer<typeof lessonModeSchema>;

export const setLessonModeRequestSchema = z.object({ mode: lessonModeSchema });
export type SetLessonModeRequest = z.infer<typeof setLessonModeRequestSchema>;

/**
 * Что показано на стейдже всем участникам урока (Э12 полировка: раньше
 * `stageView` «доска/участники» был локальным стейтом каждого клиента —
 * учитель открывал доску только у себя, остальные должны были нажимать
 * сами). `activity` (выданное задание) сюда не входит — он уже синхронный
 * отдельным сигналом `activity_started`.
 */
export const lessonStageSchema = z.enum(["people", "board"]);
export type LessonStage = z.infer<typeof lessonStageSchema>;

export const setLessonStageRequestSchema = z.object({ stage: lessonStageSchema });
export type SetLessonStageRequest = z.infer<typeof setLessonStageRequestSchema>;

export const joinLessonResponseSchema = z.object({
  lessonMode: lessonModeSchema,
  stage: lessonStageSchema,
  participants: z.array(participantSnapshotSchema),
  self: participantSnapshotSchema,
  media: mediaConnectionSchema,
  /** Параметры школы (§10.10 ТЗ, запрос 2026-09-14) — мягкие дефолты качества + флаги демонстрации/PiP. */
  clientMediaSettings: clientMediaSettingsSchema,
  /** Учитель закрыл вход: новые ученики по ссылке не попадут, вернуться может только тот, кто уже был. */
  entryLocked: z.boolean(),
  /** Учитель закрыл чат: ученики читают, но не пишут. Нет у старых серверов. */
  chatLocked: z.boolean().optional(),
  /** Учитель запретил ученикам отправлять файлы в чат. */
  chatFilesLocked: z.boolean().optional(),
});
export type JoinLessonResponse = z.infer<typeof joinLessonResponseSchema>;

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  lessonId: z.string().uuid(),
  /** Э12.4: `null` у сообщения гостя-ученика (аккаунта нет) — имя в `authorName`. */
  userId: z.string().uuid().nullable(),
  /** Идентичность автора на уроке (как `ParticipantSnapshot.userId`): у гостя — `guestId`. Нет у старых клиентов/сообщений. */
  authorId: z.string().uuid().nullable().optional(),
  authorName: z.string(),
  /** Пустая строка — файл без подписи. */
  body: z.string(),
  file: chatFileSchema.nullable().optional(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const sendChatMessageRequestSchema = z.object({
  /** Пустой — только вместе с файлом. */
  body: z.string().max(2000),
  /** Файл, уже загруженный через `POST /lessons/:id/chat-files`. */
  fileId: z.string().uuid().optional(),
  /**
   * Ключ идемпотентности, один на черновик: повтор того же сообщения (браузер
   * переотправил POST по новому соединению, человек нажал «Отправить» ещё раз
   * после потерянного ответа) возвращает уже созданное, а не второе.
   */
  clientMessageId: z.string().uuid().optional(),
}).refine((v) => v.fileId !== undefined || v.body.length > 0, { message: "Пустое сообщение", path: ["body"] });
export type SendChatMessageRequest = z.infer<typeof sendChatMessageRequestSchema>;

export const listChatQuerySchema = z.object({
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListChatQuery = z.infer<typeof listChatQuerySchema>;

export const handRaiseRequestSchema = z.object({ raised: z.boolean() });
export type HandRaiseRequest = z.infer<typeof handRaiseRequestSchema>;

/** Учитель опускает руку одному ученику (`userId`) или всем сразу (без `userId`). */
export const lowerHandsRequestSchema = z.object({ userId: z.string().uuid().optional() });
export type LowerHandsRequest = z.infer<typeof lowerHandsRequestSchema>;

/** Э6.3, §5.3 ТЗ: учитель закрепляет ученика в видимой сетке видео. */
export const pinParticipantRequestSchema = z.object({ pinned: z.boolean() });
export type PinParticipantRequest = z.infer<typeof pinParticipantRequestSchema>;

/** Э3.8: глобальный тумблер «ученики могут рисовать» — массово меняет canDraw у всех учеников урока разом. */
export const setDrawForAllRequestSchema = z.object({ canDraw: z.boolean() });

export const setChatLockedRequestSchema = z.object({ locked: z.boolean() });
export type SetChatLockedRequest = z.infer<typeof setChatLockedRequestSchema>;

/** Администратор выдаёт/забирает права учителя у внешнего участника. */
export const setCohostRequestSchema = z.object({ cohost: z.boolean() });
export type SetCohostRequest = z.infer<typeof setCohostRequestSchema>;

export const setEntryLockedRequestSchema = z.object({ locked: z.boolean() });
export type SetEntryLockedRequest = z.infer<typeof setEntryLockedRequestSchema>;
export type SetDrawForAllRequest = z.infer<typeof setDrawForAllRequestSchema>;

// WS /ws?lessonId=&token= — канал только для пуша от сервера клиенту.
// Действия (поднять руку, чат, права) идут через обычные HTTP-эндпоинты.
/**
 * Связь участника для окна по клику на имя (2026-10-24): считает браузер
 * самого участника, наш `/ws` только пересылает адресату — без хранения.
 */
export const connectionStatsSchema = z.object({
  score: z.number().int().min(0).max(100),
  sendKbps: z.number().min(0).max(1_000_000).nullable(),
  recvKbps: z.number().min(0).max(1_000_000).nullable(),
  upLossPct: z.number().min(0).max(100).nullable(),
  downLossPct: z.number().min(0).max(100).nullable(),
  rttMs: z.number().min(0).max(100_000).nullable(),
  jitterMs: z.number().min(0).max(100_000).nullable(),
  sendHeight: z.number().int().min(0).max(10_000).nullable(),
  audioCodec: z.string().max(16).nullable(),
  videoCodec: z.string().max(16).nullable(),
});
export type ConnectionStats = z.infer<typeof connectionStatsSchema>;

/**
 * Номер входа (`<id>~2` → 2): у второго устройства с того же аккаунта своя
 * связь. Нет поля — первый вход (старая версия страницы).
 */
const statsSlots = {
  toSlot: z.number().int().min(1).max(5).optional(),
  fromSlot: z.number().int().min(1).max(5).optional(),
};

/**
 * Что у участника не работает (2026-12-24) — только код причины. Участник сам
 * шлёт его учителям урока, чтобы в списке было видно, у кого беда со звуком.
 */
export const deviceIssueSchema = z.enum([
  "mic_denied",
  "mic_missing",
  "mic_busy",
  "mic_silent",
  "mic_lost",
  "cam_denied",
  "cam_missing",
  "cam_busy",
  "cam_black",
  "cam_lost",
  "sound_blocked",
]);
export type DeviceIssue = z.infer<typeof deviceIssueSchema>;

/** Сообщения браузера в `/ws` урока. Всё остальное по-прежнему идёт через HTTP. */
export const clientRoomMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stats_request"), to: z.string().uuid(), ...statsSlots }),
  z.object({ type: z.literal("stats_report"), to: z.string().uuid(), stats: connectionStatsSchema, ...statsSlots }),
  /** Участник — учителю: что у него не работает; `null` — всё в порядке. */
  z.object({ type: z.literal("device_state"), to: z.string().uuid(), issue: deviceIssueSchema.nullable() }),
  /** Учитель — участнику: снова открыть подсказку про его неполадку. */
  z.object({ type: z.literal("device_help"), to: z.string().uuid() }),
]);
export type ClientRoomMessage = z.infer<typeof clientRoomMessageSchema>;

export const serverRoomMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("presence"), participants: z.array(participantSnapshotSchema) }),
  z.object({ type: z.literal("participant_joined"), participant: participantSnapshotSchema }),
  /**
   * Изменилось состояние одного участника (на связи / переподключился).
   * Раньше на каждое такое событие всем уходил полный список — N² трафика
   * на старте урока; полный `presence` теперь только при подключении сокета
   * и массовых изменениях (разрешить рисовать всем).
   */
  z.object({ type: z.literal("participant_updated"), participant: participantSnapshotSchema }),
  z.object({ type: z.literal("participant_left"), userId: z.string().uuid() }),
  /** Учитель удалил ученика из урока — остальные убирают плитку, сам ученик видит экран «вас удалили». */
  // reason: "link_rotated" — учитель перевыпустил ссылку урока, все гости выходят;
  // "unassigned" — администратор убрал учителя из этой аудитории.
  z.object({
    type: z.literal("participant_removed"),
    userId: z.string().uuid(),
    reason: z.enum(["removed", "link_rotated", "unassigned"]).optional(),
  }),
  z.object({ type: z.literal("entry_locked"), locked: z.boolean() }),
  /**
   * Комната ожидания (2026-10-17): изменился список учеников, которые просят
   * войти при закрытом входе. Только сигнал — сам список учитель берёт
   * `GET /lessons/:id/knocks` (имена ожидающих ученикам не рассылаем).
   */
  z.object({ type: z.literal("knocks_changed") }),
  z.object({ type: z.literal("chat_locked"), locked: z.boolean() }),
  z.object({ type: z.literal("chat_files_locked"), locked: z.boolean() }),
  /** Учитель удалил сообщение — убрать у всех; вернул — придёт `chat_message` с `restored`. */
  z.object({ type: z.literal("chat_deleted"), messageId: z.string().uuid() }),
  z.object({
    type: z.literal("permissions_updated"),
    userId: z.string().uuid(),
    permissions: participantPermissionsSchema,
  }),
  z.object({
    type: z.literal("hand_raised"),
    userId: z.string().uuid(),
    raised: z.boolean(),
    /** Момент подъёма (ISO) — для порядка очереди; у опущенной руки нет. */
    raisedAt: z.string().nullable().optional(),
  }),
  /** Учитель заглушил микрофоны (одного или всех учеников) — заглушённый узнаёт, что это сделал учитель. */
  z.object({ type: z.literal("microphones_muted"), userIds: z.array(z.string().uuid()) }),
  z.object({ type: z.literal("participant_pinned"), userId: z.string().uuid(), pinned: z.boolean() }),
  /** `restored` — учитель вернул удалённое: на своё место в ленте, без звука и уведомления. */
  z.object({ type: z.literal("chat_message"), message: chatMessageSchema, restored: z.boolean().optional() }),
  z.object({ type: z.literal("lesson_mode"), mode: lessonModeSchema }),
  // Э12 полировка: учитель переключил доску/плитки — стейдж меняется у всех.
  // `snapshot` — только при (пере)подключении канала: что сейчас открыто у
  // класса целиком. Без него это живое действие учителя, и экран меняется у всех.
  z.object({
    type: z.literal("stage_changed"),
    stage: lessonStageSchema,
    snapshot: z
      .object({
        /** Материал, в который учитель перевёл класс; `null` — класс на доске или камерах. */
        activityId: z.string().uuid().nullable(),
        /** Материал открыли уже во время демонстрации — он поверх неё. */
        overShare: z.boolean(),
      })
      .optional(),
  }),
  // Э4.4: прогресс конвертации презентации — по одному сообщению на каждую
  // смену статуса/шаг рендера. Канал `/ws` уже per-lesson, deckId хватает.
  z.object({ type: z.literal("deck_status"), deck: deckProgressEventSchema }),
  // Презентацию удалили — убрать из списка у всех (урок 2026-12-11: живой
  // статус держал удалённую в списке, повторное «удалить» давало ошибку).
  z.object({ type: z.literal("deck_deleted"), deckId: z.string().uuid() }),
  // Э8.6: учитель запустил задание для класса. Это только СИГНАЛ «открой
  // задание» — сам материал и ответы идут индивидуально по HTTP
  // (`GET /activities/:id/my`), НЕ через этот канал и НЕ через Y.Doc урока.
  z.object({ type: z.literal("activity_started"), activityId: z.string().uuid() }),
  // Текущее задание урока — при (пере)подключении канала. Нужно странице
  // записи и вкладкам, открытым до обновления: живой урок берёт то же самое
  // из `stage_changed.snapshot`.
  z.object({ type: z.literal("activity_current"), activityId: z.string().uuid() }),
  // Э8.10: учитель начал разбор задания. Тоже только СИГНАЛ — полный
  // материал (с правильными ответами) идёт отдельным HTTP-запросом
  // (`GET /activities/:id/review`), не через этот канал.
  z.object({ type: z.literal("activity_reviewed"), activityId: z.string().uuid() }),
  // Учитель вручную проверил ответ по заданию — только СИГНАЛ: ученик
  // перечитывает свою копию (`GET /activities/:id/my`, там баллы и комментарий).
  z.object({ type: z.literal("activity_graded"), activityId: z.string().uuid() }),
  // Э10.3, §7.9/§10.10 ТЗ (152-ФЗ): идёт ли запись урока прямо сейчас.
  // Сигнал для баннера согласия — его видят ВСЕ участники, включая
  // учеников (которым сам список записей недоступен). Шлётся при
  // старте/остановке записи и при подключении сокета к идущему уроку.
  z.object({ type: z.literal("recording_status"), active: z.boolean() }),
  // Пользовательский баг (2026-09-14): учитель/админ перехватил лок демонстрации
  // (POST /lessons/:id/screen-share/claim) у уже делившегося участника — тот
  // должен сам остановить СВОЙ трек локально (`userId` === его же id).
  z.object({ type: z.literal("screen_share_preempted"), userId: z.string().uuid() }),
  // Учитель изменил пометки ученику `userId` (presence-id) по заданию — тот
  // перечитывает их сразу, вместо опроса каждые 3 с всем классом.
  z.object({ type: z.literal("annotations_updated"), userId: z.string().uuid(), activityId: z.string().uuid() }),
  // Игра «Угадай!»: личная картина — только адресату, мимо журнала записи.
  z.object({ type: z.literal("game_state"), game: guessViewSchema.nullable() }),
  // То же глазами зрителя (слова только после открытия) — для записи урока.
  // Участники это сообщение пропускают.
  z.object({ type: z.literal("game_public"), game: guessViewSchema.nullable() }),
  z.object({ type: z.literal("error"), message: z.string() }),
  /**
   * Пульс канала урока (раз в 20 с). Ping-кадры протокола JavaScript не видит,
   * а на мобильной сети TCP-сокет может «зависнуть» открытым — клиент без
   * пульса не отличал тишину от мёртвого соединения (E2E 2026-10-04).
   */
  z.object({ type: z.literal("heartbeat") }),
  /** Кто-то открыл окно связи с нашим именем — ответить `stats_report` (только адресату). */
  z.object({ type: z.literal("stats_request"), from: z.string().uuid(), ...statsSlots }),
  z.object({ type: z.literal("stats_report"), from: z.string().uuid(), stats: connectionStatsSchema, ...statsSlots }),
  z.object({ type: z.literal("device_state"), from: z.string().uuid(), issue: deviceIssueSchema.nullable() }),
  z.object({ type: z.literal("device_help"), from: z.string().uuid() }),
]);
export type ServerRoomMessage = z.infer<typeof serverRoomMessageSchema>;

/**
 * Пользовательский баг (2026-09-14): «2 демонстрации разом ломают сетку» —
 * клиент СНАЧАЛА просит разрешение (атомарный Redis-лок,
 * `presence.ts#claimScreenShare`), и только при `granted: true` реально
 * публикует трек (`setScreenShareEnabled`). Раньше сервер гасил лишнюю
 * демонстрацию уже ПОСЛЕ публикации (вебхуком) — окно гонки между двумя
 * почти одновременными нажатиями давало на миг 2 живых трека.
 */
export const claimScreenShareResponseSchema = z.object({
  granted: z.boolean(),
  /** Кто уже делится, если отказано (`granted: false`) — для сообщения пользователю. */
  holderName: z.string().nullable(),
});
export type ClaimScreenShareResponse = z.infer<typeof claimScreenShareResponseSchema>;

/**
 * Комната ожидания (2026-10-17): вход закрыт — ученик «стучится», учитель
 * видит плашку и впускает. Запрос живёт, пока страница ученика открыта
 * (она раз в несколько секунд опрашивает статус).
 */
export const lessonKnockSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** Когда постучался (ISO) — для порядка. */
  since: z.string(),
});
export type LessonKnock = z.infer<typeof lessonKnockSchema>;

export const lessonKnocksResponseSchema = z.object({ knocks: z.array(lessonKnockSchema) });
export type LessonKnocksResponse = z.infer<typeof lessonKnocksResponseSchema>;

/** Тело `POST /lessons/:id/join` (необязательное). `invisible` — только администратору. */
/**
 * Несколько входов с одного аккаунта персонала (запрос 2026-10-17): до
 * MAX_STAFF_SESSIONS вкладок/устройств одновременно. Первая — в LiveKit под
 * id участника, остальные — `<id>~2` … `<id>~5` и с именем «Имя (2)». В
 * списке участников и посещаемости человек один.
 */
export const MAX_STAFF_SESSIONS = 5;
export const MEDIA_SESSION_SEPARATOR = "~";

export const joinLessonRequestSchema = z
  .object({
    invisible: z.boolean().optional(),
    /** Случайный id вкладки — повторный вход с неё (F5, переподключение) занимает тот же слот. */
    tabId: z.string().uuid().optional(),
  })
  .partial()
  .default({});
export type JoinLessonRequest = z.infer<typeof joinLessonRequestSchema>;

export const leaveLessonRequestSchema = z
  .object({ tabId: z.string().uuid().optional() })
  .partial()
  .default({});
export type LeaveLessonRequest = z.infer<typeof leaveLessonRequestSchema>;
