import type {
  AdminRecordingDetailResponse,
  AdminRecordingsListResponse,
  LessonRecordingsResponse,
  MyRecordingsResponse,
  RecordingExternalLinkResponse,
  RecordingSummary,
  RecordingWithDownload,
  StorageUsageResponse,
} from "@school/shared";
import { apiFetch } from "../../shared/api-client.js";

/**
 * Клиент записи уроков (Э10.3/10.4, §10.4/§10.10 ТЗ). Ученик сюда не ходит
 * вообще — сервер отвечает 403 (`assertRecordingAccess`); ученик узнаёт о
 * записи только по WS-сигналу `recording_status` (баннер согласия).
 * Скачивание готовых файлов — только по presigned-ссылке из ответа
 * `getLessonRecordings`, прямых путей к файлам на клиенте нет.
 */

/** Активная запись + записи урока с presigned-ссылками: админу — все, учителю — только свои. */
export function getLessonRecordings(lessonId: string): Promise<LessonRecordingsResponse> {
  return apiFetch<LessonRecordingsResponse>(`/lessons/${lessonId}/recordings`);
}

/** Учитель урока/админ: начать запись. 503, если запись не включена (нет второй машины). */
export function startLessonRecording(lessonId: string, options: { test?: boolean } = {}): Promise<RecordingSummary> {
  // `test` — тестовая запись: только экспериментальный метод, без Egress (docs/experimental-recording.md).
  return apiFetch<RecordingSummary>(`/lessons/${lessonId}/recordings`, {
    method: "POST",
    ...(options.test ? { body: JSON.stringify({ test: true }) } : {}),
  });
}

/** Учитель урока/админ: остановить запись. Файл финализируется асинхронно (статус → `processing` → `ready`). */
export function stopLessonRecording(
  lessonId: string,
  recordingId: string,
): Promise<RecordingSummary> {
  return apiFetch<RecordingSummary>(`/lessons/${lessonId}/recordings/${recordingId}/stop`, {
    method: "POST",
  });
}

// ─── Страница администратора «Записи» (§10.10 ТЗ) — весь архив школы ─────────

/** Только `admin` — весь архив школы одним списком, не по урокам. */
export function listAllRecordings(
  page: number,
  pageSize: number,
  filter: { q?: string; status?: string } = {},
): Promise<AdminRecordingsListResponse> {
  const qs = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (filter.q) qs.set("q", filter.q);
  if (filter.status) qs.set("status", filter.status);
  return apiFetch<AdminRecordingsListResponse>(`/admin/recordings?${qs}`);
}

/** Одна запись по `id` — для страницы просмотра, со свежим presigned `url`. */
export function getRecording(recordingId: string): Promise<AdminRecordingDetailResponse> {
  return apiFetch<AdminRecordingDetailResponse>(`/admin/recordings/${recordingId}`);
}

/** Место на диске хранилища + сколько из занятого — именно записи уроков. */
export function getStorageUsage(): Promise<StorageUsageResponse> {
  return apiFetch<StorageUsageResponse>("/admin/recordings/storage-usage");
}

/** Абсолютная ссылка на скачивание для отправки за пределы приложения (дольше TTL, чем обычная). */
export function createExternalDownloadLink(
  recordingId: string,
  ttlSeconds?: number,
): Promise<RecordingExternalLinkResponse> {
  const qs = ttlSeconds ? `?ttlSeconds=${ttlSeconds}` : "";
  return apiFetch<RecordingExternalLinkResponse>(
    `/admin/recordings/${recordingId}/external-link${qs}`,
  );
}

/** Удалить запись из хранилища немедленно (не дожидаясь ретеншна). Активную запись нужно сначала остановить. */
export function adminDeleteRecording(recordingId: string): Promise<void> {
  return apiFetch<void>(`/admin/recordings/${recordingId}`, { method: "DELETE" });
}

// ─── Кабинет учителя: записи, которые он начал сам ───────────────────────────

/** Запись вместе с названием урока — для архива учителя и блока «Последние записи». */
export type LessonRecordingItem = MyRecordingsResponse["items"][number];

/** Архив учителя: только его записи — записи коллег из той же аудитории сервер не отдаёт. */
export async function listMyRecordings(): Promise<LessonRecordingItem[]> {
  return (await apiFetch<MyRecordingsResponse>("/recordings")).items;
}
