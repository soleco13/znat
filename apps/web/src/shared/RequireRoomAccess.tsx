import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";

import { refreshAccessTokenDetailed, setGuestMode } from "./api-client.js";
import { useAuthStore } from "./auth-store.js";
import { useGuestSessionStore } from "@/features/guest/guest-session-store";
import { restoreGuestSession } from "@/features/guest/guest-api";
import { readJoinPath } from "@/features/room/rejoin-state";
import { LessonMessage } from "./ui/lesson-screen.js";

type Access = "checking" | "allowed" | "denied";

/** Пауза между попытками, пока сервер недоступен (деплой, обрыв сети). */
const RETRY_MS = 3000;

/**
 * Э12.6 — доступ к комнате урока для двух периметров: персонал с аккаунтом
 * (access-токен, восстанавливается через `/auth/refresh`) и гость-ученик
 * (httpOnly-кука, восстанавливается через `/guest/session`). При
 * перезагрузке страницы урока пробуем оба пути.
 */
export function RequireRoomAccess({ children }: { children: ReactNode }) {
  const { id } = useParams<{ id: string }>();
  const accessToken = useAuthStore((s) => s.accessToken);
  const guestSession = useGuestSessionStore((s) => s.session);

  const hasGuest = guestSession?.lessonId === id;
  // Гостевая сессия ИМЕННО этого урока — приоритетнее staff-сессии в том же
  // браузере (см. `use-room-identity.ts`): человек открыл ссылку ученика,
  // он тут ученик. `guestMode` в api-клиенте выставляем под выбранный путь,
  // чтобы staff-Bearer не «перебил» гостевую куку на сервере.
  const [access, setAccess] = useState<Access>(hasGuest ? "allowed" : "checking");
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1. Гостевая сессия ЭТОГО урока уже в сторе — человек тут ученик, точка.
      if (hasGuest) {
        setGuestMode(true);
        setAccess("allowed");
        return;
      }
      // 2. Уже есть staff-токен в памяти — он сотрудник (гостевую для этого
      //    урока мы бы поймали шагом 1). БЕЗ сетевых проб: `refreshAccessToken`
      //    меняет `accessToken` → эффект перезапустился бы по кругу.
      if (accessToken) {
        setGuestMode(false);
        setAccess("allowed");
        return;
      }
      // 3. Ни того, ни другого (перезагрузка / прямой переход по URL). Сперва
      //    пробуем восстановить гостя ЭТОГО урока — только потом staff-путь
      //    (иначе `refreshAccessToken` по staff-куке увёл бы гостя в staff).
      let restored = await restoreGuestSession();
      while (restored === "unavailable" && !cancelled) {
        setUnavailable(true);
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        if (cancelled) return;
        restored = await restoreGuestSession();
      }
      if (cancelled || restored === "unavailable") return;
      if (restored && restored.lessonId === id) {
        setAccess("allowed");
        return;
      }
      // `restoreGuestSession` мог поднять гостевую сессию ДРУГОГО урока — она
      // к этой комнате не относится, убираем, чтобы `useRoomIdentity` не
      // принял её за личность здесь.
      useGuestSessionStore.getState().clearSession();
      setGuestMode(false);
      // Сервер недоступен (деплой, обрыв сети) — ждём, а не показываем «нет доступа».
      let outcome = await refreshAccessTokenDetailed();
      while (outcome === "unavailable" && !cancelled) {
        setUnavailable(true);
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        if (cancelled) return;
        outcome = await refreshAccessTokenDetailed();
      }
      if (cancelled) return;
      setAccess(outcome === "ok" ? "allowed" : "denied");
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, hasGuest, id]);

  if (access === "checking")
    return <LessonMessage loading text={unavailable ? "Сервер не отвечает, пробуем ещё раз…" : "Открываем урок…"} />;

  if (access === "denied") {
    const joinPath = readJoinPath(id);
    return (
      <LessonMessage
        title="Нужно войти заново"
        text={joinPath ? "Прошлый вход уже не действует." : "Прошлый вход уже не действует. Откройте ссылку на урок ещё раз."}
        action={joinPath ? { label: "Войти", onClick: () => window.location.assign(joinPath) } : undefined}
        aside={
          <Link to="/login" state={{ from: `/lessons/${id}/room` }} className="le-link">
            Я учитель
          </Link>
        }
      />
    );
  }

  return <>{children}</>;
}
