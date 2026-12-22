import { create } from "zustand";

/**
 * Тема приложения: «Авто» — как в системе, или выбранная руками. Выбор помнит
 * это устройство: тему надо знать до входа и до первой отрисовки (её ставит
 * `public/theme.js`). ИСКЛЮЧЕНИЕ из правила «без localStorage» (CLAUDE.md) —
 * решение владельца 2026-12-22; хранится одно слово.
 */
export type ThemeMode = "auto" | "dark" | "light";

const KEY = "matis.theme";
/** Страницы, которые снимает запись урока: кадр не должен зависеть от темы. */
const ALWAYS_LIGHT = /^\/(egress|recording-replay)(\/|$)/;
const system = window.matchMedia("(prefers-color-scheme: dark)");

function load(): ThemeMode {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "dark" || v === "light" ? v : "auto";
  } catch {
    return "auto";
  }
}

export const useThemeMode = create<{ mode: ThemeMode }>(() => ({ mode: load() }));

const mirrors = new Set<HTMLElement>();

function paint() {
  const { mode } = useThemeMode.getState();
  const dark = (mode === "dark" || (mode === "auto" && system.matches)) && !ALWAYS_LIGHT.test(window.location.pathname);
  for (const root of [document.documentElement, ...mirrors]) root.classList.toggle("dark", dark);
}

/** Плавно и без нагрузки: браузер сам растворяет старый кадр в новом. Не умеет — сразу. */
function repaint() {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (calm || document.hidden || typeof document.startViewTransition !== "function") return paint();
  const transition = document.startViewTransition(paint);
  // Прервали (сменили тему ещё раз) — новая тема уже стоит.
  transition.ready.catch(() => undefined);
  transition.finished.catch(() => undefined);
}

export function setThemeMode(mode: ThemeMode): void {
  if (useThemeMode.getState().mode === mode) return;
  useThemeMode.setState({ mode });
  try {
    if (mode === "auto") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, mode);
  } catch {
    // Нет хранилища — тема до закрытия страницы.
  }
  repaint();
}

/** Окно «картинка в картинке» — отдельный документ: держим его в той же теме. Возвращает отмену. */
export function mirrorTheme(root: HTMLElement): () => void {
  mirrors.add(root);
  paint();
  return () => mirrors.delete(root);
}

paint();
system.addEventListener("change", repaint);
// Сменили в соседней вкладке.
window.addEventListener("storage", (e) => {
  if (e.key !== KEY && e.key !== null) return;
  useThemeMode.setState({ mode: load() });
  repaint();
});
