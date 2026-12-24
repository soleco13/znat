import { useId, type CSSProperties } from "react";

/**
 * Цвета участников (макет одобрен владельцем 2026-12-24): восемь тонов вокруг
 * фирменного синего с янтарным и коралловым, посчитаны в OKLCH; знак — белый.
 * Значения для светлой и тёмной темы — index.css.
 */
const TINT_COUNT = 8;
export type Tint = { bg: string; fg: string };
const TINTS: readonly Tint[] = Array.from({ length: TINT_COUNT }, (_, i) => ({ bg: `var(--tint-${i})`, fg: "var(--tint-fg)" }));

/** FNV-1a: ровнее раскладывает короткие ключи с общим префиксом. */
function preferredTint(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % TINT_COUNT;
}

let assignedLesson: string | undefined;
const assigned = new Map<string, number>();

/**
 * Раздать цвета участникам урока так, чтобы они не совпадали, пока людей не
 * больше восьми. Сотрудник всегда в своём цвете: он тот же, что в кабинете
 * (владелец, 2026-12-24: цвета в аккаунте не совпадали). Ученик берёт цвет по
 * ключу, занятый — уступает. Выданный цвет до конца урока не меняется. Вызывать до отрисовки плиток и списка.
 */
export function assignTints(
  lessonId: string | undefined,
  participants: ReadonlyArray<{ kind: "staff" | "guest"; userId: string; fullName: string; joinedAt: string }>,
): void {
  if (lessonId !== assignedLesson) {
    assignedLesson = lessonId;
    assigned.clear();
  }
  const keys = [...participants]
    .sort((a, b) => Number(a.kind === "guest") - Number(b.kind === "guest") || a.joinedAt.localeCompare(b.joinedAt) || a.userId.localeCompare(b.userId))
    .map((p) => ({ key: participantColorKey(p, lessonId), fixed: p.kind === "staff" }));
  const used = new Array<number>(TINT_COUNT).fill(0);
  for (const key of new Set(keys.map((k) => k.key))) {
    const own = assigned.get(key);
    if (own !== undefined) used[own]! += 1;
  }
  for (const { key, fixed } of keys) {
    if (assigned.has(key)) continue;
    let best = preferredTint(key);
    // Шаг 3 взаимно прост с 8: обходит все цвета и не берёт соседний тон.
    for (let n = 1, i = best; !fixed && n < TINT_COUNT; n++) {
      i = (i + 3) % TINT_COUNT;
      if (used[i]! < used[best]!) best = i;
    }
    assigned.set(key, best);
    used[best]! += 1;
  }
}

/** Цвет по ключу участника (`participantColorKey`): на уроке — выданный `assignTints`, вне урока — по ключу. */
export function tintOf(key: string): Tint {
  return TINTS[assigned.get(key) ?? preferredTint(key)]!;
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");
}

/**
 * Устойчивый ключ цвета участника. У гостя `guestId` новый при каждом входе
 * по ссылке (другое устройство, потерянная кука), поэтому ключ — урок и
 * введённое имя: после повторного входа цвет тот же. У сотрудника — id
 * аккаунта. Один ключ везде: плитка, список участников, прогресс класса.
 */
export function participantColorKey(
  p: { kind: "staff" | "guest"; userId: string; fullName: string },
  lessonId: string | undefined,
): string {
  return p.kind === "guest" ? `guest:${lessonId ?? ""}:${normalizeName(p.fullName)}` : p.userId;
}

export type MarkRole = "student" | "teacher" | "admin";

/** Ученик — гость урока; методист показывается как учитель. */
export function markRoleOf(kind: "staff" | "guest", role: string | null | undefined): MarkRole {
  if (kind === "guest") return "student";
  return role === "admin" ? "admin" : "teacher";
}

/** Диаметр диска логотипа в единицах рисунка; начало координат — его центр. */
const DISC = 325;

/**
 * Поле рисунка каждой роли: `c` — центр «веса» (среднее по закрашенной площади),
 * `w`/`h` — размер, симметричный вокруг него. Поэтому обычное выравнивание по
 * центру ставит в середину плитки центр веса, а не середину рамки: с шапочкой
 * знак чуть ниже, с книгой чуть выше — на глаз ровно (оптическая центровка).
 */
const BOX: Record<MarkRole, { c: readonly [number, number]; w: number; h: number }> = {
  student: { c: [3, -75.2], w: 336, h: 498 },
  teacher: { c: [-0.5, 67.1], w: 430, h: 452 },
  admin: { c: [5.3, -4], w: 484, h: 456 },
};
const BOX_MAX_H = Math.max(...Object.values(BOX).map((b) => b.h));

const LINE = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round" } as const;
const SHAPE = { ...LINE, fill: "currentColor" } as const;

/**
 * Знак «Матис» по роли (макет одобрен 2026-12-24): логотип — диск, вырез и
 * выемка, прорезающая верхний край, — и деталь роли вокруг него: шапочка
 * выпускника, раскрытая книга учителя, наушники администратора. Детали
 * повторяют окружность диска и отстоят от него на один зазор. Цвет —
 * `currentColor`. `disc` — диаметр диска в px; `fit` — предел общей высоты в
 * процентах от родителя, одинаковый для всех ролей (диски остаются равными).
 */
export function RoleMark({ role, disc, fit }: { role: MarkRole; disc: number; fit?: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const { c, w, h } = BOX[role];
  const full = Math.round((disc * h) / DISC);
  const style: CSSProperties = {
    height: fit ? `min(${full}px, ${((fit * h) / BOX_MAX_H).toFixed(1)}%)` : full,
    aspectRatio: `${w} / ${h}`,
    maxWidth: "92%",
  };
  return (
    <svg viewBox={`${c[0] - w / 2} ${c[1] - h / 2} ${w} ${h}`} className="shrink-0" style={style} aria-hidden focusable="false">
      <defs>
        <mask id={`logo-${id}`} maskUnits="userSpaceOnUse" x="-200" y="-200" width="400" height="400">
          <rect x="-200" y="-200" width="400" height="400" fill="#fff" />
          <circle r="72" fill="#000" />
          <circle cy="-148.5" r="44" fill="#000" />
        </mask>
        {role === "teacher" ? (
          <mask id={`gap-${id}`} maskUnits="userSpaceOnUse" x="-300" y="-300" width="600" height="600">
            <rect x="-300" y="-300" width="600" height="600" fill="#fff" />
            <circle r="186.5" fill="#000" />
          </mask>
        ) : null}
      </defs>
      <circle r="162.5" fill="currentColor" mask={`url(#logo-${id})`} />
      {role === "student" ? (
        <>
          <path {...SHAPE} strokeWidth="20" d="M0 -312 150 -264 0 -216 -150 -264Z" />
          <path {...SHAPE} strokeWidth="14" d="M-88 -250H88V-172.9A194 194 0 0 0 -88 -172.9Z" />
          <path {...LINE} strokeWidth="14" d="M150 -264V-192" />
          <path fill="currentColor" d="M150 -208c12 14 19 27 19 38a19 19 0 0 1-38 0c0-11 7-24 19-38Z" />
        </>
      ) : role === "teacher" ? (
        <g mask={`url(#gap-${id})`}>
          <path {...SHAPE} strokeWidth="24" d="M-22 60V236C-66 206 -132 198 -200 210V56Z" />
          <path {...SHAPE} strokeWidth="24" d="M22 60V236C66 206 132 198 200 210V56Z" />
        </g>
      ) : (
        <>
          <path {...LINE} strokeWidth="22" d="M-206.0 0.0A206 206 0 0 1 206.0 -0.0" />
          <path {...LINE} strokeWidth="46" d="M-205.6 47.5A211 211 0 0 1 -205.6 -47.5" />
          <path {...LINE} strokeWidth="46" d="M205.6 -47.5A211 211 0 0 1 205.6 47.5" />
          <path {...LINE} strokeWidth="15" d="M200.7 46.3A206 206 0 0 1 70.5 193.6" />
          <path {...LINE} strokeWidth="38" d="M83.8 188.2A206 206 0 0 1 35.8 202.9" />
        </>
      )}
    </svg>
  );
}
