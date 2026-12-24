/**
 * Почему устройство не открылось и как снова попросить доступ — у каждого
 * браузера по-своему. Без React: этим пользуются и экран входа, и урок.
 */

export type MediaKind = "mic" | "cam";
export type AccessFailure =
  /** Запрос закрыли крестиком — можно спросить ещё раз. */
  | "dismissed"
  /** Запретили сайту. */
  | "denied"
  /** Браузеру не даёт сама система (macOS, Windows). */
  | "system"
  | "missing"
  | "busy"
  | "failed";

export function classifyFailure(err: unknown): AccessFailure {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  const message = err instanceof Error || err instanceof DOMException ? err.message : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    if (/system/i.test(message)) return "system";
    return /dismissed/i.test(message) ? "dismissed" : "denied";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "missing";
  if (name === "NotReadableError" || name === "AbortError") return "busy";
  return "failed";
}

export type BrowserName = "chromium" | "firefox" | "safari";
export interface BrowserEnv {
  browser: BrowserName;
  os: "ios" | "android" | "mac" | "windows" | "other";
  phone: boolean;
  /** Кнопка доступа, которую рисует сам браузер (`<usermedia>`, Chrome и Edge с 151). */
  element: boolean;
}

export function readEnv(ua: string, touchPoints: number, element: boolean): BrowserEnv {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  const os = ios ? "ios" : /Android/.test(ua) ? "android" : /Macintosh/.test(ua) ? "mac" : /Windows/.test(ua) ? "windows" : "other";
  // На iPhone все браузеры — Safari внутри.
  const browser: BrowserName = ios ? "safari" : /Firefox\//.test(ua) ? "firefox" : /Chrom(e|ium)\//.test(ua) ? "chromium" : "safari";
  return { browser, os, phone: ios || os === "android", element };
}

let cached: BrowserEnv | null = null;
export function browserEnv(): BrowserEnv {
  cached ??= readEnv(navigator.userAgent, navigator.maxTouchPoints, "HTMLUserMediaElement" in window);
  return cached;
}

export type AccessRoute =
  /** Обычный запрос браузера сработает. */
  | "ask"
  /** Кнопка самого браузера: спрашивает и после запрета. */
  | "element"
  /** Safari спрашивает снова после обновления страницы. */
  | "reload"
  /** Спросить больше нельзя — показываем, где включить. */
  | "show";

export function accessRoute(failure: AccessFailure, env: BrowserEnv, reloaded: boolean): AccessRoute {
  if (failure === "system") return "show";
  if (failure !== "denied") return "ask";
  if (env.element) return "element";
  return env.browser === "safari" && !reloaded ? "reload" : "show";
}

/** Страницу уже обновляли — второй раз Safari не спросит. */
export function pageWasReloaded(): boolean {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  return nav?.type === "reload";
}

const PERMISSION: Record<MediaKind, string> = { mic: "microphone", cam: "camera" };

export async function permissionStatus(kind: MediaKind): Promise<PermissionStatus | null> {
  try {
    return (await navigator.permissions?.query({ name: PERMISSION[kind] as PermissionName })) ?? null;
  } catch {
    return null;
  }
}

/** Страница открыта внутри мессенджера или соцсети, а не в браузере. */
export function isEmbedded(ua: string, telegram: boolean): boolean {
  if (telegram || /Telegram|Instagram|FBAN|FBAV|FB_IAB|VKAndroidApp|vkclient|WhatsApp|; wv\)/i.test(ua)) return true;
  // Окно приложения на iPhone: движок Safari без слова «Safari».
  return /iPhone|iPad/.test(ua) && !/Safari\//.test(ua);
}

export function openedInsideApp(): boolean {
  return isEmbedded(navigator.userAgent, "TelegramWebviewProxy" in window || "TelegramWebview" in window);
}

/** Android: та же страница в Chrome. */
export function chromeIntentUrl(href: string): string {
  const url = new URL(href);
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.replace(":", "")};package=com.android.chrome;end`;
}
