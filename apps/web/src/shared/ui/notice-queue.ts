import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/**
 * Очередь уведомлений (макет 2026-12-22, docs/mockups/lesson-notices): какое
 * сейчас на экране, что ждёт, что свёрнуто в значок. Без React и таймеров —
 * только правила; показ и время — в `notify.tsx` и `notice-center.tsx`.
 *
 * Важность: связь → касается вас → ждут ответа → к сведению. Более важное
 * вытесняет менее важное сразу, менее важное ждёт. Раньше новое закрывало
 * прежнее всегда: сообщение чата прятало «Связь прервалась» и «Дать слово».
 */
export type NoticeLevel = "link" | "you" | "ask" | "info";
const RANK: Record<NoticeLevel, number> = { link: 1, you: 2, ask: 3, info: 4 };

export type NoticeTone = "plain" | "blue" | "red";

export type NoticeAction = {
  label: string;
  onClick: () => void;
  /** Основная кнопка — синяя (единственная цветная на карточке); остальные — серые. */
  primary?: boolean;
  /** Не закрывать карточку по нажатию: её обновит или снимет сам код. */
  keepOpen?: boolean;
};

/** Есть значок — это состояние: карточка сворачивается в него, пока состояние не снимут кодом. */
export type NoticeBadge = {
  label: string;
  look: "white" | "dark" | "blue";
  /** Подпись рядом с иконкой — только у самого важного. */
  text?: string;
  count?: number;
};

export type Notice = {
  id: string;
  title: string;
  text?: ReactNode;
  icon: LucideIcon;
  tone: NoticeTone;
  level: NoticeLevel;
  actions: NoticeAction[];
  /** Мс; `Infinity` — пока не снимут кодом (без значка — висит карточкой). */
  duration: number;
  badge?: NoticeBadge;
};

export type Shown = {
  notice: Notice;
  /** Номер показа: у нового — своё появление, обновление на месте его не меняет. */
  key: number;
  /** Когда скрыть; `null` — таймер стоит (курсор на карточке, вкладка скрыта, открыта из значка). */
  endsAt: number | null;
  /** Сколько оставалось, когда таймер остановили. */
  left: number;
  /** Человек сам открыл её из значка — сама не прячется. */
  manual: boolean;
};

type Waiting = { notice: Notice; at: number; left: number };

export type NoticeState = {
  /** Живые состояния (со значком), в порядке появления. */
  active: Notice[];
  current: Shown | null;
  waiting: Waiting[];
  held: boolean;
  seq: number;
};

export const EMPTY: NoticeState = { active: [], current: null, waiting: [], held: false, seq: 0 };

/** «К сведению» дольше не ждёт: новость устарела, показывать её — только мешать. */
const STALE_MS = 10_000;
/** Прервали почти дочитанное — второй раз не показываем. */
const RESUME_MIN_MS = 1_500;
/** Курсор убрали под самый конец — не прятать мгновенно. */
const RELEASE_MIN_MS = 1_500;

const rank = (n: Notice) => RANK[n.level];

function put(list: Notice[], n: Notice): Notice[] {
  return list.some((x) => x.id === n.id) ? list.map((x) => (x.id === n.id ? n : x)) : [...list, n];
}

function show(s: NoticeState, notice: Notice, left: number, now: number, manual = false): NoticeState {
  const seq = s.seq + 1;
  const ticking = !manual && !s.held && Number.isFinite(left);
  return { ...s, seq, current: { notice, key: seq, left, manual, endsAt: ticking ? now + left : null } };
}

function next(s: NoticeState, now: number): NoticeState {
  const waiting = s.waiting
    .filter((w) => w.notice.level !== "info" || now - w.at < STALE_MS)
    .sort((a, b) => rank(a.notice) - rank(b.notice) || a.at - b.at);
  const [first, ...rest] = waiting;
  const empty = { ...s, current: null, waiting: rest };
  return first ? show(empty, first.notice, first.left, now) : empty;
}

/** `quiet` — поправить содержимое (счётчик, имя), не показывая карточку заново. */
export function push(s: NoticeState, n: Notice, now: number, quiet = false): NoticeState {
  const base = n.badge ? { ...s, active: put(s.active, n) } : s;
  const cur = base.current;
  if (cur?.notice.id === n.id) {
    // Перечитали то же самое (опрос) — время не продлеваем, иначе карточка не свернётся никогда.
    if (quiet && cur.notice.title === n.title) return { ...base, current: { ...cur, notice: n } };
    const ticking = !cur.manual && !base.held && Number.isFinite(n.duration);
    return { ...base, current: { ...cur, notice: n, left: n.duration, endsAt: ticking ? now + n.duration : null } };
  }
  const queued = base.waiting.find((w) => w.notice.id === n.id);
  if (quiet) {
    if (!queued) return base;
    return { ...base, waiting: base.waiting.map((w) => (w === queued ? { ...w, notice: n } : w)) };
  }
  const s1 = { ...base, waiting: base.waiting.filter((w) => w !== queued) };
  if (!cur) return show(s1, n, n.duration, now);

  const higher = rank(n) < rank(cur.notice);
  // Открытую руками карточку читают: прерывает её только связь и то, что касается самого человека.
  const interrupts = cur.manual ? higher && rank(n) <= RANK.you : higher || (n.level === "info" && cur.notice.level === "info");
  if (!interrupts) return { ...s1, waiting: [...s1.waiting, { notice: n, at: now, left: n.duration }] };

  const left = cur.endsAt === null ? cur.left : cur.endsAt - now;
  // Со значком не теряется и так; новость уступает новости насовсем.
  const resume = higher && !cur.notice.badge && left > RESUME_MIN_MS;
  const waiting = resume ? [...s1.waiting, { notice: cur.notice, at: now, left }] : s1.waiting;
  return show({ ...s1, waiting }, n, n.duration, now);
}

/** Состояние прошло или уведомление больше не нужно. */
export function remove(s: NoticeState, id: string, now: number): NoticeState {
  const known =
    s.current?.notice.id === id || s.active.some((n) => n.id === id) || s.waiting.some((w) => w.notice.id === id);
  if (!known) return s;
  const rest = {
    ...s,
    active: s.active.filter((n) => n.id !== id),
    waiting: s.waiting.filter((w) => w.notice.id !== id),
  };
  return s.current?.notice.id === id ? next(rest, now) : rest;
}

/** Карточку закрыли, свернули или вышло время. Состояние остаётся значком. */
export function close(s: NoticeState, now: number): NoticeState {
  return s.current ? next(s, now) : s;
}

export function open(s: NoticeState, id: string, now: number): NoticeState {
  const n = s.active.find((x) => x.id === id);
  if (!n) return s;
  if (s.current?.notice.id === id) return close(s, now);
  const cur = s.current;
  const left = cur ? (cur.endsAt === null ? cur.left : cur.endsAt - now) : 0;
  const waiting = s.waiting.filter((w) => w.notice.id !== id);
  // Важное, поверх которого открыли значок, вернётся после него.
  if (cur && !cur.notice.badge && cur.notice.level !== "info" && left > RESUME_MIN_MS) {
    waiting.push({ notice: cur.notice, at: now, left });
  }
  return show({ ...s, waiting }, n, n.duration, now, true);
}

/** Курсор на карточке или вкладка скрыта — время не идёт. */
export function hold(s: NoticeState, held: boolean, now: number): NoticeState {
  if (s.held === held) return s;
  const cur = s.current;
  if (!cur || cur.manual || !Number.isFinite(cur.left)) return { ...s, held };
  if (held) {
    const left = cur.endsAt === null ? cur.left : Math.max(0, cur.endsAt - now);
    return { ...s, held, current: { ...cur, left, endsAt: null } };
  }
  return { ...s, held, current: { ...cur, endsAt: now + Math.max(RELEASE_MIN_MS, cur.left) } };
}

/** Свёрнутые состояния: важные левее. Открытое из значка остаётся в ряду — виден, что раскрыт. */
export function badges(s: NoticeState): Notice[] {
  const cur = s.current;
  return s.active
    .filter((n) => cur?.notice.id !== n.id || cur.manual)
    .sort((a, b) => rank(a) - rank(b));
}
