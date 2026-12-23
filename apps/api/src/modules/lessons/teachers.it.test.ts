import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { Pool } from "pg";

/**
 * Несколько учителей на аудиторию — SQL и права на настоящем Postgres.
 * Запуск — как у raw-repo.it.test.ts (RAW_REPO_IT_DATABASE_URL, пустая БД).
 */

const url = process.env.RAW_REPO_IT_DATABASE_URL;
const here = path.dirname(fileURLToPath(import.meta.url));
const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../../db/client.js", () => ({
  get db() {
    return holder.db;
  },
}));

const pool = url ? new Pool({ connectionString: url, max: 5 }) : null;
const schema = await import("../../db/schema.js");
const service = await import("./service.js");
const repo = await import("./repo.js");

const SCHOOL = randomUUID();
const OTHER_SCHOOL = randomUUID();
const [A, B, C, STRANGER] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const teacher = (sub: string) => ({ sub, role: "teacher", schoolId: SCHOOL });

describe.skipIf(!url)("учителя аудитории на Postgres", () => {
  beforeAll(async () => {
    const db = drizzle(pool!, { schema });
    holder.db = db;
    await migrate(drizzle(pool!), { migrationsFolder: path.resolve(here, "../../../drizzle") });
    for (const s of [SCHOOL, OTHER_SCHOOL]) {
      await db.execute(sql`INSERT INTO schools (id, name, slug) VALUES (${s}, 'IT', ${"it-" + s.slice(0, 8)})`);
    }
    for (const [id, school] of [[A, SCHOOL], [B, SCHOOL], [C, SCHOOL], [STRANGER, OTHER_SCHOOL]] as const) {
      await db.execute(
        sql`INSERT INTO users (id, school_id, email, password_hash, full_name, role) VALUES (${id}, ${school}, ${id + "@it"}, 'x', ${"T-" + id.slice(0, 4)}, 'teacher')`,
      );
      await db.execute(sql`INSERT INTO memberships (user_id, school_id, roles) VALUES (${id}, ${school}, '{teacher}') ON CONFLICT DO NOTHING`);
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("создание, список у каждого учителя, замена и порядок основного", async () => {
    const lesson = await service.createLesson(SCHOOL, { title: "8Б", teacherIds: [A, B, B] });
    expect(lesson.teachers.map((t) => t.id)).toEqual([A, B]);
    expect((await service.getLesson(SCHOOL, lesson.id)).teacherIds).toEqual([A, B]);
    expect((await repo.findLessonByJoinToken(lesson.joinToken))?.teacherIds).toEqual([A, B]);

    const seen = async (id: string) => (await service.listLessons(SCHOOL, teacher(id))).map((l) => l.id);
    expect(await seen(A)).toEqual([lesson.id]);
    expect(await seen(B)).toEqual([lesson.id]);
    expect(await seen(C)).toEqual([]);
    await expect(service.assertStaffLesson(teacher(B), lesson.id)).resolves.toBeUndefined();
    await expect(service.assertStaffLesson(teacher(C), lesson.id)).rejects.toMatchObject({ statusCode: 404 });

    const removed: string[][] = [];
    service.onTeachersUnassigned(async (_s, _l, ids) => void removed.push(ids));

    // Основной остаётся основным, хотя в запросе он последний.
    const same = await service.updateLesson(SCHOOL, lesson.id, { teacherIds: [C, B, A] });
    expect(same.teachers[0]?.id).toBe(A);
    expect(same.teachers.map((t) => t.id).sort()).toEqual([A, B, C].sort());
    expect(removed).toEqual([]);

    // Правка названия список учителей не трогает.
    expect((await service.updateLesson(SCHOOL, lesson.id, { title: "8В" })).teachers).toHaveLength(3);

    const less = await service.updateLesson(SCHOOL, lesson.id, { teacherIds: [B] });
    expect(less.teachers.map((t) => t.id)).toEqual([B]);
    expect(removed[0]?.sort()).toEqual([A, C].sort());
    expect(await seen(A)).toEqual([]);
    expect(await seen(B)).toEqual([lesson.id]);
    await expect(service.assertStaffLesson(teacher(A), lesson.id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it("учителя чужого пространства закрепить нельзя — и ничего не сохраняется", async () => {
    const lesson = await service.createLesson(SCHOOL, { title: "9А", teacherIds: [A] });
    await expect(service.updateLesson(SCHOOL, lesson.id, { teacherIds: [A, STRANGER] })).rejects.toMatchObject({ statusCode: 400 });
    expect((await service.getLesson(SCHOOL, lesson.id)).teacherIds).toEqual([A]);
  });
});
