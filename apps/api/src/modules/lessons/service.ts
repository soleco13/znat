import { randomBytes } from "node:crypto";
import {
  defaultLessonSettings,
  LESSON_JOIN_CODE_LENGTH,
  lessonJoinCodeSchema,
  lessonSettingsSchema,
  type AdminCreateLessonRequest,
  type LessonAttendance,
  type LessonAttendanceRow,
  type LessonMaterial,
  type LessonSettings,
  type LessonSummary,
  type UpdateLessonRequest,
} from "@school/shared";
import { AppError } from "../../plugins/errors.js";
import * as billingService from "../billing/service.js";
import * as materialsService from "../materials/service.js";
import * as membershipsService from "../memberships/service.js";
import * as usersService from "../users/service.js";
import * as repo from "./repo.js";
import { logTaskFailure } from "../../plugins/logger.js";

const JOIN_CODE_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Секрет прямой ссылки урока (§1.6 план-ТЗ) — короткий код `/<код>`
 * (формат и почему он безопасен — `lessonJoinCodeSchema` в packages/shared).
 * Байты ≥ 252 отбрасываются: 252 = 7 × 36, иначе первые символы алфавита
 * выпадали бы чаще. Код без цифры перевыпускается (~2% случаев) — цифра
 * отделяет коды от маршрутов приложения. Совпадение с чужим кодом
 * (≈ n²/2⁶³) ловит UNIQUE на lessons.join_token.
 */
export function mintJoinToken(): string {
  for (;;) {
    let code = "";
    while (code.length < LESSON_JOIN_CODE_LENGTH) {
      for (const byte of randomBytes(LESSON_JOIN_CODE_LENGTH * 2)) {
        if (byte < 252 && code.length < LESSON_JOIN_CODE_LENGTH) code += JOIN_CODE_ALPHABET[byte % 36];
      }
    }
    if (lessonJoinCodeSchema.safeParse(code).success) return code;
  }
}

/** Короткие коды — в корне сайта; старые 64-hex токены (до 2026-10-11) — по-прежнему `/j/<token>`. */
export function joinPath(joinToken: string): string {
  return lessonJoinCodeSchema.safeParse(joinToken).success ? `/${joinToken}` : `/j/${joinToken}`;
}

/** `lessons.settings` — внешняя граница (jsonb): парсим схемой, не доверяем форме из БД. */
export function parseLessonSettings(raw: unknown): LessonSettings {
  const parsed = lessonSettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : defaultLessonSettings();
}

type LessonRow = NonNullable<Awaited<ReturnType<typeof repo.findLessonById>>>;

type TeacherNames = Awaited<ReturnType<typeof usersService.getUserNames>>;

const teacherNamesOf = (schoolId: string, rows: LessonRow[]): Promise<TeacherNames> =>
  usersService.getUserNames(
    schoolId,
    rows.flatMap((r) => r.teacherIds),
  );

function toSummary(row: LessonRow, names: TeacherNames): LessonSummary {
  return {
    id: row.id,
    title: row.title,
    // Имени нет — аккаунт удалён.
    teachers: row.teacherIds.flatMap((id) => {
      const fullName = names.get(id)?.fullName;
      return fullName ? [{ id, fullName }] : [];
    }),
    scheduledAt: row.startsAt ? row.startsAt.toISOString() : null,
    settings: parseLessonSettings(row.settings),
    joinToken: row.joinToken,
    joinPath: joinPath(row.joinToken),
    createdAt: row.startsAt ? row.startsAt.toISOString() : new Date(0).toISOString(),
  };
}

// ─── Чтение, нужное другим модулям (rooms, decks, activities, recordings) ─────

/** Урок школы. Ведёт ли его учитель — `lesson.teacherIds.includes(user.sub)`: учителей может быть несколько. */
export async function getLesson(schoolId: string, id: string) {
  const lesson = await repo.findLessonById(id, schoolId);
  if (!lesson) throw new AppError(404, "not_found", "Урок не найден");
  return lesson;
}

/** Урок открыт админу школы и его учителям; чужой урок учителю — 404, как несуществующий. */
export async function assertStaffLesson(
  user: { sub: string; role: string; schoolId: string },
  id: string,
): Promise<void> {
  const lesson = await getLesson(user.schoolId, id);
  if (user.role === "teacher" && !lesson.teacherIds.includes(user.sub)) {
    throw new AppError(404, "not_found", "Урок не найден");
  }
}

/**
 * Имя комнаты LiveKit для урока — назначается один раз при первом входе и
 * хранится в lessons.livekit_room (не выводится заново из id при каждом
 * запросе, чтобы Э2.7 мог сопоставлять вебхуки LiveKit с уроком напрямую).
 */
export async function ensureLivekitRoom(schoolId: string, id: string): Promise<string> {
  const lesson = await getLesson(schoolId, id);
  if (lesson.livekitRoom) return lesson.livekitRoom;
  const livekitRoom = `lesson-${id}`;
  const updated = await repo.setLivekitRoomIfEmpty(id, schoolId, livekitRoom);
  return updated?.livekitRoom ?? livekitRoom;
}

/** Имя уже назначенной комнаты LiveKit урока без привязки к школе (для зачистки presence); не назначено — `null`. */
export async function findLivekitRoom(id: string): Promise<string | null> {
  return (await repo.findLessonByIdAnySchool(id))?.livekitRoom ?? null;
}

/** Для LiveKit-вебхука (Э2.7) — сопоставляет событие с уроком по имени комнаты, без привязки к школе. */
export async function getLessonByLivekitRoom(livekitRoom: string) {
  return repo.findLessonByLivekitRoom(livekitRoom);
}

/** Заголовки уроков пачкой по id — для списков записей (recordings/service.ts). */
export async function getLessonTitles(
  schoolId: string,
  lessonIds: string[],
): Promise<Map<string, { title: string }>> {
  const rows = await repo.listLessonTitlesByIds([...new Set(lessonIds)], schoolId);
  return new Map(rows.map((r) => [r.id, { title: r.title }]));
}

// ─── Гостевой вход: разрешение токена (сам JWT/куки — Э12.4) ──────────────────

/** Публичная инфо-карточка урока по токену (`GET /j/:token`). Ничего лишнего до входа. */
export async function resolveJoinToken(joinToken: string) {
  const lesson = await repo.findLessonByJoinToken(joinToken);
  if (!lesson) throw new AppError(404, "not_found", "Ссылка недействительна");
  return lesson;
}

/**
 * Урок для проверки живой гостевой сессии (Э12.4) — по `lessonId` из
 * гостевого JWT, без школы (у гостя её нет). Вызывающий сверяет
 * `sha256(lesson.joinToken)` с `lt` из токена: не совпало → admin
 * перевыпустил ссылку, сессия недействительна.
 */
export async function getLessonForGuestSession(lessonId: string) {
  return repo.findLessonByIdAnySchool(lessonId);
}

// ─── Админские операции над уроком ───────────────────────────────────────────

export async function createLesson(
  schoolId: string,
  input: AdminCreateLessonRequest,
): Promise<LessonSummary> {
  const teacherIds = [...new Set(input.teacherIds)];
  for (const teacherId of teacherIds) await usersService.assertTeacher(schoolId, teacherId);
  const settings = lessonSettingsSchema.parse(input.settings ?? {});
  const row = await repo.insertLesson({
    schoolId,
    teacherIds,
    title: input.title,
    joinToken: mintJoinToken(),
    scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
    settings,
  });
  return toSummary(row, await teacherNamesOf(schoolId, [row]));
}

type TeachersUnassignedListener = (schoolId: string, lessonId: string, userIds: string[]) => Promise<void>;
const teachersUnassignedListeners: TeachersUnassignedListener[] = [];

/** Подписка на снятие учителей с урока (`rooms`): открытые у них урок и доска должны закрыться сразу. */
export function onTeachersUnassigned(listener: TeachersUnassignedListener): void {
  teachersUnassignedListeners.push(listener);
}

/**
 * Новый список учителей урока: основной остаётся прежним, пока он в списке, —
 * от его имени действуют внешние участники с правами учителя
 * (`plugins/authenticate.ts`), и перестановка галочек не должна это менять.
 */
export function orderTeacherIds(currentMainId: string, next: string[]): string[] {
  const unique = [...new Set(next)];
  return unique.includes(currentMainId) ? [currentMainId, ...unique.filter((id) => id !== currentMainId)] : unique;
}

export async function updateLesson(
  schoolId: string,
  id: string,
  input: UpdateLessonRequest,
): Promise<LessonSummary> {
  const current = await getLesson(schoolId, id);
  const teacherIds = input.teacherIds ? orderTeacherIds(current.teacherId, input.teacherIds) : undefined;
  for (const teacherId of teacherIds ?? []) {
    if (!current.teacherIds.includes(teacherId)) await usersService.assertTeacher(schoolId, teacherId);
  }
  const patch: Parameters<typeof repo.updateLesson>[2] = {};
  if (input.title !== undefined) patch.title = input.title;
  if (input.scheduledAt !== undefined && input.scheduledAt !== null) {
    patch.startsAt = new Date(input.scheduledAt);
  }
  if (input.settings !== undefined) {
    patch.settings = lessonSettingsSchema.parse({
      ...parseLessonSettings(current.settings),
      ...input.settings,
    }) as Record<string, unknown>;
  }
  const row = await repo.updateLesson(id, schoolId, patch, teacherIds);
  if (!row) throw new AppError(404, "not_found", "Урок не найден");
  const removed = teacherIds ? current.teacherIds.filter((t) => !teacherIds.includes(t)) : [];
  if (removed.length > 0) {
    for (const listener of teachersUnassignedListeners) {
      await listener(schoolId, id, removed).catch((err: unknown) =>
        logTaskFailure("lessons.teachers_unassigned_listener", err, { lessonId: id }),
      );
    }
  }
  return toSummary(row, await teacherNamesOf(schoolId, [row]));
}

export async function deleteLesson(schoolId: string, id: string): Promise<void> {
  const ok = await repo.deleteLesson(id, schoolId);
  if (!ok) throw new AppError(404, "not_found", "Урок не найден");
}

type JoinLinkRotatedListener = (lessonId: string) => Promise<void>;
const joinLinkRotatedListeners: JoinLinkRotatedListener[] = [];

/**
 * Подписка на перевыпуск ссылки урока. Её делает `rooms` (lessons не может
 * импортировать rooms — обратная зависимость уже есть): при перевыпуске
 * гостей нужно выкинуть из уже открытых WS, доски и LiveKit, иначе новая
 * ссылка не защищала от тех, кто уже вошёл по утёкшей.
 */
export function onJoinLinkRotated(listener: JoinLinkRotatedListener): void {
  joinLinkRotatedListeners.push(listener);
}

export async function rotateJoinLink(schoolId: string, id: string) {
  const token = mintJoinToken();
  const row = await repo.setJoinToken(id, schoolId, token);
  if (!row) throw new AppError(404, "not_found", "Урок не найден");
  for (const listener of joinLinkRotatedListeners) {
    await listener(id).catch((err: unknown) => logTaskFailure("lessons.join_link_rotation_listener", err, { lessonId: id }));
  }
  return { joinToken: token, joinPath: joinPath(token) };
}

/** admin — все уроки школы; teacher — только закреплённые за ним (§1.4 план-ТЗ). */
export async function listLessons(
  schoolId: string,
  requester: { sub: string; role: string },
): Promise<LessonSummary[]> {
  const rows = await repo.listLessons({
    schoolId,
    ownerTeacherId: requester.role === "teacher" ? requester.sub : undefined,
  });
  const names = await teacherNamesOf(schoolId, rows);
  return rows.map((r) => toSummary(r, names));
}

/** Id уроков, которые видит пользователь (учитель — свои, администратор — все). */
export async function listLessonIds(schoolId: string, requester: { sub: string; role: string }): Promise<string[]> {
  const rows = await repo.listLessons({
    schoolId,
    ownerTeacherId: requester.role === "teacher" ? requester.sub : undefined,
  });
  return rows.map((r) => r.id);
}

/** Поиск уроков школы по названию — для архива записей (recordings/service.ts). */
export const findLessonIdsByTitle = (schoolId: string, q: string) => repo.findLessonIdsByTitle(schoolId, q);

export async function getLessonSummary(schoolId: string, id: string): Promise<LessonSummary> {
  const row = await getLesson(schoolId, id);
  return toSummary(row, await teacherNamesOf(schoolId, [row]));
}

// ─── Журнал посещений ───────────────────────────────────────────────────────

export async function getAttendance(schoolId: string, id: string): Promise<LessonAttendance> {
  await getLesson(schoolId, id);
  const rows = await repo.listAttendance(id);
  const userIds = rows.flatMap((r) => (r.userId ? [r.userId] : []));
  const names = await usersService.getUserNames(schoolId, userIds);
  const attendance: LessonAttendanceRow[] = rows.map((r) => {
    const staffName = r.userId ? names.get(r.userId)?.fullName : undefined;
    return {
      participantId: r.participantId,
      kind: r.kind,
      // Персонал — имя из `users`; гость — введённое имя из журнала (ПДн).
      displayName: staffName ?? r.displayName ?? "Участник",
      userId: r.userId,
      joinedAt: r.joinedAt.toISOString(),
      leftAt: r.leftAt ? r.leftAt.toISOString() : null,
    };
  });
  return { lessonId: id, rows: attendance };
}

// ─── Материалы урока («домашка») ─────────────────────────────────────────────

export async function listLessonMaterials(schoolId: string, id: string): Promise<LessonMaterial[]> {
  await getLesson(schoolId, id);
  const rows = await repo.listLessonMaterialRows(id);
  if (rows.length === 0) return [];
  const [summaries, names] = await Promise.all([
    materialsService.getMaterialSummaries(
      schoolId,
      rows.map((r) => r.materialId),
    ),
    usersService.getUserNames(
      schoolId,
      rows.map((r) => r.assignedBy),
    ),
  ]);
  const byId = new Map(summaries.map((s) => [s.id, s]));
  return rows.flatMap((r) => {
    const material = byId.get(r.materialId);
    if (!material) return []; // материал удалён из библиотеки — строку не показываем
    return [
      {
        id: r.id,
        lessonId: r.lessonId,
        materialId: r.materialId,
        materialTitle: material.title,
        subject: material.subject,
        assignedBy: r.assignedBy,
        assignedByName: names.get(r.assignedBy)?.fullName ?? "—",
        assignedAt: r.assignedAt.toISOString(),
      },
    ];
  });
}

export async function assignLessonMaterial(
  schoolId: string,
  id: string,
  materialId: string,
  assignedBy: string,
): Promise<void> {
  await getLesson(schoolId, id);
  await materialsService.assertMaterialInSchool(schoolId, materialId);
  await repo.insertLessonMaterial({ lessonId: id, materialId, assignedBy });
}

export async function unassignLessonMaterial(
  schoolId: string,
  id: string,
  materialId: string,
): Promise<void> {
  await getLesson(schoolId, id);
  const ok = await repo.deleteLessonMaterial(id, materialId);
  if (!ok) throw new AppError(404, "not_found", "Материал уроку не назначен");
}

/** Id назначенных уроку материалов — для гостевого экрана «материалы урока» (Э12.6). */
export async function getLessonMaterialIds(lessonId: string): Promise<string[]> {
  return repo.findLessonMaterialIds(lessonId);
}

/**
 * Э15.3 (docs/roles §5): репетитор аудитории не создаёт — они выдаются ему
 * вместе с кабинетом. Пока лимиты тарифов не заданы (Э15.6), после
 * подтверждения почты выдаётся одна «Моя аудитория».
 */
export async function ensureStarterRoom(schoolId: string, teacherId: string): Promise<void> {
  await ensureRooms(schoolId, teacherId, 1);
}

/**
 * Э15.6: репетитору аудитории выдаются по тарифу — сам он их не создаёт.
 * Досоздаёт до `count` (после оплаты); лишние не удаляет.
 */
export async function ensureRooms(schoolId: string, teacherId: string, count: number): Promise<void> {
  let n = await repo.countLessons(schoolId);
  while (n < count) {
    await createLesson(schoolId, { title: n === 0 ? "Моя аудитория" : `Аудитория ${n + 1}`, teacherIds: [teacherId] });
    n += 1;
  }
}

/** Э15.6: аудиторий в пространстве. */
export const countLessons = (schoolId: string) => repo.countLessons(schoolId);

/** Э15.6: можно ли создать ещё одну аудиторию. */
export async function assertRoomSlot(schoolId: string): Promise<void> {
  const { plan, limits } = await billingService.planLimits(schoolId);
  if (limits.rooms === null || (await repo.countLessons(schoolId)) < limits.rooms) return;
  throw new AppError(403, "plan_limit", `По тарифу аудиторий не больше ${limits.rooms}.${billingService.upgradeHint(plan)}`);
}

/** Э15.6: аудитория сверх лимита (по порядку создания) для уроков не открывается; данные в ней сохраняются. */
export async function assertRoomWithinPlan(schoolId: string, lessonId: string): Promise<void> {
  const { plan, limits } = await billingService.planLimits(schoolId);
  if (limits.rooms === null || (await repo.lessonRank(schoolId, lessonId)) <= limits.rooms) return;
  throw new AppError(
    403,
    "room_over_limit",
    `Эта аудитория недоступна по тарифу: ${limits.rooms === 1 ? "открыта только первая аудитория" : `открыты первые ${limits.rooms}`}.${billingService.upgradeHint(plan)}`,
  );
}

// Э15.6: репетитору аудитории выдаются по оплаченному тарифу.
billingService.onPaid(async ({ schoolId, kind, limits }) => {
  if (kind !== "individual") return;
  const [tutorId, ...rest] = await membershipsService.activeUserIdsWithRole(schoolId, "teacher");
  if (tutorId && rest.length === 0 && limits.rooms !== null) await ensureRooms(schoolId, tutorId, limits.rooms);
});

/** «Платформа»: названия и учителя уроков из разных пространств. */
export async function describeLessonsAnySchool(ids: string[]) {
  const rows = await repo.findLessonsByIdsAnySchool(ids);
  return Promise.all(
    rows.map(async (row) => {
      const names = await teacherNamesOf(row.schoolId, [row]);
      return { id: row.id, schoolId: row.schoolId, title: row.title, teachers: toSummary(row, names).teachers.map((t) => t.fullName) };
    }),
  );
}
