import { useEffect, useState, type ReactNode } from "react";
import { Check, ChevronDown, EyeOff, Gift, Lightbulb, Pause, Play, RotateCcw, SkipForward, X } from "lucide-react";
import {
  GUESS_DEFAULT_SETTINGS,
  GUESS_MIN_PLAYERS,
  type GuessAction,
  type GuessSettings,
  type GuessSubject,
  type GuessView,
} from "@school/shared";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";
import { notify } from "@/shared/ui/notify";
import { gameAction, startGame, useGameStore } from "./game-store.js";
import { INTRO_URL } from "./preload.js";

const HEAD = "font-['Manrope_Variable',sans-serif] font-extrabold tracking-[-.04em]";

const SUBJECTS: Record<GuessSubject, string> = {
  any: "Всего понемногу",
  russian: "Русский язык",
  math: "Математика",
  biology: "Биология",
  geography: "География",
  physics: "Физика",
  history: "История",
};

/** Действие с понятной ошибкой и без двойных нажатий. */
function useGameAction(lessonId: string) {
  const [busy, setBusy] = useState(false);
  const run = (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    task()
      .catch((err: unknown) =>
        notify.error(err instanceof Error ? err.message : "Не получилось — попробуйте ещё раз", {
          id: "room-error",
          level: "you",
        }),
      )
      .finally(() => setBusy(false));
  };
  return { busy, send: (action: GuessAction) => run(() => gameAction(lessonId, action)), run };
}

/** Сколько секунд осталось по часам сервера. */
function useSecondsLeft(game: GuessView): number | null {
  const offset = useGameStore((s) => s.offset);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (game.endsAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [game.endsAt]);
  const left = game.endsAt !== null ? game.endsAt - (Math.max(now, Date.now()) + offset) : game.pausedLeftMs;
  return left === null ? null : Math.max(0, Math.ceil(left / 1000));
}

function Timer({ game, total, className }: { game: GuessView; total: number; className?: string }) {
  const left = useSecondsLeft(game);
  if (left === null) return null;
  return (
    <span
      className={cn("inline-flex h-9 items-center gap-1.5 rounded-full bg-surface-2 pl-1 pr-3 text-[17px] tabular-nums", HEAD, className)}
      role="timer"
      aria-label={`Осталось ${left} секунд`}
    >
      <svg width="28" height="28" viewBox="0 0 34 34" className="-rotate-90" aria-hidden>
        <circle cx="17" cy="17" r="13" fill="none" strokeWidth="4" className="stroke-border" />
        <circle
          cx="17"
          cy="17"
          r="13"
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          className="stroke-primary transition-[stroke-dashoffset] duration-300"
          strokeDasharray={81.7}
          strokeDashoffset={81.7 * (1 - Math.min(1, left / total))}
        />
      </svg>
      {left}
    </span>
  );
}

const PRIMARY = "bg-primary text-primary-foreground hover:bg-primary-hover";
const BTN =
  "inline-flex items-center justify-center gap-2 rounded-full font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-60";

function Button({
  onClick,
  children,
  variant = "soft",
  disabled,
  big,
}: {
  onClick: () => void;
  children: ReactNode;
  variant?: "soft" | "primary";
  disabled?: boolean;
  big?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(BTN, big ? "h-14 px-9 text-[17px]" : "h-12 px-6 text-[15px]", variant === "primary" ? PRIMARY : "bg-surface-2 hover:bg-surface-3")}
    >
      {children}
    </button>
  );
}

function Chip({
  onClick,
  label,
  icon,
  primary,
  iconOnly,
  disabled,
}: {
  onClick: () => void;
  label: string;
  icon?: ReactNode;
  primary?: boolean;
  /** Подпись только для читалок и подсказки; на телефоне так же. */
  iconOnly?: boolean | "narrow";
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        BTN,
        "h-[34px] min-w-[34px] shrink-0 gap-1.5 whitespace-nowrap text-[13.5px] [&_svg]:size-[17px]",
        iconOnly === true ? "px-0" : iconOnly === "narrow" ? "px-0 md:px-3" : "px-3",
        primary ? PRIMARY : "hover:bg-surface-2",
      )}
    >
      {icon}
      {iconOnly === true ? null : <span className={iconOnly === "narrow" ? "hidden md:inline" : undefined}>{label}</span>}
    </button>
  );
}

// ─── Окно доски: сбор, инструктаж, выбор слова, итоги ───────────────────────

export function GameStage({ lessonId }: { lessonId: string }) {
  const game = useGameStore((s) => s.game);
  const { send, busy } = useGameAction(lessonId);
  if (!game) return null;
  const teacher = game.role === "teacher";

  return (
    <section
      aria-label="Игра «Угадай!»"
      className="relative size-full min-h-0 overflow-hidden rounded-2xl border border-border bg-card shadow-xs"
    >
      {game.phase === "intro" ? (
        <Intro game={game} lessonId={lessonId} />
      ) : (
        <div className="size-full overflow-y-auto">
          <div className="flex min-h-full flex-col items-center justify-center gap-4 px-4 py-14 text-center animate-in fade-in-0 slide-in-from-bottom-2 duration-500 motion-reduce:animate-none">
            {game.phase === "gathering" ? <Gathering game={game} send={send} busy={busy} /> : null}
            {game.phase === "choosing" ? <Choosing game={game} send={send} busy={busy} /> : null}
            {game.phase === "results" ? <Results game={game} send={send} busy={busy} /> : null}
          </div>
        </div>
      )}

      {game.pause ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-card/90 text-center">
          <h2 className={cn(HEAD, "text-[34px]")}>Пауза</h2>
          {game.pause === "teacher_away" ? <p className="text-sm text-muted-foreground">Ждём учителя</p> : null}
          {teacher && game.pause === "manual" ? (
            <Button variant="primary" onClick={() => send({ type: "resume" })}>
              <Play className="size-[18px]" aria-hidden />
              Продолжить
            </Button>
          ) : null}
        </div>
      ) : null}

      {teacher ? (
        <div className="absolute right-3 top-3 z-10 flex gap-1 rounded-full border border-border bg-card p-1 shadow-xs">
          {game.phase === "intro" ? (
            <Chip label="Пропустить для всех" icon={<SkipForward aria-hidden />} onClick={() => send({ type: "skip_intro" })} />
          ) : null}
          {game.phase === "choosing" && !game.pause ? (
            <Chip label="Пауза" icon={<Pause aria-hidden />} iconOnly="narrow" onClick={() => send({ type: "pause" })} />
          ) : null}
          <Chip label="Закончить игру" icon={<X aria-hidden />} iconOnly onClick={() => send({ type: "end" })} />
        </div>
      ) : null}
    </section>
  );
}

interface PhaseProps {
  game: GuessView;
  send: (action: GuessAction) => void;
  busy: boolean;
}

function Gathering({ game, send, busy }: PhaseProps) {
  const { ready = 0, total = 0 } = game.gathering ?? {};
  return (
    <>
      <BrandMark className="size-[68px] text-primary" />
      <h2 className={cn(HEAD, "text-[34px]")}>Собираемся</h2>
      <p className="text-sm font-semibold text-muted-foreground" aria-live="polite">
        Готовы {ready} из {total}
      </p>
      <div className="h-1.5 w-56 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full bg-primary transition-[width] duration-500" style={{ width: `${total ? (100 * ready) / total : 0}%` }} />
      </div>
      {game.role === "teacher" ? (
        <>
          <Button variant="primary" big disabled={busy || ready < GUESS_MIN_PLAYERS} onClick={() => send({ type: "begin" })}>
            Начать
          </Button>
          {ready < GUESS_MIN_PLAYERS ? (
            <p className="text-sm text-muted-foreground">Нужно минимум {GUESS_MIN_PLAYERS} ученика</p>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** Анимация с диктором — отдельным кадром; у всех идёт с одного момента. */
function Intro({ game, lessonId }: { game: GuessView; lessonId: string }) {
  const offset = useGameStore((s) => s.offset);
  // Считается один раз: новая рассылка не должна перезапускать ролик.
  const [src] = useState(() => {
    const passed = game.introStartedAt === null ? 0 : Math.max(0, (Date.now() + offset - game.introStartedAt) / 1000);
    return `${INTRO_URL}?at=${passed.toFixed(1)}`;
  });
  return (
    <>
      <iframe title="Как играть" src={src} allow="autoplay" className="block size-full border-0" />
      {game.role === "player" && game.skip ? <SkipVote game={game} lessonId={lessonId} /> : null}
    </>
  );
}

function SkipVote({ game, lessonId }: { game: GuessView; lessonId: string }) {
  const { send, busy } = useGameAction(lessonId);
  const skip = game.skip!;
  return (
    <button
      type="button"
      disabled={busy || skip.mine}
      onClick={() => send({ type: "vote_skip" })}
      className={cn(BTN, "absolute bottom-4 right-4 h-11 border border-border bg-card px-5 text-sm shadow-xs hover:bg-surface-2")}
    >
      Пропустить
      <b className="text-text-3">
        {skip.votes}/{skip.needed}
      </b>
    </button>
  );
}

/** «Марии», «Ивану» по имени не склоняем: имя пишем после двоеточия. */
const nameOf = (game: GuessView, id: string | null): string => game.players.find((p) => p.id === id)?.name ?? "";

function Choosing({ game, send, busy }: PhaseProps) {
  const total = game.settings.chooseSec;
  if (game.options && game.targetId) {
    return (
      <>
        <h2 className={cn(HEAD, "text-[30px] leading-tight md:text-[34px]")}>
          Слово для игрока
          <br />
          {nameOf(game, game.targetId)}
        </h2>
        <Timer game={game} total={total} />
        <div className="flex w-full max-w-[760px] flex-col gap-2 md:flex-row md:flex-wrap md:justify-center md:gap-3">
          {game.options.map((word, index) => (
            <button
              key={word}
              type="button"
              disabled={busy || Boolean(game.pause)}
              onClick={() => send({ type: "choose", index })}
              className={cn(
                HEAD,
                "min-h-14 w-full rounded-full bg-surface-2 px-4 py-2 text-[18px] leading-tight transition hover:-translate-y-0.5 hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transform-none md:min-h-24 md:w-[240px] md:rounded-[20px] md:text-[20px]",
              )}
            >
              {word}
            </button>
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <h2 className={cn(HEAD, "text-[30px] md:text-[34px]")}>{game.role === "player" ? "Слово выбрано" : "Выбирают слова"}</h2>
      <Timer game={game} total={total} />
      <ul className="flex max-w-[640px] flex-wrap justify-center gap-2">
        {game.players.map((p) => {
          const done = game.chosen.includes(p.id);
          return (
            <li
              key={p.id}
              className={cn("flex h-9 items-center gap-2 rounded-full bg-surface-2 px-4 text-sm font-semibold", !done && "text-muted-foreground")}
            >
              {p.name}
              {done ? <Check className="size-4" aria-label="выбрал" /> : null}
            </li>
          );
        })}
      </ul>
      {game.role === "teacher" ? (
        <Button disabled={busy} onClick={() => send({ type: "close_choosing" })}>
          Не ждать остальных
        </Button>
      ) : null}
    </>
  );
}

function Results({ game, send, busy }: PhaseProps) {
  const rows = game.settings.scores ? [...game.players].sort((a, b) => b.score - a.score) : game.players;
  const all = game.players.every((p) => p.solved);
  return (
    <>
      <h2 className={cn(HEAD, "text-[30px] md:text-[34px]")}>{all ? "Все отгадали!" : "Игра окончена"}</h2>
      <ul className="w-full max-w-[560px] divide-y divide-border text-left">
        {rows.map((p) => (
          <li key={p.id} className="flex min-h-12 items-center gap-3">
            <b className="min-w-0 flex-1 truncate">{p.name}</b>
            <span className="truncate text-muted-foreground">{p.word}</span>
            {p.solved ? <Check className="size-4 shrink-0 text-success" aria-label="отгадал" /> : <span className="size-4 shrink-0" />}
            {game.settings.scores ? <span className={cn(HEAD, "w-8 shrink-0 text-right text-[22px] text-primary")}>{p.score}</span> : null}
          </li>
        ))}
      </ul>
      {game.role === "teacher" ? (
        <div className="flex flex-wrap justify-center gap-2.5">
          <Button disabled={busy} onClick={() => send({ type: "again" })}>
            <RotateCcw className="size-[18px]" aria-hidden />
            Ещё раз
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => send({ type: "end" })}>
            Вернуться к уроку
          </Button>
        </div>
      ) : null}
    </>
  );
}

// ─── Полоска над камерами: чей ход, таймер, кнопки ──────────────────────────

export function GameBar({ lessonId, selfId, className }: { lessonId: string; selfId: string | undefined; className?: string }) {
  const game = useGameStore((s) => s.game);
  const { send, busy } = useGameAction(lessonId);
  if (!game || !["turn", "checking", "reveal"].includes(game.phase)) return null;

  const teacher = game.role === "teacher";
  const mine = game.currentId !== null && game.currentId === selfId;
  const current = game.players.find((p) => p.id === game.currentId);
  const name = current?.name ?? "";
  const turn = game.turn;

  let text: ReactNode = `Отгадывает: ${name}`;
  let buttons: ReactNode = null;
  if (game.pause) {
    text = game.pause === "teacher_away" ? "Пауза: ждём учителя" : "Пауза";
    if (teacher && game.pause === "manual") {
      buttons = <Chip primary label="Продолжить" icon={<Play aria-hidden />} onClick={() => send({ type: "resume" })} />;
    }
  } else if (game.phase === "reveal") {
    text = current?.solved ? `Верно! ${current.word ?? ""}` : `Слово: ${current?.word ?? ""}`;
  } else if (game.lostId) {
    text = `${name}: пропала связь, ждём`;
  } else if (game.phase === "checking") {
    text = mine ? "Скажите ответ вслух" : `Отвечает: ${name}`;
  } else if (mine) {
    text = "Ваш ход";
    buttons = <Chip primary disabled={busy} label="Я знаю ответ" onClick={() => send({ type: "answer", turn })} />;
  } else if (game.hinterId === selfId) {
    text = "Ваша очередь подсказывать";
  } else if (game.hinterId) {
    text = (
      <>
        {name}
        <span className="hidden md:inline"> · подсказывает: {nameOf(game, game.hinterId)}</span>
      </>
    );
  }

  // Учитель судит: после «Я знаю ответ» или сразу, если ответ прозвучал вслух.
  if (teacher && !game.pause && game.phase !== "reveal") {
    buttons = (
      <>
        {game.phase === "checking" ? (
          <Chip disabled={busy} label="Неверно" icon={<X aria-hidden />} onClick={() => send({ type: "judge", turn, correct: false })} />
        ) : (
          <>
            <Chip label="Пауза" icon={<Pause aria-hidden />} iconOnly onClick={() => send({ type: "pause" })} />
            <Chip disabled={busy} label="Пропустить ход" icon={<SkipForward aria-hidden />} iconOnly onClick={() => send({ type: "skip_turn", turn })} />
          </>
        )}
        <Chip primary disabled={busy} label="Верно" icon={<Check aria-hidden />} onClick={() => send({ type: "judge", turn, correct: true })} />
      </>
    );
  }

  return (
    <div className={cn("flex min-w-0 justify-center", className)}>
      <div className="pointer-events-auto flex h-[46px] min-w-0 items-center gap-1 rounded-full bg-card px-1.5 shadow-[0_4px_12px_rgba(16,24,40,.1)]">
        {game.phase === "reveal" ? null : <Timer game={game} total={game.settings.answerSec} />}
        <span className="min-w-0 truncate px-2 text-sm font-bold" role="status">
          {text}
        </span>
        {buttons}
        {teacher ? <Chip label="Закончить игру" icon={<X className="text-destructive" aria-hidden />} iconOnly onClick={() => send({ type: "end" })} /> : null}
      </div>
    </div>
  );
}

// ─── Вкладка «Игры» боковой панели учителя ──────────────────────────────────

function Segments<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-[13px] font-semibold text-muted-foreground">{label}</legend>
      <div className="flex rounded-full bg-surface-3 p-[3px]">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-9 flex-1 rounded-full text-[13px] font-semibold transition-colors",
              value === o.value ? "bg-card shadow-[0_1px_3px_rgba(16,24,40,.12)]" : "text-muted-foreground",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const SELECT = "h-11 w-full appearance-none rounded-2xl bg-surface-2 px-3.5 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-primary";

/** Настройки переживают закрытие панели, но не перезагрузку страницы. */
let remembered: GuessSettings = GUESS_DEFAULT_SETTINGS;

export function GameTab({ lessonId, onStarted }: { lessonId: string; onStarted: () => void }) {
  const running = useGameStore((s) => s.game !== null && s.game.phase !== "results");
  const { busy, run } = useGameAction(lessonId);
  const [settings, setSettings] = useState(remembered);
  const [opened, setOpened] = useState(false);
  const set = <K extends keyof GuessSettings>(key: K, value: GuessSettings[K]) => {
    remembered = { ...settings, [key]: value };
    setSettings(remembered);
  };

  if (!opened) {
    return (
      <div className="flex flex-col gap-3 px-3.5 pb-4">
        <button
          type="button"
          onClick={() => setOpened(true)}
          className="rounded-[20px] bg-primary p-4 text-left text-primary-foreground transition-colors hover:bg-primary-hover"
        >
          <span className={cn(HEAD, "block text-[30px] leading-none")}>Угадай!</span>
          <span className="mt-2 block text-[13px] opacity-85">Термины школьной программы · 3–10 учеников</span>
        </button>
        <p className="text-center text-[13px] font-semibold text-muted-foreground">Скоро здесь появятся другие игры</p>
      </div>
    );
  }

  const seconds = (list: readonly number[]) => list.map((v) => ({ value: v, label: String(v) }));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 pb-4">
      <div className="flex items-center justify-between">
        <h3 className={cn(HEAD, "text-[26px]")}>Угадай!</h3>
        <button type="button" onClick={() => setOpened(false)} className="text-sm font-semibold text-muted-foreground">
          Назад
        </button>
      </div>
      <ul className="grid grid-cols-3 gap-2 text-center text-xs font-semibold text-muted-foreground">
        {(
          [
            [Gift, "Выбери слово другу"],
            [EyeOff, "Своё не видно"],
            [Lightbulb, "Угадай по подсказкам"],
          ] as const
        ).map(([Icon, label]) => (
          <li key={label} className="flex flex-col items-center gap-1 rounded-2xl bg-surface-2 px-1 py-2">
            <Icon className="size-6 text-primary" aria-hidden />
            {label}
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-[1fr_5.5rem] gap-2">
        <label className="relative">
          <span className="sr-only">Предмет</span>
          <select className={SELECT} value={settings.subject} onChange={(e) => set("subject", e.target.value as GuessSubject)}>
            {Object.entries(SUBJECTS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3.5 size-4" aria-hidden />
        </label>
        <label className="relative">
          <span className="sr-only">Класс</span>
          <select className={SELECT} value={settings.grade} onChange={(e) => set("grade", Number(e.target.value))}>
            {[5, 6, 7, 8, 9].map((g) => (
              <option key={g} value={g}>
                {g} кл.
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-3.5 size-4" aria-hidden />
        </label>
      </div>
      <Segments label="Время на выбор, с" value={settings.chooseSec} options={seconds([15, 30, 45, 60])} onChange={(v) => set("chooseSec", v as GuessSettings["chooseSec"])} />
      <Segments label="Время на ответ, с" value={settings.answerSec} options={seconds([30, 45, 60, 90])} onChange={(v) => set("answerSec", v as GuessSettings["answerSec"])} />
      <Segments
        label="Подсказки"
        value={settings.hints}
        options={[
          { value: "queue", label: "По очереди" },
          { value: "free", label: "Свободно" },
        ]}
        onChange={(v) => set("hints", v)}
      />
      <Segments
        label="Баллы"
        value={settings.scores ? "yes" : "no"}
        options={[
          { value: "yes", label: "Считать" },
          { value: "no", label: "Без баллов" },
        ]}
        onChange={(v) => set("scores", v === "yes")}
      />
      <Button
        variant="primary"
        disabled={busy || running}
        onClick={() => run(() => startGame(lessonId, settings).then(onStarted))}
      >
        {running ? "Игра идёт" : "Открыть игру"}
      </Button>
    </div>
  );
}
