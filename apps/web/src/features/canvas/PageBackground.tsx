import { useEffect, useRef, useState } from "react";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { renderPdfPage } from "./pdf.js";
import { errorFields, track } from "../../shared/telemetry.js";

/**
 * Э3.7, §3.3 ТЗ: "шаблон (клетка, линейка, координатная плоскость, нотный
 * стан)". Э4.6 добавляет `"image"` — фон-страница это отрендеренный слайд
 * импортированной презентации (`PageBackground` получает его в пропе `slide`).
 */
export type BackgroundKind = "blank" | "grid" | "lined" | "coordinate" | "staff" | "image";

/**
 * Фон импортированного слайда. Хранится в `PageMeta.slide` (Board.tsx).
 * Э4.6: `imageUrl`/`thumbUrl` — серверный PNG-слайд. Э4.7: `pdfUrl` — исходный
 * PDF, страницу рендерит pdf.js в браузере (тогда `imageUrl`/`thumbUrl` пусты).
 */
export type SlidePageRef = {
  deckId: string;
  index: number;
  width: number;
  height: number;
  imageUrl?: string;
  thumbUrl?: string;
  pdfUrl?: string;
};

/** Ширина рендера PDF-страницы в пикселях (≈PNG@2x для слайда шириной SLIDE_WORLD_WIDTH). */
const PDF_SLIDE_RENDER_WIDTH_PX = 1600;
const PDF_THUMB_RENDER_WIDTH_PX = 200;

/** Миниатюра слайда для ленты (Э4.6): серверный JPEG либо pdf.js-рендер (Э4.7). */
/** `fill` — по ширине колонки слайдов (лента справа на доске); иначе высота 64px. */
export function SlideThumb({ slide, alt, fill = false }: { slide: SlidePageRef; alt: string; fill?: boolean }) {
  const [src, setSrc] = useState<string | undefined>(slide.thumbUrl);
  // PDF-миниатюра рисуется, только когда видна в ленте (с запасом): раньше
  // лента на 353 страницы заказывала все 353 рендера сразу при входе.
  const placeholderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible || slide.thumbUrl || !slide.pdfUrl) return;
    const el = placeholderRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: "400px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, slide.thumbUrl, slide.pdfUrl, src]);

  useEffect(() => {
    if (slide.thumbUrl) {
      setSrc(slide.thumbUrl);
      return;
    }
    if (!slide.pdfUrl || !visible) return;
    let alive = true;
    renderPdfPage(slide.pdfUrl, slide.index, PDF_THUMB_RENDER_WIDTH_PX)
      .then((url) => alive && setSrc(url))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [slide.thumbUrl, slide.pdfUrl, slide.index, visible]);

  if (!src) return <div ref={placeholderRef} className={fill ? "aspect-[4/3] w-full bg-surface-3" : "h-16 w-24 bg-surface-3"} />;
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className={fill ? "block h-auto w-full" : "h-16 w-auto"}
      draggable={false}
    />
  );
}

/**
 * Картинка слайда для показа: серверный PNG отдаётся сразу, PDF-страница
 * (Э4.7) рендерится pdf.js в PNG data-URL. `undefined`, пока PDF рендерится.
 */
export function useSlideImage(slide?: SlidePageRef | null): string | undefined {
  const [src, setSrc] = useState<string | undefined>(slide?.imageUrl);
  const imageUrl = slide?.imageUrl;
  const pdfUrl = slide?.pdfUrl;
  const pageIndex = slide?.index;

  useEffect(() => {
    if (imageUrl) {
      setSrc(imageUrl);
      return;
    }
    if (!pdfUrl || pageIndex == null) {
      setSrc(undefined);
      return;
    }
    let alive = true;
    setSrc(undefined);
    const started = Date.now();
    renderPdfPage(pdfUrl, pageIndex, PDF_SLIDE_RENDER_WIDTH_PX, { priority: true })
      .then((url) => alive && setSrc(url))
      .catch((err: unknown) => {
        // Раньше молча оставалась пустая доска — теперь видно в журнале.
        track("pdf_render_failed", { page: pageIndex, durationMs: Date.now() - started, ...errorFields(err) });
        if (alive) setSrc(undefined);
      });
    return () => {
      alive = false;
    };
  }, [imageUrl, pdfUrl, pageIndex]);

  return src;
}

/** Только выбираемые учителем вручную шаблоны — `"image"` ставится импортом слайдов, не из селектора. */
export const BACKGROUND_KIND_LABELS: Record<Exclude<BackgroundKind, "image">, string> = {
  blank: "Пусто",
  grid: "Клетка",
  lined: "Линейка",
  coordinate: "Координатная плоскость",
  staff: "Нотный стан",
};

/** Шаг клетки/линейки в мировых координатах Excalidraw (px при zoom = 1). */
const CELL = 32;
const STAFF_PERIOD = 160;
const STAFF_LINE_GAP = 13;

/**
 * Ширина слайда в мировых координатах холста (Э4.6). Слайд «приколот» к
 * мировому прямоугольнику от (0, 0) — одинаковому у всех участников, поэтому
 * рисование поверх слайда синхронизируется теми же координатами, что и
 * элементы страницы. Высота — из пропорций конкретного слайда.
 */
const SLIDE_WORLD_WIDTH = 1000;

const GRID_IMAGE =
  "linear-gradient(to right, #d8dde3 1px, transparent 1px)," +
  "linear-gradient(to bottom, #d8dde3 1px, transparent 1px)";
const LINED_IMAGE = "linear-gradient(to bottom, #c7d2e0 1px, transparent 1px)";

function staffImage(): string {
  const stops: string[] = [];
  for (let i = 0; i < 5; i++) {
    const y = i * STAFF_LINE_GAP;
    stops.push(`transparent ${y}px`, `#333 ${y}px`, `#333 ${y + 1}px`, `transparent ${y + 1}px`);
  }
  return `repeating-linear-gradient(to bottom, ${stops.join(", ")}, transparent ${STAFF_PERIOD}px)`;
}

function patternFor(kind: BackgroundKind): { backgroundImage?: string; sizeWorld: [number, number] } {
  switch (kind) {
    case "grid":
      return { backgroundImage: GRID_IMAGE, sizeWorld: [CELL, CELL] };
    case "lined":
      return { backgroundImage: LINED_IMAGE, sizeWorld: [CELL, CELL] };
    case "coordinate":
      return { backgroundImage: GRID_IMAGE, sizeWorld: [CELL, CELL] };
    case "staff":
      return { backgroundImage: staffImage(), sizeWorld: [CELL, STAFF_PERIOD] };
    case "image":
    case "blank":
    default:
      return { sizeWorld: [CELL, CELL] };
  }
}

/**
 * Слой фона страницы (Э3.7, §3.3/§4.3 ТЗ: "Фон под элементами, не
 * выделяется"). Сознательно НЕ элемент Excalidraw (даже залоченный
 * элемент технически остаётся выделяемым/снимаемым с замка через штатный
 * UI Excalidraw — "правый клик → открепить"), а обычный DOM-слой ПОД
 * канвасом. У `Board.tsx` канвас прозрачный (`viewBackgroundColor:
 * "transparent"`), чтобы этот слой было видно. При таком подходе у фона в
 * принципе нет пути выделения/перемещения/удаления через интерфейс
 * Excalidraw — не потому что что-то запрещено, а потому что это просто не
 * элемент сцены.
 *
 * Паттерн/слайд обязан панорамироваться/масштабироваться СИНХРОННО с
 * холстом Excalidraw, иначе на глаз "плывёт" при скролле. Формула ниже —
 * точное совпадение с внутренним преобразованием координат самого
 * Excalidraw (`sceneCoordsToViewportCoords()` в бандле пакета):
 * `screenX = (sceneX + scrollX) * zoom + offsetLeft`. `offsetLeft`/`offsetTop`
 * опущены — слой позиционируется как sibling канваса с тем же bounding box.
 */
export function PageBackground({
  api,
  kind,
  slide,
}: {
  api: ExcalidrawImperativeAPI | null;
  kind: BackgroundKind;
  slide?: SlidePageRef | null;
}) {
  const patternRef = useRef<HTMLDivElement>(null);
  const axisXRef = useRef<HTMLDivElement>(null);
  const axisYRef = useRef<HTMLDivElement>(null);
  const slideRef = useRef<HTMLCanvasElement>(null);

  const slideSrc = useSlideImage(slide);
  const slideAspect = slide && slide.width > 0 ? slide.height / slide.width : 0.75;

  useEffect(() => {
    if (!api) return;

    const { sizeWorld } = patternFor(kind);
    const slideWorldW = SLIDE_WORLD_WIDTH;
    const slideWorldH = SLIDE_WORLD_WIDTH * slideAspect;

    const applyTransform = (scrollX: number, scrollY: number, zoomValue: number) => {
      if (patternRef.current) {
        patternRef.current.style.backgroundSize = `${sizeWorld[0] * zoomValue}px ${sizeWorld[1] * zoomValue}px`;
        patternRef.current.style.backgroundPosition = `${scrollX * zoomValue}px ${scrollY * zoomValue}px`;
      }
      // Оси координатной плоскости — не повторяющийся паттерн, а линии
      // через мировую точку (0, 0), позиционируются напрямую.
      if (axisYRef.current) axisYRef.current.style.top = `${scrollY * zoomValue}px`;
      if (axisXRef.current) axisXRef.current.style.left = `${scrollX * zoomValue}px`;
      // Слайд (Э4.6) — мировой прямоугольник от (0, 0), та же формула.
      // Рисуется на холсте размером с окно и только видимым куском: раньше
      // это был <img> шириной 1000×zoom px (на 3000% — 30 000 px, на
      // телефоне ×DPR ещё втрое), и мобильный GPU рисовал такую страницу
      // искажённой — штрихи поверх неё «съезжали» (2026-12-11).
      last = { scrollX, scrollY, zoomValue };
      drawSlide();
    };

    let last = { scrollX: 0, scrollY: 0, zoomValue: 1 };
    let image: HTMLImageElement | null = null;
    const drawSlide = () => {
      const canvas = slideRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      const pxW = Math.max(1, Math.round(cssW * dpr));
      const pxH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== pxW) canvas.width = pxW;
      if (canvas.height !== pxH) canvas.height = pxH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pxW, pxH);
      if (!image || !image.naturalWidth) return;
      const { scrollX, scrollY, zoomValue } = last;
      // Прямоугольник слайда в CSS-пикселях окна.
      const left = scrollX * zoomValue;
      const top = scrollY * zoomValue;
      const width = slideWorldW * zoomValue;
      const height = slideWorldH * zoomValue;
      // Видимая часть — пересечение с окном.
      const x0 = Math.max(0, left);
      const y0 = Math.max(0, top);
      const x1 = Math.min(cssW, left + width);
      const y1 = Math.min(cssH, top + height);
      ctx.scale(dpr, dpr);
      // Рамка слайда (раньше — box-shadow у <img>).
      ctx.fillStyle = "#d8dde3";
      ctx.fillRect(left - 1, top - 1, width + 2, height + 2);
      if (x1 <= x0 || y1 <= y0) return;
      ctx.fillStyle = "#fff";
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      const kx = image.naturalWidth / width;
      const ky = image.naturalHeight / height;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, (x0 - left) * kx, (y0 - top) * ky, (x1 - x0) * kx, (y1 - y0) * ky, x0, y0, x1 - x0, y1 - y0);
    };

    if (kind === "image" && slideSrc) {
      image = new Image();
      image.decoding = "async";
      image.onload = drawSlide;
      image.src = slideSrc;
    }

    const state = api.getAppState();
    applyTransform(state.scrollX, state.scrollY, state.zoom.value);

    // Размер окна доски меняется (поворот телефона, панель) — перерисовать.
    const resize = slideRef.current ? new ResizeObserver(drawSlide) : null;
    if (resize && slideRef.current) resize.observe(slideRef.current);
    const unsubscribe = api.onScrollChange((scrollX, scrollY, zoom) => applyTransform(scrollX, scrollY, zoom.value));
    return () => {
      unsubscribe();
      resize?.disconnect();
      if (image) image.onload = null;
    };
    // slideSrc — чтобы нарисовать слайд сразу, как pdf.js дорендерил страницу.
  }, [api, kind, slideAspect, slideSrc]);

  const { backgroundImage } = patternFor(kind);

  return (
    // Справа — место под колонку слайдов (`--slide-rail-reserve`, Board.css).
    <div style={{ position: "absolute", top: 0, left: 0, bottom: 0, right: "var(--slide-rail-reserve, 0px)", zIndex: 0, overflow: "hidden", pointerEvents: "none" }}>
      <div ref={patternRef} style={{ position: "absolute", inset: 0, backgroundImage }} />
      {kind === "image" && slide && slideSrc && (
        <canvas ref={slideRef} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      )}
      {kind === "coordinate" && (
        <>
          <div ref={axisYRef} style={{ position: "absolute", left: 0, right: 0, height: 2, background: "#8892a0" }} />
          <div ref={axisXRef} style={{ position: "absolute", top: 0, bottom: 0, width: 2, background: "#8892a0" }} />
        </>
      )}
    </div>
  );
}
