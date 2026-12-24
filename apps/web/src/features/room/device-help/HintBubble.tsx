import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X, type LucideIcon } from "lucide-react";
import { clsx } from "clsx";

import type { HelpSlot } from "./store.js";
import "./device-help.css";

const FOLD_AFTER_MS = 8_000;
const OK_MS = 3_200;
const EDGE = 12;

export const VoiceBars = () => (
  <span className="dh-bars" aria-hidden>
    <i />
    <i />
    <i />
    <i />
  </span>
);

/** Видимая кнопка урока этой подсказки: в подвале их две (компьютер и телефон), вторая скрыта. */
function anchorOf(slot: HelpSlot | null): HTMLElement | null {
  if (!slot) return null;
  return [...document.querySelectorAll<HTMLElement>(`[data-help="${slot}"]`)].find((el) => el.offsetWidth > 0) ?? null;
}

/** Кнопку закрыла шторка чата или меню — подсказке там не место. */
function covered(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return top !== null && !el.contains(top) && top.closest(".dh") === null;
}

/**
 * Одна строка у нужной кнопки: значок, что случилось, что сделать и одно
 * действие. Через 8 секунд сворачивается; пока на ней курсор — ждёт.
 */
export function HintBubble({
  slot,
  icon,
  tone,
  title,
  text,
  actions,
  sticky = false,
  wide = false,
  children,
  onFold,
  onClose,
}: {
  slot: HelpSlot | null;
  icon: LucideIcon | "voice";
  tone: "red" | "blue" | "ok";
  title: string;
  text?: string;
  actions?: ReactNode;
  sticky?: boolean;
  wide?: boolean;
  children?: ReactNode;
  onFold: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hold, setHold] = useState(false);
  const fold = useRef(onFold);
  fold.current = onFold;

  useEffect(() => {
    if (sticky || hold) return;
    const t = setTimeout(() => fold.current(), tone === "ok" ? OK_MS : FOLD_AFTER_MS);
    return () => clearTimeout(t);
  }, [sticky, hold, tone]);

  // Мимо React: кнопки ездят вместе с раскладкой, перерисовывать урок незачем.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const button = anchorOf(slot);
      const row = button ?? anchorOf("mic") ?? anchorOf("cam");
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const { offsetWidth: w, offsetHeight: h } = el;
      const r = row?.getBoundingClientRect();
      el.style.visibility = row && vw < 768 && covered(row) ? "hidden" : "";
      if (r && vh < 520 && r.left > vw - 120) {
        // Телефон боком: кнопки столбиком справа — подсказка слева от них.
        const y = r.top + r.height / 2;
        const top = Math.max(EDGE, Math.min(vh - h - EDGE, y - h / 2));
        el.dataset.side = button ? "left" : "none";
        el.style.inset = `${top}px ${vw - r.left + 14}px auto auto`;
        el.style.maxWidth = `${r.left - 14 - EDGE}px`;
        el.style.setProperty("--dh-y", `${Math.max(26, Math.min(h - 26, y - top))}px`);
        return;
      }
      const x = button && r ? r.left + r.width / 2 : vw / 2;
      const left = Math.max(EDGE, Math.min(vw - w - EDGE, x - w / 2));
      el.dataset.side = button ? "top" : "none";
      el.style.inset = `auto auto ${r ? vh - r.top + 14 : 96}px ${left}px`;
      el.style.maxWidth = "";
      el.style.setProperty("--dh-x", `${Math.max(28, Math.min(w - 28, x - left))}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    window.addEventListener("resize", place);
    const timer = setInterval(place, 400);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
      clearInterval(timer);
    };
  }, [slot]);

  const Icon = icon;
  return createPortal(
    <div
      ref={ref}
      role={tone === "red" ? "alert" : "status"}
      className={clsx("dh dh-hint", tone === "ok" && "good")}
      style={wide ? { width: 360 } : undefined}
      onPointerEnter={(e) => e.pointerType === "mouse" && setHold(true)}
      onPointerLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
    >
      <span className={clsx("dh-ic", tone)}>{Icon === "voice" ? <VoiceBars /> : <Icon aria-hidden />}</span>
      <div className="dh-tx">
        <b>{title}</b>
        {text ? <p>{text}</p> : null}
      </div>
      {actions ? <div className="dh-act">{actions}</div> : null}
      {tone === "ok" ? null : (
        <button type="button" className="dh-x" aria-label="Закрыть подсказку" onClick={onClose}>
          <X aria-hidden />
        </button>
      )}
      {children}
    </div>,
    document.body,
  );
}
