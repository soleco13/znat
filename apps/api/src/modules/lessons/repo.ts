import { and, desc, eq, getTableColumns, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db/client.js";
import { escapeLike } from "../../db/like.js";
import { lessonMaterials, lessonParticipants, lessons, lessonTeachers } from "../../db/schema.js";

// ─── Урок (Э12: постоянный, без группы/расписания/статуса) ────────────────────

/**
 * Урок вместе со всеми его учителями: `teacherIds` — основной первым, дальше
 * остальные. По этому полю проверяются права, поэтому его несёт каждая выборка урока.
 */
const lessonWithTeachers = {
  ...getTableColumns(lessons),
  teacherIds: sql<string[]>`array_prepend("lessons"."teacher_id", array(
    select lt.user_id from lesson_teachers lt
    where lt.lesson_id = "lessons"."id" and lt.user_id <> "lessons"."teacher_id"
    order by lt.created_at, lt.user_id
  ))::text[]`,
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Записать остальных учителей урока целиком (основной — в `lessons.teacher_id`). */
async function replaceCoTeachers(tx: Tx, lessonId: string, userIds: string[]): Promise<void> {
  await tx.delete(lessonTeachers).where(eq(lessonTeachers.lessonId, lessonId));
  if (userIds.length > 0) {
    await tx.insert(lessonTeachers).values(userIds.map((userId) => ({ lessonId, userId })));
  }
}

export async function insertLesson(input: {
  schoolId: string;
  /** Все учителя урока, основной — первый. */
  teacherIds: string[];
  title: string;
  joinToken: string;
  scheduledAt: Date | null;
  settings: unknown;
}) {
  const [mainTeacherId, ...others] = input.teacherIds;
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(lessons)
      .values({
        schoolId: input.schoolId,
        teacherId: mainTeacherId!,
        title: input.title,
        joinToken: input.joinToken,
        // `starts_at` NOT NULL с дефолтом — используем как «плановое время».
        ...(input.scheduledAt ? { startsAt: input.scheduledAt } : {}),
        settings: input.settings as Record<string, unknown>,
      })
      .returning({ id: lessons.id });
    await replaceCoTeachers(tx, row!.id, others);
    return row!.id;
  });
  return (await findLessonById(id, input.schoolId))!;
}

export async function findLessonById(id: string, schoolId: string) {
  const rows = await db
    .select(lessonWithTeachers)
    .from(lessons)
    .where(and(eq(lessons.id, id), eq(lessons.schoolId, schoolId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Урок по токену прямой ссылки (Э12, гостевой вход `/j/:token`). Без привязки к школе — токен сам по себе секрет. */
export async function findLessonByJoinToken(joinToken: string) {
  const rows = await db.select(lessonWithTeachers).from(lessons).where(eq(lessons.joinToken, joinToken)).limit(1);
  return rows[0] ?? null;
}

/**
 * Урок по id без фильтра по школе — для проверки гостевой сессии (Э12.4):
 * гостевой JWT несёт `lessonId`, школа выводится из самого урока, а не из
 * сессии (у гостя её нет). Подлинность гарантируется подписью JWT и сверкой
 * хеша текущей ссылки урока (`lt` в payload).
 */
export async function findLessonByIdAnySchool(id: string) {
  const rows = await db.select(lessonWithTeachers).from(lessons).where(eq(lessons.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Без фильтра по schoolId: LiveKit-вебхук (Э2.7) знает только имя комнаты,
 * не школу — событие приходит от единого self-hosted LiveKit на все школы,
 * а подлинность подтверждается подписью в самом вебхуке, не сессией пользователя.
 */
export async function findLessonByLivekitRoom(livekitRoom: string) {
  const rows = await db.select(lessonWithTeachers).from(lessons).where(eq(lessons.livekitRoom, livekitRoom)).limit(1);
  return rows[0] ?? null;
}

export async function updateLesson(
  id: string,
  schoolId: string,
  patch: {
    title?: string;
    startsAt?: Date;
    settings?: Record<string, unknown>;
  },
  /** Все учителя урока (основной — первый); нет — список не меняется. */
  teacherIds?: string[],
) {
  await db.transaction(async (tx) => {
    const set = { ...patch, ...(teacherIds ? { teacherId: teacherIds[0]! } : {}) };
    if (Object.keys(set).length === 0) return;
    const [row] = await tx
      .update(lessons)
      .set(set)
      .where(and(eq(lessons.id, id), eq(lessons.schoolId, schoolId)))
      .returning({ id: lessons.id });
    if (row && teacherIds) await replaceCoTeachers(tx, id, teacherIds.slice(1));
  });
  return findLessonById(id, schoolId);
}

export async function setJoinToken(id: string, schoolId: string, joinToken: string) {
  const [row] = await db
    .update(lessons)
    .set({ joinToken })
    .where(and(eq(lessons.id, id), eq(lessons.schoolId, schoolId)))
    .returning();
  return row ?? null;
}

export async function deleteLesson(id: string, schoolId: string): Promise<boolean> {
  const rows = await db
    .delete(lessons)
    .where(and(eq(lessons.id, id), eq(lessons.schoolId, schoolId)))
    .returning({ id: lessons.id });
  return rows.length > 0;
}

/** Идемпотентно: WHERE livekit_room IS NULL — не перезаписывает уже назначенную комнату. */
export async function setLivekitRoomIfEmpty(id: string, schoolId: string, livekitRoom: string) {
  const [row] = await db
    .update(lessons)
    .set({ livekitRoom })
    .where(
      and(eq(lessons.id, id), eq(lessons.schoolId, schoolId), sql`${lessons.livekitRoom} IS NULL`),
    )
    .returning();
  return row ?? null;
}

/** Список уроков: admin — все школы; teacher — только закреплённые за `ownerTeacherId`. Сортировка — плановое время, свежие сверху. */
export async function listLessons(input: { schoolId: string; ownerTeacherId?: string }) {
  const conditions: SQL[] = [eq(lessons.schoolId, input.schoolId)];
  if (input.ownerTeacherId) {
    const mine = db
      .select({ id: lessonTeachers.lessonId })
      .from(lessonTeachers)
      .where(eq(lessonTeachers.userId, input.ownerTeacherId));
    conditions.push(or(eq(lessons.teacherId, input.ownerTeacherId), inArray(lessons.id, mine))!);
  }
  return db
    .select(lessonWithTeachers)
    .from(lessons)
    .where(and(...conditions))
    .orderBy(desc(lessons.startsAt));
}

export async function findLessonIdsByTitle(schoolId: string, q: string): Promise<string[]> {
  const rows = await db
    .select({ id: lessons.id })
    .from(lessons)
    .where(and(eq(lessons.schoolId, schoolId), ilike(lessons.title, `%${escapeLike(q)}%`)));
  return rows.map((r) => r.id);
}

/** Заголовок пачкой по id — для админ-списка записей (Э10, recordings/service.ts): без N+1 на каждую запись. */
export async function listLessonTitlesByIds(ids: string[], schoolId: string) {
  if (ids.length === 0) return [];
  return db
    .select({ id: lessons.id, title: lessons.title })
    .from(lessons)
    .where(and(inArray(lessons.id, ids), eq(lessons.schoolId, schoolId)));
}

// ─── Журнал посещений (`lesson_participants`) ────────────────────────────────

export async function listAttendance(lessonId: string) {
  return db
    .select({
      participantId: lessonParticipants.id,
      kind: lessonParticipants.kind,
      userId: lessonParticipants.userId,
      guestId: lessonParticipants.guestId,
      displayName: lessonParticipants.displayName,
      joinedAt: lessonParticipants.joinedAt,
      leftAt: lessonParticipants.leftAt,
    })
    .from(lessonParticipants)
    .where(eq(lessonParticipants.lessonId, lessonId))
    .orderBy(desc(lessonParticipants.joinedAt));
}

// ─── Материалы урока («домашка» — просто список, Э12 §1.3) ────────────────────

export async function listLessonMaterialRows(lessonId: string) {
  return db
    .select()
    .from(lessonMaterials)
    .where(eq(lessonMaterials.lessonId, lessonId))
    .orderBy(desc(lessonMaterials.assignedAt));
}

export async function insertLessonMaterial(input: {
  lessonId: string;
  materialId: string;
  assignedBy: string;
}) {
  const [row] = await db
    .insert(lessonMaterials)
    .values(input)
    .onConflictDoNothing({
      target: [lessonMaterials.lessonId, lessonMaterials.materialId],
    })
    .returning();
  return row ?? null;
}

export async function deleteLessonMaterial(lessonId: string, materialId: string): Promise<boolean> {
  const rows = await db
    .delete(lessonMaterials)
    .where(and(eq(lessonMaterials.lessonId, lessonId), eq(lessonMaterials.materialId, materialId)))
    .returning({ id: lessonMaterials.id });
  return rows.length > 0;
}

export async function findLessonMaterialIds(lessonId: string): Promise<string[]> {
  const rows = await db
    .select({ materialId: lessonMaterials.materialId })
    .from(lessonMaterials)
    .where(eq(lessonMaterials.lessonId, lessonId));
  return rows.map((r) => r.materialId);
}

/** Э15.3: есть ли в пространстве хоть одна аудитория (стартовая аудитория репетитора). */
export async function countLessons(schoolId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(lessons).where(eq(lessons.schoolId, schoolId));
  return row?.n ?? 0;
}

/** Э15.6: место аудитории в пространстве по порядку создания (1 — первая). 0 — не найдена. */
export async function lessonRank(schoolId: string, lessonId: string): Promise<number> {
  const result = await db.execute<{ rank: number }>(sql`
    select rank::int as rank from (
      select id, row_number() over (order by created_at, id) as rank
      from ${lessons} where school_id = ${schoolId}
    ) r where id = ${lessonId}`);
  return result.rows[0]?.rank ?? 0;
}

/** «Платформа»: уроки разных пространств пачкой. */
export async function findLessonsByIdsAnySchool(ids: string[]) {
  if (!ids.length) return [];
  return db.select(lessonWithTeachers).from(lessons).where(inArray(lessons.id, ids));
}
