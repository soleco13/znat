import { useEffect, type ReactNode } from "react";
import { Check, CircleAlert, Info, type LucideIcon } from "lucide-react";
import { create } from "zustand";

import {
  EMPTY,
  close,
  hold,
  open,
  push,
  remove,
  type Notice,
  type NoticeAction,
  type NoticeBadge,
  type NoticeLevel,
  type NoticeState,
  type NoticeTone,
} from "./notice-queue.js";

/**
 * Единые уведомления: одна белая карточка в правом верхнем углу. Что на экране,
 * а что ждёт, решает важность (`notice-queue.ts`). У постоянных состояний есть
 * `badge`: через несколько секунд карточка сворачивается в значок
 * (`NoticeBadges`), чтобы не закрывать урок. Одинаковые по смыслу —
 * с одним `id`: повтор обновляет карточку, а не добавляет вторую.
 */

export type { NoticeAction, NoticeBadge };

export type NoticeOptions = {
  /** Вид уведомления: второе с тем же `id` заменяет первое. */
  id?: string;
  icon?: LucideIcon;
  tone?: NoticeTone;
  /** Важность; по умолчанию — «к сведению»: новое сменяет прежнее (так во всём кабинете). */
  level?: NoticeLevel;
  /** Что сделать или что это значит — одна короткая строка. */
  text?: ReactNode;
  /** Не больше двух коротких кнопок. */
  actions?: NoticeAction[];
  /** Мс; `Infinity` — пока не снимут кодом. По умолчанию — по объёму (см. `durationOf`). */
  duration?: number;
  badge?: NoticeBadge;
  /** Только обновить показанное или значок — карточку заново не показывать. */
  quiet?: boolean;
};

/** Короткое — 4 с, с пояснением — 6 с, с кнопками — 8 с (успеть дотянуться). */
function durationOf(o: NoticeOptions): number {
  if (o.duration !== undefined) return o.duration;
  if (o.actions?.length) return 8_000;
  return o.text || o.level === "you" ? 6_000 : 4_000;
}

export const useNotices = create<NoticeState>(() => EMPTY);

let timer: ReturnType<typeof setTimeout> | null = null;
let autoId = 0;

function apply(step: (s: NoticeState, now: number) => NoticeState) {
  const now = Date.now();
  useNotices.setState(step(useNotices.getState(), now), true);
  if (timer) clearTimeout(timer);
  timer = null;
  const endsAt = useNotices.getState().current?.endsAt;
  if (endsAt != null) timer = setTimeout(closeNotice, Math.max(0, endsAt - now));
}

export const closeNotice = () => apply(close);
export const openNotice = (id: string) => apply((s, now) => open(s, id, now));

let hovered = false;
const updateHold = () => apply((s, now) => hold(s, hovered || document.hidden, now));
export function hoverNotice(on: boolean) {
  hovered = on;
  updateHold();
}
// Вкладка скрыта — человек карточку не видит: дождётся его.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", updateHold);

function show(title: string, o: NoticeOptions = {}, icon: LucideIcon = Info): string {
  const id = o.id ?? `notice-${++autoId}`;
  const notice: Notice = {
    id,
    title,
    text: o.text,
    icon: o.icon ?? icon,
    tone: o.tone ?? "plain",
    level: o.level ?? "info",
    actions: o.actions ?? [],
    duration: durationOf(o),
    badge: o.badge,
  };
  apply((s, now) => push(s, notice, now, o.quiet));
  return id;
}

export const notify = Object.assign((title: string, o?: NoticeOptions) => show(title, o), {
  success: (title: string, o?: NoticeOptions) => show(title, o, Check),
  error: (title: string, o?: NoticeOptions) => show(title, { tone: "red", ...o }, CircleAlert),
  dismiss: (id: string) => apply((s, now) => remove(s, id, now)),
});

/**
 * Отступ уведомления сверху, пока смонтирован экран (урок — под своей шапкой,
 * чтобы уведомление не закрывало кнопки «Пригласить» и «Настройки»).
 * `right` — если справа стоят кнопки (урок на телефоне горизонтально).
 */
export function useNoticeOffset(top: number, mobileTop: number = top, right?: number) {
  useEffect(() => {
    const s = document.documentElement.style;
    s.setProperty("--notice-top", `${top}px`);
    s.setProperty("--notice-top-mobile", `${mobileTop}px`);
    if (right !== undefined) s.setProperty("--notice-right", `${right}px`);
    return () => {
      s.removeProperty("--notice-right");
      s.removeProperty("--notice-top");
      s.removeProperty("--notice-top-mobile");
    };
  }, [top, mobileTop, right]);
}
