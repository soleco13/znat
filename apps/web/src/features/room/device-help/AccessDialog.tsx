import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, Mic, MonitorUp, SlidersHorizontal, Video, X } from "lucide-react";

import { browserEnv, permissionStatus, type MediaKind } from "./access.js";
import type { HelpDialog } from "./store.js";
import "./device-help.css";

const CHECK_EVERY_MS = 1_000;
/** «Готово» успевают прочитать. */
const DONE_MS = 900;

type Slot = HelpDialog["slots"][number];
const ROW = { mic: { icon: Mic, name: "Микрофон" }, cam: { icon: Video, name: "Камера" }, scr: { icon: MonitorUp, name: "Запись экрана" } } as const;

const whatToEnable = (slots: readonly Slot[]) =>
  slots.includes("mic") && slots.includes("cam") ? "камеру и микрофон" : slots.includes("cam") ? "камеру" : "микрофон";

function instructions({ reason, slots }: HelpDialog): { title: string; steps: string[]; addressBar: boolean } {
  const env = browserEnv();
  const what = whatToEnable(slots);
  const section = slots.includes("scr") ? "Запись экрана" : slots.includes("mic") ? "Микрофон" : "Камера";
  if (reason === "system" || (env.os === "ios" && /CriOS|FxiOS|EdgiOS|YaBrowser|OPiOS/.test(navigator.userAgent))) {
    if (env.phone) {
      return {
        title: "Разрешите в настройках телефона",
        steps: ["Откройте настройки телефона и найдите свой браузер", `Включите ${what} и вернитесь сюда`],
        addressBar: false,
      };
    }
    if (slots.includes("scr")) {
      return {
        title: "Разрешите запись экрана",
        steps: ["Системные настройки, «Конфиденциальность и безопасность», «Запись экрана»", "Включите свой браузер, перезапустите его и снова откройте ссылку урока"],
        addressBar: false,
      };
    }
    return {
      title: "Разрешите в настройках компьютера",
      steps:
        env.os === "mac"
          ? [`Системные настройки, «Конфиденциальность и безопасность», «${section}»`, "Включите свой браузер. Если компьютер попросит, перезапустите его"]
          : [`Параметры, «Конфиденциальность и безопасность», «${section}»`, "Включите доступ для классических приложений"],
      addressBar: false,
    };
  }
  if (env.browser === "safari") {
    return env.phone
      ? {
          title: "Разрешите в настройках сайта",
          steps: ["Откройте меню страницы рядом с адресом, затем «Настройки веб-сайта»", `Разрешите ${what} и обновите страницу`],
          addressBar: false,
        }
      : {
          title: "Разрешите в настройках сайта",
          steps: [`Вверху экрана: меню Safari, «Настройки для ${window.location.host}»`, `Разрешите ${what} и обновите страницу`],
          addressBar: false,
        };
  }
  if (env.browser === "firefox") {
    return {
      title: "Разрешите в адресной строке",
      steps: ["Нажмите на перечёркнутый значок слева от адреса", "Уберите запрет и обновите страницу"],
      addressBar: true,
    };
  }
  return {
    title: "Разрешите в адресной строке",
    steps: ["Нажмите на значок слева от адреса", env.phone ? `Откройте «Разрешения» и включите ${what}` : `Включите ${what}`],
    addressBar: true,
  };
}

/** Где включить доступ, если браузер больше не спрашивает. Включили — окно закрывается само. */
export default function AccessDialog({ dialog, onClose, onGranted }: { dialog: HelpDialog; onClose: () => void; onGranted: () => void }) {
  const { title, steps, addressBar } = instructions(dialog);
  const [done, setDone] = useState(false);
  /** Браузер умеет сказать, что доступ дали; иначе не обещаем закрыться сами. */
  const [watching, setWatching] = useState(false);
  const granted = useRef(onGranted);
  granted.current = onGranted;
  const key = dialog.slots.join();
  const { reason } = dialog;

  useEffect(() => {
    const kinds = key.split(",").filter((s): s is MediaKind => s === "mic" || s === "cam");
    if (kinds.length === 0) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const allowed = async (): Promise<boolean | null> => {
      const states = await Promise.all(kinds.map((k) => permissionStatus(k)));
      if (states.some((s) => s === null)) return null;
      if (!states.every((s) => s?.state === "granted")) return false;
      if (reason === "browser") return true;
      // Сайту разрешено, мешала система: проверяем делом, запроса при этом не бывает.
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: kinds.includes("mic"), video: kinds.includes("cam") });
        stream.getTracks().forEach((t) => t.stop());
        return true;
      } catch {
        return false;
      }
    };
    const check = async () => {
      const ok = await allowed();
      if (stopped || ok === null) return;
      setWatching(true);
      if (ok) {
        setDone(true);
        timer = setTimeout(() => granted.current(), DONE_MS);
      } else timer = setTimeout(() => void check(), reason === "system" ? CHECK_EVERY_MS * 3 : CHECK_EVERY_MS);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key, reason]);

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-scrim/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="dh dh-dlg" aria-describedby={undefined}>
          <DialogPrimitive.Close className="dh-x" aria-label="Закрыть">
            <X aria-hidden />
          </DialogPrimitive.Close>
          <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
          <div className="dh-pic" aria-hidden>
            {addressBar ? (
              <div className="dh-url">
                <span>
                  <SlidersHorizontal />
                </span>
                {window.location.host}
              </div>
            ) : null}
            {dialog.slots.map((slot) => {
              const { icon: Icon, name } = ROW[slot];
              return (
                <div key={slot} className="dh-row" data-on={done || undefined}>
                  <Icon />
                  {addressBar ? name : reason === "system" ? "Ваш браузер" : name}
                  <i />
                </div>
              );
            })}
          </div>
          <ol>
            {steps.map((step, i) => (
              <li key={step}>
                <b>{i + 1}</b>
                {step}
              </li>
            ))}
          </ol>
          {done ? (
            <p className="dh-wait ok" role="status">
              <Check aria-hidden />
              Готово
            </p>
          ) : watching ? (
            <p className="dh-wait" role="status">
              <span className="dh-spin" aria-hidden />
              Ждём. Окно закроется само
            </p>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
