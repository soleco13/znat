/**
 * Э4.7, §3.5 ТЗ: рендер страниц PDF в браузере через pdf.js. Прямая загрузка
 * PDF минует серверную растеризацию (конвертер только сканирует ClamAV и
 * считает страницы) — картинку каждой страницы строит клиент отсюда.
 *
 * Воркер pdf.js бандлится Vite локально (`?worker`), ничего с чужих CDN
 * (железное правило CLAUDE.md). Исходник грузим одним `fetch` в ArrayBuffer
 * и отдаём pdf.js как `data`: наш `/files/*` не поддерживает Range-запросы,
 * а pdf.js по URL пытается качать диапазонами.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";
import { warmChunk } from "../../shared/chunk-warmup.js";
import { errorFields, track } from "../../shared/telemetry.js";

/**
 * Сам pdf.js (~360 КБ) — отдельным куском, только когда на уроке есть
 * PDF-презентация: раньше он входил в кусок доски и качался в каждый урок.
 * Перед `import()` файлы докачиваются с повторами (`warmChunk`): оборванный
 * `import()` браузер запоминает до перезагрузки страницы. Неудачная загрузка
 * не кэшируется — следующий слайд попробует снова.
 */
let pdfjsModule: Promise<typeof import("pdfjs-dist")> | null = null;
function loadPdfjs(): Promise<typeof import("pdfjs-dist")> {
  pdfjsModule ??= warmChunk("pdfjs-dist/build/pdf.mjs")
    .then(() => import("pdfjs-dist"))
    .catch((err: unknown) => {
      pdfjsModule = null;
      throw err;
    });
  return pdfjsModule;
}

/** Одна презентация парсится один раз — миниатюры и полноразмерный слайд делят документ. */
const docCache = new Map<string, Promise<PDFDocumentProxy>>();

function loadPdf(url: string): Promise<PDFDocumentProxy> {
  let doc = docCache.get(url);
  if (!doc) {
    // В событие — только имя файла: подпись ссылки (`sig`) — пропуск к файлу.
    const file = url.split("?")[0]?.split("/").pop() ?? null;
    const started = Date.now();
    track("pdf_load_started", { file });
    // pdf.js качается параллельно с самим файлом, а не после него.
    const pdfjsReady = loadPdfjs();
    void pdfjsReady.catch(() => undefined);
    doc = (async () => {
      let stage = "fetch";
      let status: number | null = null;
      try {
        const res = await fetch(url);
        status = res.status;
        if (!res.ok) throw new Error(`PDF ${res.status}`);
        const buf = await res.arrayBuffer();
        stage = "pdfjs";
        const pdfjs = await pdfjsReady;
        // Воркер (1,3 МБ) — только при первом PDF, а не при каждом открытии доски.
        pdfjs.GlobalWorkerOptions.workerPort ??= new PdfWorker();
        stage = "parse";
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
        track("pdf_loaded", { file, durationMs: Date.now() - started, pages: pdf.numPages, bytes: buf.byteLength });
        return pdf;
      } catch (err) {
        track("pdf_load_failed", {
          file,
          stage,
          status,
          durationMs: Date.now() - started,
          online: navigator.onLine,
          ...errorFields(err),
        });
        throw err;
      }
    })();
    docCache.set(url, doc);
    void doc.catch(() => docCache.delete(url));
  }
  return doc;
}

/**
 * Рендер страниц — по 2 за раз. Лента миниатюр презентации на 40 страниц
 * иначе создаёт 40 canvas разом (всплеск памяти); pdf.js-воркер их всё равно
 * сериализует, так что очередь почти ничего не стоит.
 */
let active = 0;
const waiting: Array<() => void> = [];
function acquire(priority: boolean): Promise<void> {
  // Слайд на доске — вне очереди: в презентации на 353 страницы он ждал
  // за сотнями миниатюр ленты, и у ученика доска стояла без картинки
  // (урок 2026-12-11). Такой рендер один за раз, лимит памяти не страдает.
  if (priority) {
    active++;
    return Promise.resolve();
  }
  if (active < 2) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(resolve));
}
function release(): void {
  active--;
  // После внеочередного рендера активных могло быть больше двух.
  if (active >= 2) return;
  const next = waiting.shift();
  if (next) {
    active++;
    next();
  }
}

export type PdfPageSize = { width: number; height: number };

/** Размеры всех страниц (мировые единицы = pt при scale 1) — для раскладки страниц холста. */
export async function getPdfPageSizes(url: string): Promise<PdfPageSize[]> {
  const pdf = await loadPdf(url);
  const sizes: PdfPageSize[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    sizes.push({ width: Math.round(vp.width), height: Math.round(vp.height) });
  }
  return sizes;
}

/**
 * Э4.8: весь текст каждой страницы (без bbox — просто для полнотекстового
 * поиска по презентации). Только для `renderMode: "pdf"` (Э4.7): у этих
 * презентаций нет серверного текстового слоя (`pdftotext -bbox` там не
 * гоняется — см. `services/converter/src/convert.ts`), а pdf.js и так парсит
 * страницу целиком для рендера, так что второй раз лезть на сервер незачем.
 */
export async function getPdfPageTexts(url: string): Promise<string[]> {
  const pdf = await loadPdf(url);
  const texts: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    texts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  return texts;
}

/**
 * Рендерит одну страницу (0-based) в PNG data-URL шириной `targetWidthPx`.
 * Дальше эту картинку позиционирует/масштабирует тот же слой фона, что и
 * серверный PNG-слайд (`PageBackground`), — CSS-масштаб как у PNG@2x.
 */
export async function renderPdfPage(
  url: string,
  pageIndex: number,
  targetWidthPx: number,
  opts: { priority?: boolean } = {},
): Promise<string> {
  const pdf = await loadPdf(url);
  const page = await pdf.getPage(pageIndex + 1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.max(1, targetWidthPx / base.width) });

  await acquire(opts.priority ?? false);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2d context недоступен");

    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas.toDataURL("image/png");
  } finally {
    release();
  }
}
