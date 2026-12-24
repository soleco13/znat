import { z } from "zod";

/**
 * Файлы в чате урока (решение владельца 2026-12-24): фото и PDF. Прежде чем
 * файл увидит кто-то кроме отправителя, его проверяет антивирусом и
 * пересобирает изолированный контейнер `services/converter`.
 */
export const CHAT_PHOTO_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const CHAT_FILE_MIME_TYPES = [...CHAT_PHOTO_MIME_TYPES, "application/pdf"] as const;
export const chatFileMimeTypeSchema = z.enum(CHAT_FILE_MIME_TYPES);
export type ChatFileMimeType = z.infer<typeof chatFileMimeTypeSchema>;

export const CHAT_PHOTO_MAX_MB = 10;
export const CHAT_PDF_MAX_MB = 20;
/** Сколько файлов можно выбрать за раз. */
export const CHAT_FILES_PER_PICK = 5;

export const chatFileKindSchema = z.enum(["photo", "pdf"]);
export type ChatFileKind = z.infer<typeof chatFileKindSchema>;

export const chatFileSchema = z.object({
  id: z.string().uuid(),
  kind: chatFileKindSchema,
  name: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  /** Подписанная ссылка; `null` — срок хранения истёк, файл удалён. */
  url: z.string().nullable(),
  /** Уменьшенное фото для ленты; у PDF — `null`. */
  previewUrl: z.string().nullable(),
  /** Размер фото в пикселях — место под него в ленте до загрузки. */
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  /** Число страниц PDF. */
  pages: z.number().int().positive().nullable(),
});
export type ChatFile = z.infer<typeof chatFileSchema>;

/** `GET /lessons/:id/chat-files/:fileId/pages/:page` — картинка страницы PDF. */
export const chatFilePageSchema = z.object({ url: z.string() });
export type ChatFilePage = z.infer<typeof chatFilePageSchema>;

export const setChatFilesLockedRequestSchema = z.object({ locked: z.boolean() });
export type SetChatFilesLockedRequest = z.infer<typeof setChatFilesLockedRequestSchema>;

// ── Очередь обработки ───────────────────────────────────────────────────────
// Копия контракта — services/converter/src/chat-file.ts (конвертер не тянет
// @school/shared). Менять вместе.

export const CHAT_FILE_QUEUE_NAME = "chat-file";

export type ChatFileJobData =
  | { type: "photo"; sourceKey: string; outputKey: string; previewKey: string }
  | { type: "pdf"; sourceKey: string }
  | { type: "page"; sourceKey: string; outputKey: string; page: number };

export type ChatFileJobResult = { sizeBytes?: number; width?: number; height?: number; pages?: number };

/** Причины отказа, которые воркер возвращает текстом ошибки. */
export const CHAT_FILE_REJECTIONS = ["virus", "broken", "password", "too_long"] as const;
export type ChatFileRejection = (typeof CHAT_FILE_REJECTIONS)[number];
