import { useEffect, useRef } from "react";

import { accessRoute, browserEnv, pageWasReloaded, type AccessFailure, type AccessRoute, type MediaKind } from "./access.js";

/** Кнопка, которую рисует сам браузер. В типах TypeScript её пока нет. */
type UserMediaElement = HTMLElement & {
  stream?: MediaStream | null;
  error?: DOMException | null;
  setConstraints?: (constraints: MediaStreamConstraints) => void;
};

const NAME = { mic: "микрофон", cam: "камеру" } as const;

export const routeNow = (failure: AccessFailure): AccessRoute => accessRoute(failure, browserEnv(), pageWasReloaded());

export function accessLabel(kinds: readonly MediaKind[], failure: AccessFailure): string {
  if (routeNow(failure) === "show") return "Показать, где";
  return kinds.length > 1 ? "Разрешить" : `Разрешить ${NAME[kinds[0] ?? "mic"]}`;
}

/** Что произойдёт по нажатию — одной строкой под заголовком. */
export function accessHint(failure: AccessFailure): string {
  const route = routeNow(failure);
  if (route === "reload") return "Обновим страницу, и браузер спросит снова";
  if (route === "show") return "Покажем, где включить";
  return "Браузер спросит ещё раз";
}

/**
 * Снова попросить доступ — тем способом, который работает в этом браузере.
 * После запрета обычный запрос Chrome уже не покажет, поэтому там стоит
 * `<usermedia>`: на неё должен нажать сам человек, нажать из кода нельзя.
 */
export function AccessButton({
  kinds,
  failure,
  label,
  className,
  onAsk,
  onGranted,
  onFailure,
  onReload,
  onShow,
}: {
  kinds: readonly MediaKind[];
  failure: AccessFailure;
  label?: string;
  className?: string;
  /** Обычный запрос: вызывающий сам открывает устройство. */
  onAsk: () => void;
  onGranted: () => void;
  onFailure: (err: unknown) => void;
  onReload: () => void;
  onShow: () => void;
}) {
  const route = routeNow(failure);
  const hostRef = useRef<HTMLSpanElement>(null);
  const handlers = useRef({ onGranted, onFailure });
  handlers.current = { onGranted, onFailure };
  const key = kinds.join();
  useEffect(() => {
    const host = hostRef.current;
    if (route !== "element" || !host) return;
    const el = document.createElement("usermedia") as UserMediaElement;
    try {
      el.setConstraints?.({ ...(key.includes("mic") ? { audio: {} } : {}), ...(key.includes("cam") ? { video: {} } : {}) });
    } catch {
      /* без уточнений браузер спросит про оба устройства */
    }
    const onStream = () => {
      // Доступ есть; само устройство урок откроет своим обычным путём.
      el.stream?.getTracks().forEach((t) => t.stop());
      handlers.current.onGranted();
    };
    const onError = () => {
      const err = el.error;
      // Закрыл окно браузера — кнопка остаётся на месте, говорить не о чем.
      if (err && err.name !== "NotAllowedError") handlers.current.onFailure(err);
      else if (err && /system/i.test(err.message)) handlers.current.onFailure(err);
    };
    el.addEventListener("stream", onStream);
    el.addEventListener("error", onError);
    host.append(el);
    return () => {
      el.removeEventListener("stream", onStream);
      el.removeEventListener("error", onError);
      el.remove();
    };
  }, [route, key]);

  if (route === "element") return <span ref={hostRef} className="dh-native" />;
  return (
    <button type="button" className={className} onClick={route === "ask" ? onAsk : route === "reload" ? onReload : onShow}>
      {label ?? accessLabel(kinds, failure)}
    </button>
  );
}
