import { LESSON_JOIN_CODE_PATTERN } from "./lesson-code.js";
import { z } from "zod";
import { participantKindSchema } from "./roles.js";
import { lessonModeSchema } from "./rooms.js";

export const listLessonsQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  teacherId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type ListLessonsQuery = z.infer<typeof listLessonsQuerySchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Э12 — постоянный урок без расписания и статуса (§0, §1.1 план-ТЗ).
// ─────────────────────────────────────────────────────────────────────────────

/** Значения по умолчанию — отдельно от схемы: странице, которой нужны только они, незачем качать zod. */
const LESSON_SETTINGS_DEFAULTS = {
  defaultMode: "lecture",
  autoRecord: false,
  studentsCanDraw: false,
  studentsCanSpeak: true,
  studentsCanPublishVideo: true,
  studentsCanShareScreen: false,
} as const;

/**
 * Настройки урока (`lessons.settings`, типизированный jsonb — §1.4/Э12.2
 * план-ТЗ). Всё опционально в запросах на правку; при чтении сервер
 * отдаёт объект целиком с дефолтами. Права гостя на уроке (рисовать,
 * камера, экран) выводятся отсюда + из живых грантов учителя.
 */
export const lessonSettingsSchema = z.object({
  /** Медиапрофиль видео по умолчанию при входе в урок (см. `lessonModeSchema`, §5.2 ТЗ). */
  defaultMode: lessonModeSchema.default(LESSON_SETTINGS_DEFAULTS.defaultMode),
  /** Начинать запись автоматически при первом входе персонала. Баннер согласия 152-ФЗ всё равно показывается (Э10.3). */
  autoRecord: z.boolean().default(LESSON_SETTINGS_DEFAULTS.autoRecord),
  /** Ученикам разрешено рисовать на доске без индивидуального гранта учителя. */
  studentsCanDraw: z.boolean().default(LESSON_SETTINGS_DEFAULTS.studentsCanDraw),
  /**
   * Ученики могут включать микрофон без индивидуального гранта учителя.
   * По умолчанию ВКЛ (решение владельца 2026-10-11): ученик входит с уже
   * включённым микрофоном — начальное состояние задаёт экран проверки
   * устройств (там микрофон включён), право говорить даёт этот флаг.
   * Лимит §5.2 ТЗ «не более 4 говорящих учеников» тем же решением снят
   * целиком (и на «Дать слово»): с ним учитель не мог бы вернуть слово
   * ученику, которого сам выключил. Учитель может выключить флаг для урока.
   */
  studentsCanSpeak: z.boolean().default(LESSON_SETTINGS_DEFAULTS.studentsCanSpeak),
  /** Ученики могут публиковать камеру (максимум 360p, §5.2 ТЗ) без индивидуального гранта. */
  studentsCanPublishVideo: z.boolean().default(LESSON_SETTINGS_DEFAULTS.studentsCanPublishVideo),
  /**
   * Ученики могут демонстрировать экран без индивидуального гранта. По
   * умолчанию ВЫКЛ (аудит гостевого доступа 2026-10-05): демонстрация — самый
   * тяжёлый поток, и его получает весь класс; ученику учитель разрешает её
   * в уроке («Разрешить демонстрацию» в меню участника).
   */
  studentsCanShareScreen: z.boolean().default(LESSON_SETTINGS_DEFAULTS.studentsCanShareScreen),
});
export type LessonSettings = z.infer<typeof lessonSettingsSchema>;

/** Дефолтные настройки урока — единая точка, чтобы бэк и фронт не расходились. */
export const defaultLessonSettings = (): LessonSettings => ({ ...LESSON_SETTINGS_DEFAULTS });

/** Учителя урока (2026-12-23): права у всех равны, основной — первый. */
const lessonTeacherIdsSchema = z.array(z.string().uuid()).min(1).max(100);

/** Тело `POST /lessons` — только admin (§1.2/§1.4 план-ТЗ). Хотя бы один учитель обязателен, настройки опциональны (мержатся с дефолтами). */
export const adminCreateLessonRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  teacherIds: lessonTeacherIdsSchema,
  /** Плановое время — только метка для сортировки в списке, ничего не гейтит (§1.1 план-ТЗ). */
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
  settings: lessonSettingsSchema.partial().optional(),
});
export type AdminCreateLessonRequest = z.infer<typeof adminCreateLessonRequestSchema>;

/** Тело `PATCH /lessons/:id` — имя, учителя (список целиком), плановое время, настройки; только admin. Пустой запрос допустим (no-op). */
export const updateLessonRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    teacherIds: lessonTeacherIdsSchema.optional(),
    scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
    settings: lessonSettingsSchema.partial().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Пустой запрос на обновление" });
export type UpdateLessonRequest = z.infer<typeof updateLessonRequestSchema>;

/**
 * Код короткой ссылки урока: `https://<домен>/<код>`, например `/skkshki42pwy`
 * (2026-10-11, вместо 64 hex-символов в `/j/<token>`). 12 символов [a-z0-9]
 * ≈ 62 бита — перебор при rate-limit входа гостя невозможен. Обязательно хотя
 * бы одна цифра: в путях приложения (/login, /lessons, …) цифр нет, поэтому
 * код в корне сайта никогда не совпадёт с маршрутом, в том числе с будущим.
 * Старые длинные токены продолжают работать по `/j/<token>`.
 */
export const LESSON_JOIN_CODE_LENGTH = 12;
export const lessonJoinCodeSchema = z.string().regex(LESSON_JOIN_CODE_PATTERN);

/**
 * Урок в списке/карточке для персонала (`GET /lessons`, `GET /lessons/:id`).
 * `joinToken`/`joinPath` отдаются только staff — по ним админ копирует
 * ссылку ученикам. Гость этой формы не видит никогда.
 */
export const lessonSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  /** Все учителя урока, основной — первый. */
  teachers: z.array(z.object({ id: z.string().uuid(), fullName: z.string() })),
  scheduledAt: z.string().nullable(),
  settings: lessonSettingsSchema,
  joinToken: z.string(),
  /** Относительный путь входа: `/<код>` (короткая ссылка) или `/j/<token>` у старых уроков — фронт достраивает до абсолютного URL сам. */
  joinPath: z.string(),
  createdAt: z.string(),
});
export type LessonSummary = z.infer<typeof lessonSummarySchema>;

/**
 * `GET /lessons/live` — где сейчас есть люди: `lessonId` → сколько человек на
 * связи. Урок — постоянная комната без расписания, поэтому «идёт» значит
 * ровно одно: в комнате кто-то есть. Пустых комнат в ответе нет.
 */
export const liveLessonsResponseSchema = z.object({
  counts: z.record(z.string().uuid(), z.number().int().positive()),
});
export type LiveLessonsResponse = z.infer<typeof liveLessonsResponseSchema>;

/** Ответ `POST /lessons/:id/link/rotate` — новый токен, старый мгновенно недействителен (§1.6 план-ТЗ). */
export const rotateLessonLinkResponseSchema = z.object({
  joinToken: z.string(),
  joinPath: z.string(),
});
export type RotateLessonLinkResponse = z.infer<typeof rotateLessonLinkResponseSchema>;

// ─── Журнал посещений (`GET /lessons/:id/attendance`, было `/summary`) ────────

/**
 * Одна строка журнала = один вход участника на урок. Для персонала
 * `userId` заполнен, для гостя `null` (личность = введённое имя + `guestId`).
 * Живёт в пределах урока, между уроками не переносится (§0 план-ТЗ).
 */
export const lessonAttendanceRowSchema = z.object({
  participantId: z.string().uuid(),
  kind: participantKindSchema,
  displayName: z.string(),
  userId: z.string().uuid().nullable(),
  joinedAt: z.string(),
  leftAt: z.string().nullable(),
});
export type LessonAttendanceRow = z.infer<typeof lessonAttendanceRowSchema>;

export const lessonAttendanceSchema = z.object({
  lessonId: z.string().uuid(),
  rows: z.array(lessonAttendanceRowSchema),
});
export type LessonAttendance = z.infer<typeof lessonAttendanceSchema>;

// ─── Домашка = список материалов урока (§1.3 план-ТЗ) ─────────────────────────

/** Тело `POST /lessons/:id/materials` — назначить уроку материал из библиотеки; только staff. */
export const assignLessonMaterialRequestSchema = z.object({
  materialId: z.string().uuid(),
});
export type AssignLessonMaterialRequest = z.infer<typeof assignLessonMaterialRequestSchema>;

/**
 * Материал, назначенный уроку («домашнее задание» в новой модели — просто
 * список, без сдачи ответов и проверки, §1.3 план-ТЗ). Ученик по ссылке
 * видит эти материалы и проходит их сам.
 */
export const lessonMaterialSchema = z.object({
  id: z.string().uuid(),
  lessonId: z.string().uuid(),
  materialId: z.string().uuid(),
  materialTitle: z.string(),
  subject: z.string(),
  assignedBy: z.string().uuid(),
  assignedByName: z.string(),
  assignedAt: z.string(),
});
export type LessonMaterial = z.infer<typeof lessonMaterialSchema>;
