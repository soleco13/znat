import { create } from "zustand";
import {
  CHAT_FILES_PER_PICK,
  CHAT_PDF_MAX_MB,
  CHAT_PHOTO_MAX_MB,
  CHAT_PHOTO_MIME_TYPES,
  type ChatFile,
  type ChatFileKind,
  type ChatMessage,
} from "@school/shared";
import { ApiError, apiFetch, apiUpload } from "../../../shared/api-client.js";

/**
 * Отправка файлов в чат (макет одобрен 2026-12-24). Живёт вне панели: чат
 * закрыли — загрузка идёт дальше. Файлы уходят по одному, чтобы не забирать
 * канал у звука и видео; сообщения идут мимо этой очереди.
 */

const MB = 1024 * 1024;
const PHOTO_MAX_SIDE = 2000;
/** Мельче этого пересжимать незачем. */
const PHOTO_KEEP_BYTES = 500 * 1024;
/** Исходник, который браузер ещё возьмётся сжать. */
const PHOTO_SOURCE_MAX_MB = 50;
/** Загрузка стоит на месте — связи нет; проверка дольше этого не идёт. */
const STALL_MS = 45_000;
const CHECK_TIMEOUT_MS = 90_000;

export const CHAT_FILE_ACCEPT = [...CHAT_PHOTO_MIME_TYPES, "application/pdf"].join(",");

/** Выбранный, но ещё не отправленный файл — лежит над полем ввода. */
export type PickedFile = { id: string; kind: ChatFileKind; name: string; blob: Blob; size: number; preview: string | null };

export type OutgoingState = "queue" | "up" | "check" | "send" | "failed";
export type OutgoingFile = PickedFile & {
  at: number;
  caption: string;
  state: OutgoingState;
  progress: number;
  /** Сервер отверг сам файл — повторять бесполезно. */
  rejected: boolean;
};

type Store = { picked: PickedFile[]; outgoing: OutgoingFile[]; previews: Record<string, string> };
/** `previews` — свои отправленные фото показываем с устройства, не скачивая обратно. */
export const useChatFiles = create<Store>(() => ({ picked: [], outgoing: [], previews: {} }));
const { getState, setState } = useChatFiles;

type Session = { lessonId: string; onSent: (message: ChatMessage) => void; onProblem: (text: string) => void };
let session: Session | null = null;
let active: { id: string; controller: AbortController } | null = null;
/** Уже принятые сервером файлы: повтор после обрыва не загружает их заново. */
const uploaded = new Map<string, string>();

export function startChatFiles(next: Session): () => void {
  session = next;
  return () => {
    session = null;
    active?.controller.abort();
    active = null;
    uploaded.clear();
    const { picked, outgoing, previews } = getState();
    for (const url of [...picked.map((f) => f.preview), ...outgoing.map((f) => f.preview), ...Object.values(previews)]) {
      if (url) URL.revokeObjectURL(url);
    }
    setState({ picked: [], outgoing: [], previews: {} });
  };
}

export function fileSize(bytes: number): string {
  return bytes < 0.1 * MB ? `${Math.max(1, Math.round(bytes / 1024))} КБ` : `${(bytes / MB).toFixed(1).replace(".", ",")} МБ`;
}

/** «0,6 из 1,4 МБ» */
export function sentOf(progress: number, bytes: number): string {
  return bytes < 0.1 * MB ? fileSize(bytes) : `${((progress * bytes) / MB).toFixed(1).replace(".", ",")} из ${fileSize(bytes)}`;
}

/** Принять выбранные, вставленные или перетащенные файлы. Возвращает, что сказать, если взяли не всё. */
export function pickFiles(files: Iterable<File>): string | null {
  const picked = [...getState().picked];
  let problem: string | null = null;
  for (const file of files) {
    if (picked.length >= CHAT_FILES_PER_PICK) {
      problem = `За раз можно отправить до ${CHAT_FILES_PER_PICK} файлов`;
      break;
    }
    const photo = (CHAT_PHOTO_MIME_TYPES as readonly string[]).includes(file.type);
    if (!photo && file.type !== "application/pdf") {
      problem = `«${file.name}» не подойдёт. Можно отправить фото или PDF`;
    } else if (file.size === 0) {
      problem = `«${file.name}» пустой`;
    } else if (!photo && file.size > CHAT_PDF_MAX_MB * MB) {
      problem = `PDF больше ${CHAT_PDF_MAX_MB} МБ. Сожмите его или отправьте по частям`;
    } else if (photo && file.size > PHOTO_SOURCE_MAX_MB * MB) {
      problem = `Фото больше ${PHOTO_SOURCE_MAX_MB} МБ. Уменьшите его и попробуйте ещё раз`;
    } else {
      picked.push({
        id: crypto.randomUUID(),
        kind: photo ? "photo" : "pdf",
        name: file.name || (photo ? "Фото" : "Документ.pdf"),
        blob: file,
        size: file.size,
        preview: photo ? URL.createObjectURL(file) : null,
      });
    }
  }
  setState({ picked });
  return problem;
}

export function unpick(id: string): void {
  const file = getState().picked.find((f) => f.id === id);
  if (file?.preview) URL.revokeObjectURL(file.preview);
  setState((s) => ({ picked: s.picked.filter((f) => f.id !== id) }));
}

/** Отправить всё выбранное; подпись — у последнего файла. */
export function sendPicked(caption: string): void {
  const at = Date.now();
  setState((s) => ({
    picked: [],
    outgoing: [
      ...s.outgoing,
      ...s.picked.map((f, i): OutgoingFile => ({
        ...f,
        at,
        caption: i === s.picked.length - 1 ? caption : "",
        state: "queue",
        progress: 0,
        rejected: false,
      })),
    ],
  }));
  void pump();
}

function patch(id: string, next: Partial<OutgoingFile>): void {
  setState((s) => ({ outgoing: s.outgoing.map((f) => (f.id === id ? { ...f, ...next } : f)) }));
}

/** Крестик: оборвать загрузку или убрать из очереди. Уже уходящее сообщение не остановить. */
export function cancelFile(id: string): void {
  const file = getState().outgoing.find((f) => f.id === id);
  if (!file || file.state === "send") return;
  setState((s) => ({ outgoing: s.outgoing.filter((f) => f.id !== id) }));
  uploaded.delete(id);
  if (file.preview) URL.revokeObjectURL(file.preview);
  if (active?.id === id) active.controller.abort();
}

export function retryFile(id: string): void {
  patch(id, { state: "queue", progress: 0 });
  void pump();
}

async function pump(): Promise<void> {
  if (active || !session) return;
  const file = getState().outgoing.find((f) => f.state === "queue");
  if (!file) return;
  const current = { id: file.id, controller: new AbortController() };
  active = current;
  const mine = session;
  try {
    const { message, sent } = await deliver(mine, file, current.controller);
    if (session !== mine) return;
    setState((s) => ({
      outgoing: s.outgoing.filter((f) => f.id !== file.id),
      previews: file.preview ? { ...s.previews, [sent]: file.preview } : s.previews,
    }));
    uploaded.delete(file.id);
    mine.onSent(message);
  } catch (err) {
    // Отменили крестиком или вышли из урока — показывать нечего.
    if (session === mine && getState().outgoing.some((f) => f.id === file.id)) fail(mine, file.id, err);
  } finally {
    if (active === current) active = null;
    void pump();
  }
}

function fail(mine: Session, id: string, err: unknown): void {
  const api = err instanceof ApiError ? err : null;
  // Связи нет — остальным в очереди её тоже нет: ждут «Повторить», а не падают по одному.
  if (!api || api.code === "network_error") {
    setState((s) => ({ outgoing: s.outgoing.map((f) => (f.id === id || f.state === "queue" ? { ...f, state: "failed" } : f)) }));
    return;
  }
  if (api.code === "chat_file_missing") uploaded.delete(id);
  patch(id, { state: "failed", rejected: api.status === 413 || api.status === 422 || api.code === "chat_file_rejected" });
  mine.onProblem(api.code === "chat_file_unavailable" ? "Не удалось проверить файл. Попробуйте ещё раз" : api.message);
}

async function deliver(mine: Session, file: OutgoingFile, controller: AbortController): Promise<{ message: ChatMessage; sent: string }> {
  let fileId = uploaded.get(file.id);
  if (!fileId) {
    const blob = file.kind === "photo" ? await shrinkPhoto(file.blob) : file.blob;
    if (controller.signal.aborted) throw new DOMException("Отменено", "AbortError");
    if (file.kind === "photo" && blob.size > CHAT_PHOTO_MAX_MB * MB) {
      throw new ApiError(413, "file_too_large", `Фото больше ${CHAT_PHOTO_MAX_MB} МБ. Уменьшите его и попробуйте ещё раз`);
    }
    patch(file.id, { state: "up", progress: 0, size: blob.size });
    fileId = (await upload(mine.lessonId, file, blob, controller)).id;
    uploaded.set(file.id, fileId);
  }
  if (controller.signal.aborted) throw new DOMException("Отменено", "AbortError");
  patch(file.id, { state: "send" });
  const message = await apiFetch<ChatMessage>(`/lessons/${mine.lessonId}/chat`, {
    method: "POST",
    // Ключ повтора — свой у файла: потерянный ответ не создаст второе сообщение.
    body: JSON.stringify({ body: file.caption, fileId, clientMessageId: file.id }),
  });
  return { message, sent: fileId };
}

async function upload(lessonId: string, file: OutgoingFile, blob: Blob, controller: AbortController): Promise<ChatFile> {
  const form = new FormData();
  form.append("file", blob, file.name);
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, ms);
  };
  watch(STALL_MS);
  try {
    return await apiUpload<ChatFile>(`/lessons/${lessonId}/chat-files`, form, {
      signal: controller.signal,
      onProgress: (fraction) => {
        watch(fraction < 1 ? STALL_MS : CHECK_TIMEOUT_MS);
        patch(file.id, { progress: fraction, state: fraction < 1 ? "up" : "check" });
      },
    });
  } catch (err) {
    if (stalled) throw new ApiError(0, "network_error", "Нет связи с сервером");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Снимок с телефона (3–8 МБ) перед отправкой ужимаем до читаемого листа:
 * уходит в разы быстрее. Браузер не справился — уйдёт как есть, сервер всё
 * равно пересоберёт.
 */
async function shrinkPhoto(source: Blob): Promise<Blob> {
  if (source.size <= PHOTO_KEEP_BYTES) return source;
  try {
    const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
    try {
      const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return source;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.86));
      return blob && blob.size < source.size ? blob : source;
    } finally {
      bitmap.close();
    }
  } catch {
    return source;
  }
}
