import { useEffect, useLayoutEffect, useState } from "react";

/**
 * Размеры экрана урока на телефоне в горизонтальном положении. Всё, что
 * зависит от высоты, считается здесь, а не медиазапросами по файлам: и камеры,
 * и кнопки, и отступы доски под камеры берут одни и те же числа.
 */

const CAM_GAP = 6;
/** Отступ окон камер от края рабочей области. */
export const CAM_INSET = 8;
/** Кружок «свернуть» справа от камер. */
export const CAM_TOGGLE = 28;

export interface FloatingCams {
  camW: number;
  camH: number;
  /** Угол рабочей области, занятый камерами (с отступами). */
  w: number;
  h: number;
}

/** Окна камер 4:3: 22 % высоты экрана, от 56 до 92 px; свёрнутые — 42 px. */
export function floatingCams(viewportH: number, count: number, collapsed: boolean): FloatingCams {
  if (count === 0) return { camW: 0, camH: 0, w: 0, h: 0 };
  const camH = collapsed ? 42 : Math.round(Math.min(92, Math.max(56, viewportH * 0.22)));
  const camW = Math.round((camH * 4) / 3);
  return {
    camW,
    camH,
    w: CAM_INSET + count * camW + count * CAM_GAP + CAM_TOGGLE + CAM_INSET,
    h: CAM_INSET + camH + CAM_INSET,
  };
}

const BTN_MAX = 48;
/** Меньше пальцем не попасть (рекомендации Apple). */
const BTN_MIN = 44;
const GAP_MAX = 8;
const GAP_MIN = 4;

/** Колонка кнопок: сначала сжимаются зазоры, потом кнопки, потом — вторая колонка. */
export function railLayout(height: number, count: number): { btn: number; gap: number; rows: number; cols: number } {
  const n = Math.max(1, count);
  const maxRows = Math.max(1, Math.floor((height + GAP_MIN) / (BTN_MIN + GAP_MIN)));
  const cols = Math.ceil(n / maxRows);
  const rows = Math.ceil(n / cols);
  const btn = Math.min(BTN_MAX, Math.floor((height - (rows - 1) * GAP_MIN) / rows));
  const gap = rows > 1 ? Math.min(GAP_MAX, Math.floor((height - rows * btn) / (rows - 1))) : GAP_MAX;
  return { btn: Math.max(BTN_MIN, btn), gap: Math.max(GAP_MIN, gap), rows, cols };
}

/** Видимая высота страницы: меняется с поворотом и с панелями браузера. */
export function useViewportHeight(): number {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    const update = () => setH(window.innerHeight);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return h;
}

/** Внутренняя высота и полная ширина колонки кнопок — уже за вычетом вырезов экрана. */
export function useRailBox(el: HTMLElement | null): { height: number; width: number } {
  const [box, setBox] = useState({ height: 0, width: 0 });
  useLayoutEffect(() => {
    if (!el) return;
    const update = () => {
      if (!el.isConnected) return;
      const s = getComputedStyle(el);
      const height = el.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      const width = el.offsetWidth;
      setBox((b) => (b.height === height && b.width === width ? b : { height, width }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return box;
}
