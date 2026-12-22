import { useEffect, useRef, useState } from "react";
import { ChevronUp, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { SimpleTooltip } from "./tooltip.js";
import { badges, type Notice, type NoticeTone, type Shown } from "./notice-queue.js";
import { closeNotice, hoverNotice, openNotice, useNotices } from "./notify.js";

const EXIT_MS = 240;

const TONE: Record<NoticeTone, string> = {
  plain: "bg-secondary text-foreground",
  blue: "bg-accent text-primary",
  red: "bg-danger-light text-danger",
};

/**
 * Место уведомлений: правый верхний угол, одна карточка. Отступ сверху экран
 * задаёт через `useNoticeOffset` (урок — под шапкой). Уходящая карточка
 * доигрывает своё поверх новой: состояние «улетает» к значку, остальное гаснет.
 */
export function Toaster() {
  const current = useNotices((s) => s.current);
  const last = useRef<Shown | null>(null);
  const [leaving, setLeaving] = useState<{ shown: Shown; fold: boolean } | null>(null);

  useEffect(() => {
    const prev = last.current;
    last.current = current;
    if (!prev || prev.key === current?.key) return;
    setLeaving({ shown: prev, fold: useNotices.getState().active.some((n) => n.id === prev.notice.id) });
  }, [current]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => setLeaving(null), EXIT_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  // Открытую из значка карточку закрывает нажатие мимо неё или Esc.
  const manual = current?.manual ?? false;
  useEffect(() => {
    if (!manual) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest("[data-notice], [data-notice-badge]"))) closeNotice();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeNotice();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [manual]);

  return (
    <section
      aria-label="Уведомления"
      className="pointer-events-none fixed left-3 right-[var(--notice-right,12px)] top-[var(--notice-top-mobile,12px)] z-[100] sm:left-auto sm:right-[var(--notice-right,14px)] sm:top-[var(--notice-top,16px)] sm:w-[420px]"
    >
      {leaving && leaving.shown.key !== current?.key ? (
        <div key={leaving.shown.key} aria-hidden inert className={cn("absolute inset-x-0 top-0", leaving.fold ? "notice-fold" : "notice-out")}>
          <NoticeCard notice={leaving.shown.notice} />
        </div>
      ) : null}
      {current ? (
        <div key={current.key} data-notice={current.notice.id} className="notice-in pointer-events-auto">
          <NoticeCard notice={current.notice} live />
        </div>
      ) : null}
    </section>
  );
}

function NoticeCard({ notice, live = false }: { notice: Notice; live?: boolean }) {
  const { icon: Icon, title, text, tone, actions, badge, level } = notice;
  const touch = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    // Карточка ушла из-под курсора — `pointerleave` не придёт, и время стояло бы дальше.
    if (live) return () => hoverNotice(false);
    return undefined;
  }, [live]);
  return (
    <div
      role={live ? (level === "link" || level === "you" ? "alert" : "status") : undefined}
      onPointerEnter={(e) => live && e.pointerType === "mouse" && hoverNotice(true)}
      onPointerLeave={(e) => live && e.pointerType === "mouse" && hoverNotice(false)}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(e) => {
        // Смахнули вверх или вбок.
        const t = e.changedTouches[0];
        const from = touch.current;
        touch.current = null;
        if (t && from && (from.y - t.clientY > 30 || Math.abs(t.clientX - from.x) > 60)) closeNotice();
      }}
      className="grid touch-none grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-3.5 rounded-[28px] bg-card p-4 text-foreground shadow-[0_24px_56px_-16px_rgba(16,24,40,.32),0_2px_8px_rgba(16,24,40,.06)] short:p-3"
    >
      <span className={cn("flex size-11 items-center justify-center self-start rounded-full", TONE[tone])}>
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="line-clamp-3 text-[15px] font-semibold leading-[1.35] [overflow-wrap:anywhere]">{title}</p>
        {text ? <p className="mt-0.5 line-clamp-2 text-sm leading-[1.4] text-muted-foreground [overflow-wrap:anywhere]">{text}</p> : null}
      </div>
      <button
        type="button"
        onClick={closeNotice}
        aria-label={badge ? "Свернуть уведомление" : "Закрыть уведомление"}
        className="my-1 flex size-9 items-center justify-center self-start rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[18px]"
      >
        {badge ? <ChevronUp aria-hidden /> : <X aria-hidden />}
      </button>
      {actions.length > 0 ? (
        <div className="col-span-full mt-3 flex gap-2 sm:col-start-2 short:mt-2">
          {actions.slice(0, 2).map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                a.onClick();
                if (!a.keepOpen) closeNotice();
              }}
              className={cn(
                "h-10 flex-1 whitespace-nowrap rounded-full px-[18px] text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 sm:flex-none",
                a.primary
                  ? "bg-primary text-primary-foreground hover:bg-primary-hover"
                  : "bg-secondary text-foreground hover:bg-[#e4e8ee]",
              )}
            >
              {a.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const LOOK: Record<NonNullable<Notice["badge"]>["look"], string> = {
  white: "bg-card hover:bg-surface-2",
  dark: "bg-foreground text-white hover:bg-[#1d2939]",
  blue: "bg-primary text-primary-foreground hover:bg-primary-hover",
};

/** Свёрнутые состояния — ряд круглых значков. Нажатие раскрывает карточку, второе — сворачивает. */
export function NoticeBadges({ compact = false, className }: { compact?: boolean; className?: string }) {
  const state = useNotices();
  const list = badges(state);
  if (list.length === 0) return null;
  return (
    <div className={cn("flex shrink-0 items-center", compact ? "gap-1.5" : "gap-2", className)}>
      {list.map(({ id, icon: Icon, tone, badge }) => {
        if (!badge) return null;
        const count = badge.count ?? 0;
        const label = count > 1 ? `${badge.label}: ${count}` : badge.label;
        const open = state.current?.notice.id === id;
        return (
          <SimpleTooltip key={id} content={label} side="bottom">
            <button
              type="button"
              data-notice-badge={id}
              aria-label={label}
              aria-expanded={open}
              onClick={() => openNotice(id)}
              className={cn(
                "notice-badge pointer-events-auto relative inline-flex items-center justify-center gap-2 rounded-full text-sm font-semibold shadow-[0_4px_14px_rgba(16,24,40,.08),0_1px_3px_rgba(16,24,40,.06)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [&_svg]:size-[18px]",
                compact ? "h-9 min-w-9" : "h-10 min-w-10",
                LOOK[badge.look],
                badge.look === "white" && (tone === "red" ? "text-danger" : tone === "blue" ? "text-primary" : "text-foreground"),
                badge.text && !compact && "px-3.5",
                open && "ring-2 ring-primary ring-offset-2",
              )}
            >
              <Icon aria-hidden />
              {badge.text && !compact ? badge.text : null}
              {count > 1 ? (
                <span
                  aria-hidden
                  className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-card px-[5px] text-xs font-bold leading-none text-primary shadow-[0_1px_4px_rgba(16,24,40,.24)]"
                >
                  {count}
                </span>
              ) : null}
            </button>
          </SimpleTooltip>
        );
      })}
    </div>
  );
}
