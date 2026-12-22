import { useId, type CSSProperties } from "react";

/**
 * Цвет участника — пара «фон / знак» из спокойных оттенков фирменных синего,
 * бирюзового и сланцевого: тёмные (--c-primary-hover, --c-teal и их ступени,
 * --c-text-2) с белым знаком и пастельные (--c-primary-light,
 * --c-primary-muted, --c-teal-light, --c-surface-3) со знаком в тон. Цвет
 * закреплён за ключом участника (`participantColorKey`): у человека он
 * одинаков везде — в плитке урока, списке участников, шапке.
 */
const TINTS: ReadonlyArray<{ bg: string; fg: string }> = [
  { bg: "var(--tint-0-bg)", fg: "var(--tint-0-fg)" },
  { bg: "var(--tint-1-bg)", fg: "var(--tint-1-fg)" },
  { bg: "var(--tint-2-bg)", fg: "var(--tint-2-fg)" },
  { bg: "var(--tint-3-bg)", fg: "var(--tint-3-fg)" },
  { bg: "var(--tint-4-bg)", fg: "var(--tint-4-fg)" },
  { bg: "var(--tint-5-bg)", fg: "var(--tint-5-fg)" },
  { bg: "var(--tint-6-bg)", fg: "var(--tint-6-fg)" },
  { bg: "var(--tint-7-bg)", fg: "var(--tint-7-fg)" },
  { bg: "var(--tint-8-bg)", fg: "var(--tint-8-fg)" },
  { bg: "var(--tint-9-bg)", fg: "var(--tint-9-fg)" },
];

/** Цвет по ключу участника (`participantColorKey`). FNV-1a: ровнее раскладывает короткие ключи с общим префиксом. */
export function tintOf(key: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return TINTS[(h >>> 0) % TINTS.length]!;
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

/** Шапочка ученика добавляет холст сверху; диск при этом того же размера. */
export const MARK_TOP: Record<MarkRole, number> = { student: -86, teacher: 0, admin: 0 };

/**
 * Знак «Матис» по роли. Основа — знак из фавикона
 * (docs/brand/logo/06-favicon.svg): диск, центральный вырез, «спутник»,
 * прорезающий верхний край. Ученику над выемкой добавлена академическая
 * шапочка, учителю — галстук в вырезе, у администратора — обычный знак.
 * Цвет — `currentColor`. `disc` — высота диска в px (общая высота с
 * шапочкой больше); `fit` — предел общей высоты, например `80%` от родителя.
 */
export function RoleMark({ role, disc, fit }: { role: MarkRole; disc: number; fit?: string }) {
  const maskId = `mark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const top = MARK_TOP[role];
  const full = Math.round((disc * (325 - top)) / 325);
  const style: CSSProperties = {
    height: fit ? `min(${full}px, ${fit})` : full,
    aspectRatio: `325 / ${325 - top}`,
  };
  return (
    <svg
      viewBox={`0 ${top} 325 ${325 - top}`}
      className="shrink-0"
      style={style}
      aria-hidden
      focusable="false"
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="325" height="325">
          <rect width="325" height="325" fill="#fff" />
          <circle cx="162.5" cy="162.5" r="72" fill="#000" />
          <circle cx="162.5" cy="14" r="44" fill="#000" />
        </mask>
      </defs>
      <circle cx="162.5" cy="162.5" r="162.5" fill="currentColor" mask={`url(#${maskId})`} />
      {role === "student" ? (
        <>
          <path d="M162.5 -84 L254 -54 L162.5 -24 L71 -54 Z" fill="currentColor" />
          <path d="M122 -44 L122 -26 Q162.5 -12 203 -26 L203 -44 L162.5 -30 Z" fill="currentColor" />
          <path
            d="M162.5 -54 L242 -50 L242 -18"
            fill="none"
            stroke="currentColor"
            strokeWidth="9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="242" cy="-12" r="11" fill="currentColor" />
        </>
      ) : role === "teacher" ? (
        <>
          <path d="M145 86 L180 86 L173 114 L152 114 Z" fill="currentColor" />
          <path d="M152 119 L173 119 L188 192 L162.5 218 L137 192 Z" fill="currentColor" />
        </>
      ) : null}
    </svg>
  );
}
