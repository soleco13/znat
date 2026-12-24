/**
 * Файлы чата урока (2026-12-24): фото и PDF от любого участника, в том числе
 * ученика по ссылке, — недоверенные. Здесь, в контейнере без интернета, базы и
 * секретов приложения: антивирус, затем фото пересобирается из пикселей (вместе
 * со всем лишним уходят и координаты съёмки), а PDF показывается картинками
 * страниц. Отдельная очередь: презентация в LibreOffice чат не задерживает.
 *
 * Контракт — копия `packages/shared/src/chat-files.ts`, менять вместе.
 */
import { execFile } from "node:child_process";
import { mkdtemp, open, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { VirusFound, clamScan } from "./convert.js";
import * as storage from "./storage.js";

export const CHAT_FILE_QUEUE_NAME = "chat-file";
export type ChatFileJobData =
  | { type: "photo"; sourceKey: string; outputKey: string; previewKey: string }
  | { type: "pdf"; sourceKey: string }
  | { type: "page"; sourceKey: string; outputKey: string; page: number };
export type ChatFileJobResult = { sizeBytes?: number; width?: number; height?: number; pages?: number };

const execFileAsync = promisify(execFile);

const PHOTO_MAX_SIDE = 2000;
/** В ленте фото шириной 216 px; с запасом на плотный экран телефона. */
const PREVIEW_MAX_SIDE = 720;
/** Камеры телефонов — до 108 Мп; больше похоже на «бомбу». */
const PHOTO_MAX_PIXELS = 120_000_000;
const PHOTO_TIMEOUT_SEC = 20;
const PDF_MAX_PAGES = 500;
const PDF_TIMEOUT_MS = 20_000;
/** Длинная сторона страницы: читается на весь экран, а размер листа в PDF может быть любым. */
const PAGE_MAX_SIDE = 1800;

// Декодер sharp выбирает по содержимому, а не по имени: оставляем три нужных.
sharp.block({ operation: ["VipsForeignLoad"] });
// JpegBuffer — для уменьшенной копии уже пересобранного фото.
sharp.unblock({ operation: ["VipsForeignLoadJpegBuffer", "VipsForeignLoadJpegFile", "VipsForeignLoadPngFile", "VipsForeignLoadWebpFile"] });
sharp.concurrency(1);
sharp.cache(false);

async function scan(filePath: string): Promise<void> {
  try {
    await clamScan(filePath);
  } catch (err) {
    if (err instanceof VirusFound) throw new Error("virus");
    throw err;
  }
}

async function photo(sourceKey: string, outputKey: string, previewKey: string): Promise<ChatFileJobResult> {
  const src = storage.sourcePath(sourceKey);
  await scan(src);
  let out: { data: Buffer; info: { width: number; height: number } };
  let preview: Buffer;
  try {
    out = await sharp(src, { limitInputPixels: PHOTO_MAX_PIXELS })
      .rotate()
      .resize({ width: PHOTO_MAX_SIDE, height: PHOTO_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 86, mozjpeg: true })
      .timeout({ seconds: PHOTO_TIMEOUT_SEC })
      .toBuffer({ resolveWithObject: true });
    preview = await sharp(out.data)
      .resize({ width: PREVIEW_MAX_SIDE, height: PREVIEW_MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 74, mozjpeg: true })
      .toBuffer();
  } catch {
    throw new Error("broken");
  }
  await storage.putFileAs(outputKey, out.data);
  await storage.putFileAs(previewKey, preview);
  return { sizeBytes: out.data.byteLength, width: out.info.width, height: out.info.height };
}

async function pdf(sourceKey: string): Promise<ChatFileJobResult> {
  const src = storage.sourcePath(sourceKey);
  const head = Buffer.alloc(5);
  const fh = await open(src, "r");
  try {
    await fh.read(head, 0, 5, 0);
  } finally {
    await fh.close();
  }
  if (head.toString("latin1") !== "%PDF-") throw new Error("broken");
  await scan(src);
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("pdfinfo", [src], { timeout: PDF_TIMEOUT_MS }));
  } catch (err) {
    throw new Error(/password/i.test(String((err as { stderr?: string }).stderr)) ? "password" : "broken");
  }
  const pages = Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1] ?? 0);
  if (pages < 1) throw new Error("broken");
  if (pages > PDF_MAX_PAGES) throw new Error("too_long");
  return { sizeBytes: (await stat(src)).size, pages };
}

async function page(sourceKey: string, outputKey: string, number: number): Promise<ChatFileJobResult> {
  const dir = await mkdtemp(path.join(tmpdir(), "chat-page-"));
  try {
    const n = String(Math.trunc(number));
    await execFileAsync(
      "pdftoppm",
      ["-jpeg", "-jpegopt", "quality=82", "-scale-to", String(PAGE_MAX_SIDE), "-f", n, "-l", n, "-cropbox", storage.sourcePath(sourceKey), path.join(dir, "p")],
      { timeout: PDF_TIMEOUT_MS },
    );
    const produced = (await readdir(dir))[0];
    if (!produced) throw new Error("broken");
    await storage.putFileAs(outputKey, await readFile(path.join(dir, produced)));
    return {};
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function runChatFileJob(data: ChatFileJobData): Promise<ChatFileJobResult> {
  switch (data.type) {
    case "photo":
      return photo(data.sourceKey, data.outputKey, data.previewKey);
    case "pdf":
      return pdf(data.sourceKey);
    case "page":
      return page(data.sourceKey, data.outputKey, data.page);
  }
}
