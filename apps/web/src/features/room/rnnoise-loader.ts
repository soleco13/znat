import { chunkFiles } from "../../shared/chunk-warmup.js";
import { linkQuality } from "../../shared/link-quality.js";
import { receivePressure } from "./receive-pressure.js";

/**
 * Тихая докачка модуля RNNoise (2026-12-19). Он весит 3,1 МБ — в 3,5 раза
 * больше всего остального урока — и раньше качался одним файлом сразу при
 * включении микрофона: на слабой связи отбирал канал у первых секунд звука и
 * видео, не успевал за 8 с и докачивался впустую.
 *
 * Теперь урок начинается со встроенным шумоподавлением, а модуль, нарезанный
 * при сборке на куски (`rnnoiseParts` в `vite.config.ts`), качается по одному
 * куску и только когда связь стабильна `STABLE_MS` подряд и доказанно хорошая
 * (`linkQuality.isProvenGood` — быстрые пинги или «отлично» у LiveKit). После каждого куска — пауза в
 * `IDLE_RATIO` раз дольше самой загрузки: занимаем не больше ~1/5 канала.
 * Связь испортилась — текущий кусок бросаем, скачанное остаётся.
 */

const PARTS_KEY = "rnnoise";
const IDLE_RATIO = 4;
const CHECK_MS = 2_000;
/** Связь без единого плохого признака столько подряд: старт урока и докачка доски уже позади. */
const STABLE_MS = 30_000;
/** Кусок (~80 КБ) дольше этого — канал узкий (< ~450 кбит/с), хоть пинги и быстрые. */
const SLOW_PART_MS = 1_500;
const PART_TIMEOUT_MS = 8_000;
/** После медленного или оборванного куска канал не трогаем. */
const BACKOFF_MS = 60_000;
/** Столько неудач за урок — больше не пробуем, остаёмся на встроенном. */
const MAX_STRIKES = 4;

const parts: ArrayBuffer[] = [];
let blobUrl: string | null = null;
let strikes = 0;
let notBefore = 0;

/** Адрес готового Worker RNNoise; `null` — модуль ещё не скачан. */
export function rnnoiseWorkerUrl(): string | null {
  return blobUrl;
}

let restoring: Promise<boolean> | null = null;

/**
 * Модуль, скачанный на прошлом уроке: лежит в кэше устройства (`sw.js`, имя
 * файла — хеш содержимого). В сеть не ходим, поэтому и хорошей связи не ждём.
 * До 2026-12-23 сохранённый модуль тоже ждал 30 с стабильной связи — «сильное»
 * каждый урок включалось заново через минуту-две. Не бросает.
 */
export function restoreRnnoise(): Promise<boolean> {
  if (blobUrl) return Promise.resolve(true);
  restoring ??= readSaved()
    .catch(() => false)
    .finally(() => {
      restoring = null;
    });
  return restoring;
}

async function readSaved(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  const files = await chunkFiles(PARTS_KEY);
  if (!files?.length) return false;
  const saved = await Promise.all(files.map((file) => caches.match(file)));
  if (!saved.every((res) => res?.ok)) return false;
  const bodies = await Promise.all(saved.map((res) => res!.arrayBuffer()));
  blobUrl ??= URL.createObjectURL(new Blob(bodies, { type: "text/javascript" }));
  return true;
}

let stableSince = 0;

function linkAllows(now = Date.now()): boolean {
  if (linkQuality.isPoor || receivePressure()) {
    stableSince = 0;
    return false;
  }
  stableSince ||= now;
  return now - stableSince >= STABLE_MS && linkQuality.isProvenGood(now);
}

function saveData(): boolean {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}

/** Один кусок; `null` — обрыв, таймаут или связь испортилась посреди загрузки. */
async function downloadPart(url: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, PART_TIMEOUT_MS);
  const unsubscribe = linkQuality.subscribe(() => {
    if (linkQuality.isPoor) abort();
  });
  try {
    const res = await fetch(url, { credentials: "same-origin", priority: "low", signal: controller.signal });
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    unsubscribe();
    signal.removeEventListener("abort", abort);
  }
}

/**
 * Докачать модуль. `needed` — нужен ли он прямо сейчас (микрофон включён).
 * `saved` — уже был на устройстве, `downloaded` — скачали сейчас; `false` —
 * остановили (`signal`) или не вышло. Повторный
 * вызов продолжает с того куска, на котором остановились.
 */
export async function loadRnnoise(signal: AbortSignal, needed: () => boolean): Promise<"saved" | "downloaded" | false> {
  if (await restoreRnnoise()) return "saved";
  if (saveData()) return false;
  let files: string[] | null = null;
  while (!signal.aborted && strikes < MAX_STRIKES) {
    // `linkAllows` — первым: он ведёт отсчёт стабильной связи на каждом круге.
    if (!linkAllows() || !needed() || Date.now() < notBefore) {
      await sleep(CHECK_MS, signal);
      continue;
    }
    files ??= await chunkFiles(PARTS_KEY);
    if (!files?.length) return false;
    const index = parts.length;
    const startedAt = performance.now();
    const part = await downloadPart(files[index]!, signal);
    if (signal.aborted) return false;
    const elapsed = performance.now() - startedAt;
    // Пока качали, другой вызов (режим переключили туда-обратно) мог взять этот же кусок.
    if (part && parts.length === index) parts.push(part);
    if (parts.length === files.length) {
      blobUrl ??= URL.createObjectURL(new Blob(parts, { type: "text/javascript" }));
      parts.length = 0;
      return "downloaded";
    }
    if (!part || elapsed > SLOW_PART_MS) {
      strikes += 1;
      notBefore = Date.now() + BACKOFF_MS;
    } else {
      await sleep(elapsed * IDLE_RATIO, signal);
    }
  }
  return false;
}
