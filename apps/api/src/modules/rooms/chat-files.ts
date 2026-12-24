import { randomUUID } from "node:crypto";
import {
  CHAT_FILE_REJECTIONS,
  CHAT_PHOTO_MAX_MB,
  chatFileMimeTypeSchema,
  type ChatFile,
  type ChatFilePage,
  type ChatFileRejection,
} from "@school/shared";
import { env } from "../../plugins/env.js";
import { AppError } from "../../plugins/errors.js";
import { logEvent, logTaskFailure } from "../../plugins/logger.js";
import * as jobsService from "../jobs/service.js";
import * as storageService from "../storage/service.js";
import * as repo from "./repo.js";
import type { ChatFileRow } from "./repo.js";

/**
 * Файлы чата: приём, проверка в изолированном конвертере, выдача и удаление.
 * Права (кто участник, закрыт ли чат) проверяет `rooms/service.ts` до вызова.
 */

const PROCESS_TIMEOUT_MS = 60_000;
const PAGE_TIMEOUT_MS = 30_000;
/** Ссылка живёт дольше любого урока; при новом входе выдаётся свежая. */
const URL_TTL_SECONDS = 24 * 60 * 60;
const MB = 1024 * 1024;

const HOUR_MS = 60 * 60 * 1000;
/** Загрузили, но сообщение так и не отправили (отмена, закрытая вкладка). */
const UNSENT_TTL_MS = HOUR_MS;
/** Сколько учитель может вернуть удалённое сообщение; дольше файл на диске не держим. */
export const DELETED_TTL_MS = 10 * 60 * 1000;

const REJECTIONS: Record<ChatFileRejection, string> = {
  virus: "Антивирус нашёл в файле угрозу, поэтому он не отправлен",
  broken: "Файл повреждён или это не фото и не PDF",
  password: "PDF закрыт паролем. Сохраните его без пароля и отправьте ещё раз",
  too_long: "В PDF больше 500 страниц. Отправьте его по частям",
};

/** Имя видит весь класс: без путей, управляющих символов и подмены направления текста (exe под видом pdf). */
export function safeFileName(name: string, kind: "photo" | "pdf"): string {
  const base = name
    .normalize("NFC")
    .replace(/^.*[\\/]/, "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\.[^.]{0,8}$/, "")
    .trim()
    .slice(0, 100);
  return `${base || (kind === "photo" ? "Фото" : "Документ")}.${kind === "photo" ? "jpg" : "pdf"}`;
}

const pageKey = (pdfKey: string, page: number) => pdfKey.replace(/\.pdf$/, `-p${page}.jpg`);

const previewKey = (photoKey: string) => photoKey.replace(/\.jpg$/, "-s.jpg");

export function toChatFile(row: ChatFileRow): ChatFile {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    sizeBytes: row.sizeBytes,
    url: row.removedAt ? null : storageService.getSignedFileUrl(row.storageKey, URL_TTL_SECONDS),
    previewUrl: row.removedAt || row.kind !== "photo" ? null : storageService.getSignedFileUrl(previewKey(row.storageKey), URL_TTL_SECONDS),
    width: row.width,
    height: row.height,
    pages: row.pages,
  };
}

export async function acceptUpload(input: {
  schoolId: string;
  lessonId: string;
  uploaderId: string;
  stream: NodeJS.ReadableStream;
  mimeType: string;
  filename: string;
}): Promise<ChatFile> {
  const mime = chatFileMimeTypeSchema.safeParse(input.mimeType);
  if (!mime.success) {
    input.stream.resume();
    throw new AppError(400, "chat_file_rejected", "Можно отправить фото или PDF");
  }
  const kind = mime.data === "application/pdf" ? "pdf" : "photo";
  const source = await storageService.uploadFile({
    stream: input.stream,
    // Непроверенное фото лежит без расширения картинки: показать его нечем и некому.
    suggestedName: kind === "pdf" ? "chat.pdf" : "chat.bin",
    schoolId: input.schoolId,
  });
  const started = performance.now();
  const outputKey = kind === "photo" ? storageService.newFileKey(input.schoolId, "chat.jpg") : source.storageKey;
  let saved = false;
  try {
    if (kind === "photo" && source.sizeBytes > CHAT_PHOTO_MAX_MB * MB) {
      throw new AppError(413, "file_too_large", `Фото больше ${CHAT_PHOTO_MAX_MB} МБ`);
    }
    const result = await jobsService.runChatFileJob(
      randomUUID(),
      kind === "photo"
        ? { type: "photo", sourceKey: source.storageKey, outputKey, previewKey: previewKey(outputKey) }
        : { type: "pdf", sourceKey: source.storageKey },
      PROCESS_TIMEOUT_MS,
    );
    const row = await repo.insertChatFile({
      schoolId: input.schoolId,
      lessonId: input.lessonId,
      uploaderId: input.uploaderId,
      kind,
      name: safeFileName(input.filename, kind),
      storageKey: outputKey,
      sizeBytes: result.sizeBytes ?? source.sizeBytes,
      width: result.width ?? null,
      height: result.height ?? null,
      pages: result.pages ?? null,
    });
    saved = true;
    logEvent("chat_file_accepted", {
      kind,
      sourceBytes: source.sizeBytes,
      sizeBytes: row.sizeBytes,
      checkMs: Math.round(performance.now() - started),
    });
    return toChatFile(row);
  } catch (err) {
    if (err instanceof AppError) throw err;
    const reason = CHAT_FILE_REJECTIONS.find((r) => r === (err as Error).message);
    logEvent("chat_file_failed", { kind, sourceBytes: source.sizeBytes, reason: reason ?? String((err as Error).message) }, reason ? "warn" : "error");
    if (reason) throw new AppError(422, "chat_file_rejected", REJECTIONS[reason]);
    throw new AppError(503, "chat_file_unavailable", "Не удалось проверить файл — попробуйте ещё раз");
  } finally {
    if (kind === "photo") await storageService.deleteFile(source.storageKey).catch(() => undefined);
    if (!saved) {
      await storageService.deleteFile(outputKey).catch(() => undefined);
      if (kind === "photo") await storageService.deleteFile(previewKey(outputKey)).catch(() => undefined);
    }
  }
}

/** Файл, который этот участник загрузил на этот урок и ещё не отправил. */
export async function findUnsent(lessonId: string, uploaderId: string, fileId: string): Promise<ChatFileRow> {
  const row = await repo.findUnsentChatFile(lessonId, uploaderId, fileId);
  if (!row) throw new AppError(404, "chat_file_missing", "Файл не найден — отправьте его ещё раз");
  return row;
}

/** Страница PDF картинкой: рисуется при первом открытии и остаётся рядом с файлом. */
export async function getPage(lessonId: string, fileId: string, page: number): Promise<ChatFilePage> {
  const row = await repo.findSentChatFile(lessonId, fileId);
  if (!row || row.kind !== "pdf" || row.removedAt || page < 1 || page > (row.pages ?? 0)) {
    throw new AppError(404, "not_found", "Файл не найден");
  }
  const key = pageKey(row.storageKey, page);
  if (!(await storageService.statFile(key))) {
    try {
      await jobsService.runChatFileJob(`${row.id}-p${page}`, { type: "page", sourceKey: row.storageKey, outputKey: key, page }, PAGE_TIMEOUT_MS);
    } catch (err) {
      logEvent("chat_file_page_failed", { page, reason: String((err as Error).message) }, "error");
      throw new AppError(503, "chat_file_unavailable", "Не удалось показать страницу");
    }
  }
  return { url: storageService.getSignedFileUrl(key, URL_TTL_SECONDS) };
}

async function removeFromDisk(row: ChatFileRow): Promise<void> {
  await storageService.deleteFile(row.storageKey);
  if (row.kind === "photo") await storageService.deleteFile(previewKey(row.storageKey));
  for (let page = 1; page <= (row.pages ?? 0); page++) await storageService.deleteFile(pageKey(row.storageKey, page));
}

/** Удалить с диска всё, что больше не нужно: истёк срок, сообщение удалено, загрузку не отправили. */
export async function sweepOnce(now = new Date()): Promise<number> {
  const at = (ms: number) => new Date(now.getTime() - ms);
  const orphans = await repo.listOrphanChatFiles({ unsentBefore: at(UNSENT_TTL_MS), deletedBefore: at(DELETED_TTL_MS) });
  for (const row of orphans) {
    if (!row.removedAt) await removeFromDisk(row);
    await repo.deleteChatFile(row.id);
  }
  const expired = await repo.listExpiredChatFiles(at(env.CHAT_FILE_RETENTION_DAYS * 24 * HOUR_MS));
  for (const row of expired) {
    await removeFromDisk(row);
    await repo.markChatFileRemoved(row.id, now);
  }
  return orphans.length + expired.length;
}

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
let timer: NodeJS.Timeout | null = null;

export function startSweep(): void {
  if (timer) return;
  timer = setInterval(() => {
    sweepOnce().catch((err) => logTaskFailure("rooms.chat_files_sweep", err));
  }, SWEEP_INTERVAL_MS);
  timer.unref?.();
}

export function stopSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
