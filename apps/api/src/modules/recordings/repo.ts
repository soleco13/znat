import { and, count, desc, eq, inArray, lt, notInArray, or, sql, sum } from "drizzle-orm";
import type { RecordingStatus } from "@school/shared";
import { ACTIVE_RECORDING_STATUSES } from "@school/shared";
import { db } from "../../db/client.js";
import { recordings } from "../../db/schema.js";

export type RecordingRow = typeof recordings.$inferSelect;

/** Отбор архива: статус и совпадение по уроку или по тому, кто начал запись. */
export interface SchoolRecordingsFilter<S> {
  statuses?: S[];
  match?: { lessonIds: string[]; userIds: string[] };
}

export async function insertRecording(input: {
  id: string;
  schoolId: string;
  lessonId: string;
  startedBy: string;
  egressId: string;
  status: RecordingStatus;
  storageKey: string;
}): Promise<RecordingRow> {
  const [row] = await db.insert(recordings).values(input).returning();
  return row!;
}

export async function findRecordingById(id: string, schoolId: string): Promise<RecordingRow | null> {
  const [row] = await db
    .select()
    .from(recordings)
    .where(and(eq(recordings.id, id), eq(recordings.schoolId, schoolId)))
    .limit(1);
  return row ?? null;
}

export async function findRecordingByEgressId(egressId: string): Promise<RecordingRow | null> {
  const [row] = await db
    .select()
    .from(recordings)
    .where(eq(recordings.egressId, egressId))
    .limit(1);
  return row ?? null;
}

/**
 * Э10-admin — весь архив записей школы (не одного урока) для страницы
 * администратора «Записи» (§10.10 ТЗ: место на диске / внешние ссылки /
 * удаление). `deleted`-строки остаются в списке (журнал), но без файла —
 * фронт показывает их статус, кнопки скачать/удалить для них неактивны.
 */
export async function listRecordingsForSchool(
  schoolId: string,
  input: { limit: number; offset: number } & SchoolRecordingsFilter<RecordingStatus>,
): Promise<{ rows: RecordingRow[]; total: number }> {
  const where = and(
    eq(recordings.schoolId, schoolId),
    input.statuses ? inArray(recordings.status, input.statuses) : undefined,
    input.match
      ? or(inArray(recordings.lessonId, input.match.lessonIds), inArray(recordings.startedBy, input.match.userIds))
      : undefined,
  );
  const [rows, totalRows] = await Promise.all([
    db.select().from(recordings).where(where).orderBy(desc(recordings.startedAt)).limit(input.limit).offset(input.offset),
    db.select({ value: count() }).from(recordings).where(where),
  ]);
  return { rows, total: Number(totalRows[0]?.value ?? 0) };
}

/** Суммарный размер файлов записей школы, реально занимающих место сейчас (§10.10 ТЗ — «сколько занято»). */
export async function sumRecordingsSizeForSchool(schoolId: string): Promise<number> {
  const [row] = await db
    .select({ value: sum(recordings.sizeBytes) })
    .from(recordings)
    .where(and(eq(recordings.schoolId, schoolId), eq(recordings.status, "ready")));
  return Number(row?.value ?? 0);
}

export async function listRecordingsForLesson(
  lessonId: string,
  schoolId: string,
): Promise<RecordingRow[]> {
  return db
    .select()
    .from(recordings)
    .where(and(eq(recordings.lessonId, lessonId), eq(recordings.schoolId, schoolId)))
    .orderBy(desc(recordings.startedAt));
}

/** Записи, которые начал сам пользователь, — кабинет учителя. Удалённые и прерванные не нужны: файла у них нет. */
export async function listRecordingsStartedBy(userId: string, schoolId: string): Promise<RecordingRow[]> {
  return db
    .select()
    .from(recordings)
    .where(
      and(
        eq(recordings.startedBy, userId),
        eq(recordings.schoolId, schoolId),
        notInArray(recordings.status, ["deleted", "aborted"]),
      ),
    )
    .orderBy(desc(recordings.startedAt));
}

/**
 * Идёт ли запись этого урока прямо сейчас (`starting`/`recording`). Нужно
 * и для баннера согласия (Э10.3), и для защиты от двойного старта.
 */
export async function findActiveRecordingForLesson(
  lessonId: string,
  schoolId: string,
): Promise<RecordingRow | null> {
  const [row] = await db
    .select()
    .from(recordings)
    .where(
      and(
        eq(recordings.lessonId, lessonId),
        eq(recordings.schoolId, schoolId),
        inArray(recordings.status, [...ACTIVE_RECORDING_STATUSES]),
      ),
    )
    .orderBy(desc(recordings.startedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Все записи всех школ, которые egress прямо сейчас пишет
 * (`starting`/`recording`) — для метрики нагрузки/алерта Э10.5 «egress без
 * публикующих» и для реконсиляции зависших записей. Схема сама по себе
 * не тенант-скоупится: метрики платформенные.
 */
export async function listAllActiveRecordings(): Promise<RecordingRow[]> {
  return db
    .select()
    .from(recordings)
    .where(inArray(recordings.status, [...ACTIVE_RECORDING_STATUSES]));
}

/**
 * Записи, чей статус ещё может поменяться у egress (`starting`/`recording`/
 * `processing`) и которые старше `olderThan`, — для сверки с egress, если
 * вебхук потерялся. Свежие не берём: их статус вот-вот придёт вебхуком.
 */
export async function listUnsettledRecordings(olderThan: Date, limit = 100): Promise<RecordingRow[]> {
  return db
    .select()
    .from(recordings)
    .where(
      and(
        inArray(recordings.status, ["starting", "recording", "processing"]),
        lt(recordings.startedAt, olderThan),
      ),
    )
    .limit(limit);
}

/**
 * Быстрый ответ «идёт ли запись этого урока» без тенант-скоупа — для
 * баннера согласия при подключении сокета (Э10.3), где `schoolId` под
 * рукой нет, а `lessonId` (UUID) и так уникален глобально.
 */
export async function lessonHasActiveRecording(lessonId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: recordings.id })
    .from(recordings)
    .where(
      and(
        eq(recordings.lessonId, lessonId),
        inArray(recordings.status, [...ACTIVE_RECORDING_STATUSES]),
      ),
    )
    .limit(1);
  return row != null;
}

export interface RecordingUpdate {
  status?: RecordingStatus;
  storageKey?: string | null;
  durationSec?: number | null;
  sizeBytes?: number | null;
  endedAt?: Date | null;
  expiresAt?: Date | null;
  compressState?: string | null;
  compressBlocking?: boolean;
}

export async function updateRecording(
  id: string,
  patch: RecordingUpdate,
): Promise<RecordingRow | null> {
  const [row] = await db.update(recordings).set(patch).where(eq(recordings.id, id)).returning();
  return row ?? null;
}

/**
 * Записи под автоудаление по ретеншну (Э10.4): готовый файл, срок вышел.
 * `deleted`-строки уже без файла — не выбираются.
 */
export async function listExpiredRecordings(limit = 50): Promise<RecordingRow[]> {
  return db
    .select()
    .from(recordings)
    .where(and(eq(recordings.status, "ready"), lt(recordings.expiresAt, sql`now()`)))
    .limit(limit);
}

/** Все готовые записи (по всем школам) — для досчёта обложек. */
export async function listReadyRecordings(): Promise<RecordingRow[]> {
  return db.select().from(recordings).where(eq(recordings.status, "ready"));
}

/** Э15.6: секунд записи школы с начала календарного месяца (идущие — до текущего момента). */
export async function recordedSecondsThisMonth(schoolId: string): Promise<number> {
  const [row] = await db
    .select({
      s: sql<number>`coalesce(sum(coalesce(${recordings.durationSec}, extract(epoch from coalesce(${recordings.endedAt}, now()) - ${recordings.startedAt}))), 0)::float`,
    })
    .from(recordings)
    .where(and(eq(recordings.schoolId, schoolId), sql`${recordings.startedAt} >= date_trunc('month', now())`));
  return row?.s ?? 0;
}

// ─── Пережатие после урока (2026-12-21) ────────────────────────────────────

/** Лиза пережатия считается брошенной, если воркер молчит дольше этого. */
const COMPRESS_LEASE_STALE_SEC = 120;

/**
 * Взять следующее задание: сначала свежие (их учитель ждёт), потом старые.
 * Брошенное воркером (`running` без сердцебиения 2 мин) берётся заново.
 */
export async function claimCompressJob(leaseId: string, maxAttempts: number): Promise<RecordingRow | null> {
  const result = await db.execute<{ id: string }>(sql`
    UPDATE recordings SET
      compress_state = 'running',
      compress_attempts = compress_attempts + 1,
      compress_lease_id = ${leaseId},
      compress_heartbeat_at = now()
    WHERE id = (
      SELECT id FROM recordings
      WHERE status = 'ready' AND storage_key IS NOT NULL AND compress_attempts < ${maxAttempts}
        AND (compress_state = 'pending'
             OR (compress_state = 'running' AND compress_heartbeat_at < now() - make_interval(secs => ${COMPRESS_LEASE_STALE_SEC})))
      ORDER BY compress_blocking DESC, ended_at DESC NULLS LAST
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `);
  const id = result.rows[0]?.id;
  if (!id) return null;
  const [row] = await db.select().from(recordings).where(eq(recordings.id, id)).limit(1);
  return row ?? null;
}

/** Задания, исчерпавшие попытки, — в `failed` (исходный файл остаётся). */
export async function failExhaustedCompressJobs(maxAttempts: number): Promise<void> {
  await db.execute(sql`
    UPDATE recordings SET compress_state = 'failed', compress_lease_id = NULL
    WHERE compress_attempts >= ${maxAttempts}
      AND (compress_state = 'pending'
           OR (compress_state = 'running' AND compress_heartbeat_at < now() - make_interval(secs => ${COMPRESS_LEASE_STALE_SEC})))
  `);
}

export async function touchCompressLease(id: string, leaseId: string): Promise<boolean> {
  const rows = await db
    .update(recordings)
    .set({ compressHeartbeatAt: sql`now()` })
    .where(and(eq(recordings.id, id), eq(recordings.compressLeaseId, leaseId), eq(recordings.compressState, "running")))
    .returning({ id: recordings.id });
  return rows.length > 0;
}

export async function finishCompress(
  id: string,
  leaseId: string,
  patch: { state: "done" | "failed" | "pending"; sizeBytes?: number; originalSizeBytes?: number },
): Promise<boolean> {
  const rows = await db
    .update(recordings)
    .set({
      compressState: patch.state,
      compressLeaseId: null,
      ...(patch.sizeBytes != null ? { sizeBytes: patch.sizeBytes } : {}),
      ...(patch.originalSizeBytes != null ? { originalSizeBytes: patch.originalSizeBytes } : {}),
    })
    .where(
      and(
        eq(recordings.id, id),
        eq(recordings.compressLeaseId, leaseId),
        eq(recordings.compressState, "running"),
        eq(recordings.status, "ready"),
      ),
    )
    .returning({ id: recordings.id });
  return rows.length > 0;
}
