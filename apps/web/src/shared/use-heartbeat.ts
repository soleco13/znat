import { useEffect } from "react";

import { apiFetch } from "./api-client.js";
import { useAuthStore } from "./auth-store.js";

const EVERY_MS = 60_000;

/** Пока кабинет открыт и виден, раз в минуту говорит серверу «я в сети». */
export function useHeartbeat(): void {
  const signedIn = useAuthStore((s) => Boolean(s.user));
  useEffect(() => {
    if (!signedIn) return;
    const ping = () => {
      if (!document.hidden) void apiFetch("/auth/ping").catch(() => undefined);
    };
    ping();
    const t = window.setInterval(ping, EVERY_MS);
    document.addEventListener("visibilitychange", ping);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", ping);
    };
  }, [signedIn]);
}
