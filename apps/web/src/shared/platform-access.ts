import { useEffect, useState } from "react";

import { ApiError, apiFetch } from "./api-client.js";
import { useAuthStore } from "./auth-store.js";

/**
 * Есть ли у вошедшего доступ к разделу «Платформа» (супер-админ). Сервер —
 * единственный судья (`/platform/access`); ответ кешируется на пользователя,
 * чтобы меню не дёргало запрос на каждом переходе, а после смены аккаунта
 * спрашивало заново.
 */
let cached: { userId: string; ok: Promise<boolean | null> } | null = null;

export function usePlatformAccess(enabled: boolean): boolean {
  return usePlatformAnswer(enabled) === true;
}

/** Ответ сервера: true — можно, false — нельзя, null — ещё не знаем. */
export function usePlatformAnswer(enabled: boolean): boolean | null {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    setOk(null);
    if (!enabled || !userId) return;
    if (cached?.userId !== userId) {
      cached = {
        userId,
        ok: apiFetch<{ ok: boolean }>("/platform/access").then(
          (r) => r.ok,
          // Отказ сервера — это «нет доступа», обрыв связи — «не знаем»: по нему никого не уводим со страницы.
          (e: unknown) => (e instanceof ApiError && e.status === 403 ? false : null),
        ),
      };
    }
    let alive = true;
    void cached.ok.then((v) => alive && setOk(v));
    return () => {
      alive = false;
    };
  }, [enabled, userId]);
  return enabled ? ok : null;
}
