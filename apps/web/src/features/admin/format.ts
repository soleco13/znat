import { BILLING_PLANS, type Role } from "@school/shared";

import { plural } from "../methodist/kit.js";

export const ROLE: Record<Role, string> = { admin: "Администратор", teacher: "Учитель", methodist: "Методист" };

/** «Учитель, методист». */
export const rolesText = (roles: Role[]) => roles.map((r, i) => (i ? ROLE[r].toLowerCase() : ROLE[r])).join(", ");

const DAY = 86_400_000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** «24 декабря», в другом году — «24 декабря 2025». */
export function dateOf(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const other = d.getFullYear() !== now.getFullYear();
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(other ? { year: "numeric" } : {}) }).replace(/ г\.$/, "");
}

/** «Сегодня», «Вчера», «21 декабря». */
export function dayOf(iso: string, now = new Date()): string {
  const diff = Math.round((midnight(now) - midnight(new Date(iso))) / DAY);
  return diff === 0 ? "Сегодня" : diff === 1 ? "Вчера" : dateOf(iso, now);
}

/** «сегодня, 14:20» — последняя активность. */
export function seenText(iso: string | null): string {
  if (!iso) return "ещё не заходил";
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 2) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  const day = dayOf(iso);
  return `${day === "Сегодня" || day === "Вчера" ? day.toLowerCase() : day}, ${timeOf(iso)}`;
}

export const lastSeen = (u: { lastSeenAt: string | null; lastLoginAt: string | null }) => u.lastSeenAt ?? u.lastLoginAt;

export const rub = (n: number) => `${n.toLocaleString("ru-RU")} ₽`;

export const count = (n: number, forms: [string, string, string]) => `${n.toLocaleString("ru-RU")} ${plural(n, forms)}`;

export const planName = (id: string | null) => BILLING_PLANS.find((p) => p.id === id)?.name ?? id ?? "Нет";

/** Поиск по нескольким полям без учёта регистра. */
export function hit(q: string, ...fields: (string | null | undefined)[]): boolean {
  const n = q.trim().toLowerCase();
  return !n || fields.some((f) => f?.toLowerCase().includes(n));
}

/** Имя в две строки: «Анна» и «Светлова». */
export function twoLines(name: string): [string, string] {
  const [first = "", ...rest] = name.trim().split(/\s+/);
  return [first, rest.join(" ")];
}
