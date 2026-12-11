import type { MeResponse } from "@school/shared";
import { useAuthStore } from "./auth-store.js";
import { isGuestMode, setGuestModeFlag } from "./guest-mode.js";
import { clientSessionId } from "./telemetry.js";

const API_BASE = "/api/v1";

/**
 * Заголовки корреляции: сессия вкладки и id запроса. Сервер пишет их в каждую
 * строку лога и возвращает X-Request-Id — по нему находится строка ошибки.
 */
function correlationHeaders(headers: Headers): Headers {
  headers.set("X-Client-Session", clientSessionId);
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) headers.set("X-Request-Id", crypto.randomUUID());
  return headers;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Э12.6 — режим гостя-ученика: аккаунта и refresh-токена нет, личность
 * держится httpOnly-кукой `guest_session`. В этом режиме:
 *  - НЕ шлём `Authorization: Bearer` даже если в этой вкладке остался
 *    staff-access-токен (иначе сервер по Bearer сделал бы staff-actor —
 *    `plugins/lesson-access.ts` отдаёт Bearer безусловный приоритет над
 *    гостевой кукой — и ученик оказался бы «сотрудником»);
 *  - на 401 не пытаемся обновить персональный access-токен (`/auth/refresh`
 *    гостю всегда вернёт 401 и зря дёрнет `clearAuth`).
 * Взводится при восстановлении/входе гостевой сессии, снимается при выходе
 * из урока и при заходе сотрудником (`RequireRoomAccess`).
 */
export function setGuestMode(on: boolean): void {
  setGuestModeFlag(on);
}

/**
 * Сколько ждать ответа API. Без предела запрос на «зависшей» мобильной сети
 * или при недоступном Redis на сервере не завершался никогда: вход в урок
 * висел на «Подключаем звук и видео…» без кнопки «Повторить». Загрузки файлов
 * (`FormData`) не ограничиваем — большой файл на медленной сети идёт дольше.
 */
const REQUEST_TIMEOUT_MS = 30_000;

/** Таймаут запроса: сервер не ответил за `REQUEST_TIMEOUT_MS`. */
export const TIMEOUT_ERROR_CODE = "timeout";

export type RefreshOutcome = "ok" | "unauthorized" | "unavailable";

let refreshInFlight: Promise<RefreshOutcome> | null = null;

async function requestRefresh(): Promise<RefreshOutcome> {
  // Таймаут и разбор тела — внутри try: зависший или оборванный ответ раньше
  // ронял промис, и экраны «Проверяем вход/доступ…» висели навсегда.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: correlationHeaders(new Headers()),
      signal: controller.signal,
    });
    // Выходим только когда сервер точно сказал «сессии нет». 502 во время
    // деплоя, 429 или обрыв сети раньше тоже стирали вход — учителя
    // выбрасывало на страницу логина посреди урока.
    if (res.status === 401 || res.status === 403) {
      useAuthStore.getState().clearAuth();
      return "unauthorized";
    }
    if (!res.ok) return "unavailable";
    const data = (await res.json()) as { accessToken: string; user: MeResponse };
    useAuthStore.getState().setAuth(data.accessToken, data.user);
    return "ok";
  } catch {
    return "unavailable";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Обновление access-токена с учётом других вкладок: refresh-кука у них
 * общая, и одновременная ротация одним токеном выглядела для сервера как
 * кража. Web Locks выстраивает вкладки в очередь — следующая идёт уже с
 * новой кукой.
 */
export async function refreshAccessTokenDetailed(): Promise<RefreshOutcome> {
  if (!refreshInFlight) {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    const run: Promise<RefreshOutcome> = (
      locks ? locks.request("auth-refresh", requestRefresh).then((outcome) => outcome) : requestRefresh()
    ).catch((): RefreshOutcome => "unavailable");
    refreshInFlight = run.finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export async function refreshAccessToken(): Promise<boolean> {
  return (await refreshAccessTokenDetailed()) === "ok";
}

/**
 * Вошёл ли человек в этом браузере: токен в памяти вкладки или живая
 * refresh-кука. Для публичных страниц (вход, ссылка на урок), которые иначе
 * просили бы войти заново при каждой новой вкладке. Сбой сети — «не вошёл»:
 * страница покажет обычную форму, а не зависнет.
 */
export async function hasStaffSession(): Promise<boolean> {
  if (useAuthStore.getState().accessToken) return true;
  return (await refreshAccessTokenDetailed()) === "ok";
}

/** Запас до истечения, при котором токен уже считаем протухшим — переподключение не должно улететь с токеном, истекающим в пути. */
const TOKEN_EXPIRY_MARGIN_MS = 30_000;

function isExpiring(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    return !payload.exp || payload.exp * 1000 - Date.now() < TOKEN_EXPIRY_MARGIN_MS;
  } catch {
    return true;
  }
}

/**
 * Access-токен для долгоживущих WS (комната, доска): живёт ~15 минут, и
 * переподключение после обрыва или перезапуска сервера с токеном из памяти
 * отвергалось — учитель не мог вернуться в урок без перезагрузки страницы.
 */
export async function getFreshAccessToken(): Promise<string | null> {
  const token = useAuthStore.getState().accessToken;
  if (token && !isExpiring(token)) return token;
  await refreshAccessToken();
  return useAuthStore.getState().accessToken;
}

/**
 * Текст ошибки для человека. Сервер на 500 пишет «Internal server error», на
 * ошибки разбора запроса — технический текст Fastify/Zod, прокси на 502 —
 * «Bad Gateway»; всё это показывалось учителю как есть (UX-аудит 2026-10-13).
 * Понятные русские сообщения сервера (AppError с кодом) не трогаем.
 */
function humanMessage(status: number, code: string, message: string): string {
  if (status >= 500) return "Сервер не смог выполнить действие — попробуйте ещё раз через минуту";
  if (code === "request_error" || code === "unknown_error") return "Не удалось выполнить действие — обновите страницу и попробуйте ещё раз";
  // У ответа без текста (400 схемы, HTTP/2 без statusText) раньше получалась
  // пустая строка — форма молча не реагировала (вход 2026-12-11).
  if (!message.trim()) {
    return code === "validation_error" ? "Проверьте введённые данные" : "Не удалось выполнить действие — попробуйте ещё раз";
  }
  return message;
}

/**
 * Загрузка файла с прогрессом отправки (полоса «Загрузка» у презентаций).
 * `fetch` не отдаёт прогресс отправки тела — поэтому XHR; авторизация,
 * обновление токена на 401 и разбор ошибок — как у `apiFetch`.
 */
export function apiUpload<T>(
  path: string,
  form: FormData,
  { onProgress, signal }: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
  _retry = true,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}${path}`);
    xhr.withCredentials = true;
    const accessToken = isGuestMode() ? null : useAuthStore.getState().accessToken;
    correlationHeaders(new Headers()).forEach((value, key) => xhr.setRequestHeader(key, value));
    if (accessToken) xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(e.loaded / e.total);
    };
    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    xhr.onabort = () => reject(new DOMException("Загрузка отменена", "AbortError"));
    xhr.onerror = () => reject(new ApiError(0, "network_error", "Нет связи с сервером — проверьте интернет"));
    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      if (xhr.status === 401 && _retry && !isGuestMode()) {
        void refreshAccessToken().then((ok) =>
          ok
            ? apiUpload<T>(path, form, { onProgress, signal }, false).then(resolve, reject)
            : reject(new ApiError(401, "unauthorized", "Сессия истекла — войдите снова")),
        );
        return;
      }
      type Body = { error?: string; message?: string };
      const body = ((): Body | null => {
        try {
          return xhr.responseText ? (JSON.parse(xhr.responseText) as Body) : null;
        } catch {
          return null;
        }
      })();
      if (xhr.status < 200 || xhr.status >= 300) {
        const code = body?.error ?? "unknown_error";
        reject(new ApiError(xhr.status, code, humanMessage(xhr.status, code, body?.message ?? xhr.statusText)));
        return;
      }
      resolve(body as T);
    };
    xhr.send(form);
  });
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  _retry = true,
): Promise<T> {
  const accessToken = isGuestMode() ? null : useAuthStore.getState().accessToken;
  const headers = correlationHeaders(new Headers(options.headers));
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const controller = new AbortController();
  const outer = options.signal;
  const onOuterAbort = () => controller.abort(outer?.reason);
  if (outer?.aborted) controller.abort(outer.reason);
  else outer?.addEventListener("abort", onOuterAbort, { once: true });
  let timedOut = false;
  const timer =
    options.body instanceof FormData
      ? null
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: "include",
      signal: controller.signal,
    });

    if (res.status === 401 && _retry && !isGuestMode()) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        return await apiFetch<T>(path, options, false);
      }
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: "unknown_error", message: res.statusText }));
      const code: string = body.error ?? "unknown_error";
      throw new ApiError(res.status, code, humanMessage(res.status, code, body.message ?? res.statusText));
    }

    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } catch (err) {
    if (timedOut) throw new ApiError(0, TIMEOUT_ERROR_CODE, "Сервер не отвечает — проверьте интернет");
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    outer?.removeEventListener("abort", onOuterAbort);
  }
}
