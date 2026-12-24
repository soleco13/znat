import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal, X } from "lucide-react";

import { cn } from "@/lib/utils";
import "./side-panel.css";

export type PanelTab<K extends string> = { key: K; label: string; badge?: number };
export type PanelMenuItem = { label: string; onSelect: () => void };

/**
 * Каркас боковой панели урока (макет, одобрен 2026-12-11): вкладки
 * сегментом, «⋯» с действиями вкладки — раскрываются полосой ПОД вкладками
 * и сдвигают содержимое (выпадающее меню перекрывало список участников),
 * и место под уведомление панели внизу.
 */
export function PanelShell<K extends string>({
  tabs,
  active,
  onPick,
  menu,
  notice,
  header,
  onClose,
  children,
}: {
  tabs: PanelTab<K>[];
  active: K;
  onPick: (key: K) => void;
  /** Действия активной вкладки; пусто — кнопки «⋯» нет. */
  menu: PanelMenuItem[];
  /** Уведомление панели — в потоке, внизу (у чата — над полем ввода, его рисует сам чат). */
  notice?: ReactNode;
  /** Над вкладками (ручка и заголовок нижнего листа на телефоне). */
  header?: ReactNode;
  /** Крестик справа от вкладок — когда панель лежит поверх урока (телефон горизонтально). */
  onClose?: () => void;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Другая вкладка — другие действия: меню прошлой вкладки не переносим.
  useEffect(() => setMenuOpen(false), [active]);
  const index = Math.max(0, tabs.findIndex((t) => t.key === active));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="flex shrink-0 items-center gap-1 px-2.5 pb-3 pt-2.5">
        <div
          role="tablist"
          aria-label="Боковая панель"
          className="relative grid min-w-0 flex-1 rounded-full bg-surface-3 p-1"
          style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
        >
          <span
            aria-hidden
            className="absolute bottom-1 top-1 rounded-full bg-card shadow-[0_1px_3px_rgba(16,24,40,.12)] transition-[left] duration-300 ease-ds"
            style={{
              width: `calc((100% - 8px) / ${tabs.length})`,
              left: `calc(4px + ${index} * (100% - 8px) / ${tabs.length})`,
            }}
          />
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={t.key === active}
              onClick={() => onPick(t.key)}
              className={cn(
                "relative flex h-9 min-w-0 items-center justify-center gap-1 rounded-full px-0.5 text-[13px] font-semibold tracking-[-0.01em] transition-colors",
                tabs.length > 3 && "px-0 text-[12px] tracking-[-0.025em]",
                t.key === active ? "text-foreground" : "text-text-2 hover:text-foreground",
              )}
            >
              <span className="truncate">{t.label}</span>
              {t.badge ? (
                <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10.5px] font-bold text-primary-foreground">
                  {t.badge > 99 ? "99+" : t.badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
        {menu.length > 0 ? (
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-label="Ещё действия"
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-surface-3",
              menuOpen && "bg-surface-3",
            )}
          >
            <MoreHorizontal className="size-5" aria-hidden />
          </button>
        ) : null}
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель"
            className="-mr-1 flex size-11 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-surface-3"
          >
            <X className="size-5" aria-hidden />
          </button>
        ) : null}
      </div>
      {menuOpen && menu.length > 0 ? (
        <div role="group" aria-label="Действия" className="sp-fade flex shrink-0 flex-wrap gap-1.5 px-3 pb-3">
          {menu.map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => {
                setMenuOpen(false);
                m.onSelect();
              }}
              className="h-9 rounded-full bg-surface-3 px-3.5 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-border active:scale-[.97]"
            >
              {m.label}
            </button>
          ))}
        </div>
      ) : null}
      <div className="min-h-0 flex-1">{children}</div>
      {notice}
    </div>
  );
}

export type PanelNoticeState = { id: number; text: string; undo?: () => void } | null;

/** Уведомление панели: одно за раз, само прячется; «Вернуть» — если действие можно отменить. */
export function usePanelNotice(ttlMs = 4000) {
  const [notice, setNotice] = useState<PanelNoticeState>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setNotice(null);
  }, []);
  const show = useCallback(
    (text: string, undo?: () => void) => {
      if (timer.current) clearTimeout(timer.current);
      const id = ++seq.current;
      setNotice({ id, text, undo });
      timer.current = setTimeout(() => setNotice((n) => (n?.id === id ? null : n)), undo ? ttlMs + 1500 : ttlMs);
    },
    [ttlMs],
  );
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return { notice, show, clear };
}

export function PanelNotice({ notice, onUndo, className }: { notice: PanelNoticeState; onUndo: () => void; className?: string }) {
  if (!notice) return null;
  return (
    <div
      key={notice.id}
      role="status"
      className={cn(
        "sp-rise flex min-h-12 shrink-0 items-center gap-2.5 rounded-2xl bg-ink py-1.5 pl-4 pr-1.5 text-white",
        className,
      )}
    >
      <span className="min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere]">{notice.text}</span>
      {notice.undo ? (
        <button
          type="button"
          onClick={onUndo}
          className="h-9 shrink-0 rounded-full bg-white/15 px-3.5 text-[13.5px] font-semibold transition-colors hover:bg-white/25"
        >
          Вернуть
        </button>
      ) : null}
    </div>
  );
}
