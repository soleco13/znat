import {
  cloneElement,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as MenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, CircleAlert, MoreHorizontal, Search, SlidersHorizontal, X, type LucideIcon } from "lucide-react";
import { create } from "zustand";

import { cn } from "@/lib/utils";
import { ApiError } from "@/shared/api-client";
import type { AsyncState } from "@/shared/hooks/use-async";
import { Loader } from "@/shared/ui/loader";
import { notify } from "@/shared/ui/notify";
import "./admin.css";

/**
 * Детали кабинета администратора (макет 2026-12-24). Главное правило —
 * отзывчивость: любое действие сразу показывает «выполняется», потом «готово»
 * или понятную ошибку; если долго — говорит, что ещё немного.
 */

/** Сколько видно «готово» на кнопке, прежде чем закрыть окно. */
const DONE_MS = 650;
/** После этого времени честно говорим, что дольше обычного. */
const SLOW_MS = 2600;
const CLOSE_MS = 200;

export function errText(e: unknown, fallback = "Не получилось. Попробуйте ещё раз"): string {
  if (e instanceof ApiError) return e.message;
  if (!navigator.onLine) return "Нет интернета. Ничего не изменилось, повторите, когда связь вернётся";
  // `fetch` без ответа сервера бросает TypeError с английским текстом.
  return e instanceof TypeError ? "Нет связи с сервером. Проверьте интернет и повторите" : fallback;
}

// ─── действие с состояниями ─────────────────────────────────────────────

type Phase = "idle" | "busy" | "slow" | "done";

export interface Action {
  /** `false` — форма не прошла проверку: ничего не происходит. */
  act: () => Promise<unknown>;
  busy?: string;
  /** Пустая строка — без «готово»: дальше сразу другой экран. */
  done?: string;
  error?: string;
  then?: () => void;
}

function useRun() {
  const dlg = useContext(DlgCtx);
  const [phase, setPhase] = useState<Phase>("idle");
  const [shake, setShake] = useState(false);
  const running = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useCallback(
    async (a: Action) => {
      if (running.current) return;
      running.current = true;
      const set = (p: Phase) => alive.current && setPhase(p);
      set("busy");
      dlg?.setBusy(true);
      dlg?.setError(null);
      const slow = setTimeout(() => set("slow"), SLOW_MS);
      try {
        const res = await a.act();
        clearTimeout(slow);
        if (res === false) {
          set("idle");
          return;
        }
        if (a.done !== "") {
          set("done");
          await new Promise((r) => setTimeout(r, DONE_MS));
        }
        set("idle");
        dlg?.setBusy(false);
        a.then?.();
      } catch (e) {
        clearTimeout(slow);
        set("idle");
        if (alive.current) {
          setShake(true);
          setTimeout(() => alive.current && setShake(false), 500);
        }
        const text = errText(e, a.error);
        if (dlg && alive.current) dlg.setError(text);
        else notify.error("Не получилось", { text, actions: [{ label: "Повторить", onClick: () => void run(a) }] });
      } finally {
        running.current = false;
        dlg?.setBusy(false);
      }
    },
    [dlg],
  );
  return { phase, shake, run };
}

type Kind = "dark" | "blue" | "soft" | "white" | "ghost" | "card";

export function Btn({
  kind = "dark",
  icon: Icon,
  action,
  className,
  children,
  onClick,
  disabled,
  ...rest
}: { kind?: Kind; icon?: LucideIcon; action?: Action } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { phase, shake, run } = useRun();
  const busy = phase === "busy" || phase === "slow";
  return (
    <button
      type="button"
      className={cn("b", kind, phase === "done" && "did", shake && "shake", className)}
      aria-busy={busy || undefined}
      disabled={disabled || phase !== "idle"}
      onClick={action ? () => void run(action) : onClick}
      {...rest}
    >
      {busy ? <span className="sp" aria-hidden /> : phase === "done" ? <Check className="i" aria-hidden /> : Icon ? <Icon className="i" aria-hidden /> : null}
      <span key={phase} role={phase === "idle" ? undefined : "status"}>
        {phase === "busy" ? (action?.busy ?? "Сохраняем…") : phase === "slow" ? "Ещё немного…" : phase === "done" ? (action?.done ?? "Готово") : children}
      </span>
    </button>
  );
}

/** Круглая кнопка со значком. */
export function Dot({
  icon: Icon,
  label,
  action,
  className,
  onClick,
  disabled,
  ...rest
}: { icon: LucideIcon; label: string; action?: Action } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { phase, shake, run } = useRun();
  const busy = phase === "busy" || phase === "slow";
  return (
    <button
      type="button"
      className={cn("d", phase === "done" && "did", shake && "shake", className)}
      aria-label={busy ? (action?.busy ?? "Выполняем") : label}
      title={label}
      aria-busy={busy || undefined}
      disabled={disabled || phase !== "idle"}
      onClick={action ? () => void run(action) : onClick}
      {...rest}
    >
      {busy ? <span className="sp" aria-hidden /> : phase === "done" ? <Check className="i" aria-hidden /> : <Icon className="i" aria-hidden />}
    </button>
  );
}

// ─── меню ───────────────────────────────────────────────────────────────

export interface MenuItem {
  label: string;
  sub?: string;
  icon?: LucideIcon;
  /** Отмечен — для списков с выбором. */
  on?: boolean;
  onSelect?: () => void;
  /** Действие без окна: крутится и отчитывается сама кнопка меню. */
  action?: Action;
}
export type MenuEntry = MenuItem | "-" | false | null | undefined;

/**
 * Меню за кнопкой. `trigger` не задан — круглая кнопка «…», и она же
 * показывает ход действия, запущенного из меню.
 */
export function Menu({
  items,
  label,
  className,
  trigger,
  header,
  align = "end",
  icon = MoreHorizontal,
}: {
  items: MenuEntry[];
  label: string;
  className?: string;
  trigger?: ReactElement;
  header?: ReactNode;
  align?: "start" | "end";
  icon?: LucideIcon;
}) {
  const { phase, shake, run } = useRun();
  const Icon = icon;
  const busy = phase === "busy" || phase === "slow";
  return (
    <MenuPrimitive.Root modal={false}>
      <MenuPrimitive.Trigger asChild>
        {trigger ?? (
          <button
            type="button"
            className={cn("d", phase === "done" && "did", shake && "shake", className)}
            aria-label={label}
            title={label}
            aria-busy={busy || undefined}
            disabled={phase !== "idle"}
          >
            {busy ? <span className="sp" aria-hidden /> : phase === "done" ? <Check className="i" aria-hidden /> : <Icon className="i" aria-hidden />}
          </button>
        )}
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content className="adm pop" align={align} sideOffset={8} collisionPadding={12} loop>
          {header}
          {items.map((it, i) =>
            !it ? null : it === "-" ? (
              <MenuPrimitive.Separator key={i} />
            ) : (
              <MenuPrimitive.Item
                key={it.label}
                // После закрытия меню: фокус уже на кнопке, окно вернёт его туда же.
                onSelect={() => setTimeout(() => (it.action ? void run(it.action) : it.onSelect?.()), 0)}
              >
                {it.icon ? <it.icon className="i" aria-hidden /> : null}
                <span>
                  {it.label}
                  {it.sub ? <small>{it.sub}</small> : null}
                </span>
                {it.on ? <Check className="i" aria-label="Выбрано" /> : null}
              </MenuPrimitive.Item>
            ),
          )}
        </MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

// ─── окна ───────────────────────────────────────────────────────────────

interface DlgState {
  setBusy: (v: boolean) => void;
  setError: (t: string | null) => void;
  close: () => void;
}
const DlgCtx = createContext<DlgState | null>(null);
const RemoveCtx = createContext<() => void>(() => undefined);

const useStack = create<{ list: { id: number; node: ReactElement }[] }>(() => ({ list: [] }));
let dlgId = 0;

/** Открыть окно из любого места: `openDlg(<Confirm … />)`. Рисует его `DlgHost` в каркасе. */
export function openDlg(node: ReactElement): void {
  useStack.setState((s) => ({ list: [...s.list, { id: ++dlgId, node }] }));
}
export function closeAllDlg(): void {
  useStack.setState({ list: [] });
}

export function DlgHost() {
  const list = useStack((s) => s.list);
  return (
    <>
      {list.map(({ id, node }) => (
        <RemoveCtx.Provider key={id} value={() => useStack.setState((s) => ({ list: s.list.filter((x) => x.id !== id) }))}>
          {cloneElement(node)}
        </RemoveCtx.Provider>
      ))}
    </>
  );
}

/** Закрыть окно, внутри которого лежит компонент. */
export const useCloseDlg = () => useContext(DlgCtx)?.close ?? (() => undefined);

/** Окно растёт из кнопки, которую нажали. */
function growFrom(el: HTMLElement | null): void {
  const from = document.activeElement;
  if (!el || !(from instanceof HTMLElement) || from === document.body || el.contains(from)) return;
  const o = from.getBoundingClientRect();
  const q = el.getBoundingClientRect();
  if (o.width) el.style.transformOrigin = `${o.left + o.width / 2 - q.left}px ${o.top + o.height / 2 - q.top}px`;
}

export function Dlg({
  title,
  second,
  sub,
  foot,
  children,
  className,
  bare,
}: {
  title: string;
  second?: string;
  sub?: ReactNode;
  foot?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Без своей шапки и тела — окно рисует содержимое само (заголовок остаётся для чтения с экрана). */
  bare?: boolean;
}) {
  const remove = useContext(RemoveCtx);
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  const closing = useRef(false);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setOpen(false);
    setTimeout(remove, CLOSE_MS);
  }, [remove]);
  const [ctx] = useState<Omit<DlgState, "close">>(() => ({ setBusy, setError }));
  const value = useRef<DlgState | null>(null);
  value.current ??= { ...ctx, close };

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        // Пока действие идёт, окно не закрыть: иначе непонятно, чем кончилось.
        if (busy) {
          setShake(true);
          setTimeout(() => setShake(false), 420);
        } else close();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="adm scrim">
          <DialogPrimitive.Content
            ref={(el) => {
              if (el && !el.dataset.grown) {
                el.dataset.grown = "1";
                growFrom(el);
              }
            }}
            aria-describedby={undefined}
            // Фокус — самому окну: рамка на крестике до первого Tab только сбивает.
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              const el = e.currentTarget as HTMLElement;
              if (!el.contains(document.activeElement)) el.focus();
            }}
            className={cn("dlg", shake && "shake", className)}
            // Уведомление поверх окна — не «клик мимо».
            onPointerDownOutside={(e) => {
              if ((e.detail.originalEvent.target as HTMLElement).closest("[data-notice]")) e.preventDefault();
            }}
          >
            <DlgCtx.Provider value={value.current}>
              <DialogPrimitive.Close className="d x" aria-label="Закрыть">
                <X className="i" aria-hidden />
              </DialogPrimitive.Close>
              {bare ? (
                <>
                  <DialogPrimitive.Title className="sr">{title}</DialogPrimitive.Title>
                  {children}
                </>
              ) : (
                <>
                  <div className="dh">
                    <DialogPrimitive.Title asChild>
                      <h2>
                        {title}
                        {second ? <i>{second}</i> : null}
                      </h2>
                    </DialogPrimitive.Title>
                    {sub ? <p>{sub}</p> : null}
                  </div>
                  <div className="db">{children}</div>
                  {error ? (
                    <div className="errw">
                      <div className="err" role="alert">
                        <CircleAlert className="i" aria-hidden />
                        <span>{error}</span>
                      </div>
                    </div>
                  ) : null}
                  {foot ? <div className="df">{foot}</div> : null}
                </>
              )}
            </DlgCtx.Provider>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Кнопка, которая закрывает своё окно. */
export function CloseBtn({ children, kind = "soft" }: { children: ReactNode; kind?: Kind }) {
  const close = useCloseDlg();
  return (
    <Btn kind={kind} onClick={close}>
      {children}
    </Btn>
  );
}

/** Кнопка действия в окне: сделала дело — окно закрылось, потом `then`. */
export function DlgBtn({ action, ...rest }: { action: Action } & Parameters<typeof Btn>[0]) {
  const close = useCloseDlg();
  return (
    <Btn
      {...rest}
      action={{
        ...action,
        then: () => {
          close();
          action.then?.();
        },
      }}
    />
  );
}

/** Подтверждение — одно на все опасные действия. */
export function Confirm({ title, second, text, yes, action }: { title: string; second?: string; text: string; yes: string; action: Action }) {
  return (
    <Dlg
      title={title}
      second={second}
      sub={text}
      foot={
        <>
          <DlgBtn action={action}>{yes}</DlgBtn>
          <CloseBtn>Отмена</CloseBtn>
        </>
      }
    />
  );
}

/** Содержимое окна, которое грузится: заглушка, сбой с повтором, данные. */
export function DlgLoad<T>({ q, error, children }: { q: AsyncState<T>; error: string; children: (d: T) => ReactNode }) {
  if (q.data !== null) return <>{children(q.data)}</>;
  if (q.error && !q.loading)
    return (
      <Blank small title={error} act={<Btn kind="soft" onClick={q.reload}>Повторить</Btn>} />
    );
  return (
    <div role="status" style={{ display: "grid", gap: 16 }}>
      <span className="sr">Загружаем</span>
      <Sk w="70%" h={22} r={10} />
      <Sk w="50%" h={22} r={10} />
      <Sk w="62%" h={22} r={10} />
    </div>
  );
}

// ─── поля ───────────────────────────────────────────────────────────────

export function Seg<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly (readonly [T, ReactNode])[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="sg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="c" aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

export function Switch({ on, onChange, children, note, disabled }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode; note?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className="sw" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}>
      <span>{children}</span>
      {note}
      <span className="tg" />
    </button>
  );
}

/** «Ещё» внутри формы: лишнее спрятано, пока не понадобится. */
export function More({ label, children, open, onToggle }: { label: string; children: ReactNode; open?: boolean; onToggle?: (v: boolean) => void }) {
  const [own, setOwn] = useState(false);
  const op = open ?? own;
  return (
    <div className={cn("more", op && "op")}>
      <button type="button" aria-expanded={op} onClick={() => (onToggle ?? setOwn)(!op)}>
        {label}
        <ChevronDown className="i" aria-hidden />
      </button>
      <div className="bx">
        <div>
          <div className="ins">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function Field({ id, label, error, ...rest }: { id: string; label: string; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="f">
      <label htmlFor={id}>{label}</label>
      <input id={id} autoComplete="off" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-e` : undefined} {...rest} />
      {error ? (
        <span className="e" id={`${id}-e`} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** Поиск — круглая кнопка, раскрывается в поле. */
export function Find({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [op, setOp] = useState(Boolean(value));
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLDivElement>(null);
  return (
    <div ref={button} className={cn("find", op && "op")}>
      <Dot
        icon={Search}
        label={placeholder}
        tabIndex={op ? -1 : 0}
        onClick={() => {
          setOp(true);
          input.current?.focus();
        }}
      />
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onChange("");
            setOp(false);
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        tabIndex={op ? 0 : -1}
      />
      <Dot
        icon={X}
        label="Закрыть поиск"
        className="cl"
        onClick={() => {
          onChange("");
          setOp(false);
          button.current?.querySelector("button")?.focus();
        }}
      />
    </div>
  );
}

// ─── фильтры — в отдельном окне ─────────────────────────────────────────

export interface FilterGroup {
  key: string;
  label?: string;
  options: readonly (readonly [string, string, number?])[];
}
export type Filters = Record<string, string>;

export function FilterDot({
  groups,
  value,
  onChange,
  className,
}: {
  groups: (v: Filters) => FilterGroup[];
  value: Filters;
  onChange: (v: Filters) => void;
  className?: string;
}) {
  const on = Object.values(value).some(Boolean);
  return (
    <Dot
      icon={SlidersHorizontal}
      label={on ? "Фильтры включены" : "Фильтры"}
      className={cn(className, on && "on")}
      aria-haspopup="dialog"
      onClick={() => openDlg(<FilterDlg groups={groups} value={value} onChange={onChange} />)}
    />
  );
}

function FilterDlg({ groups, value, onChange }: { groups: (v: Filters) => FilterGroup[]; value: Filters; onChange: (v: Filters) => void }) {
  const [v, setV] = useState(value);
  return (
    <Dlg
      title="Показать"
      foot={
        <FilterFoot onDone={() => onChange(v)} onReset={() => onChange({})} />
      }
    >
      <div className="grp" style={{ gap: 28 }}>
        {groups(v).map((g) => (
          <div className="grp" key={g.key} role="group" aria-label={g.label ?? "Показать"}>
            {g.label ? <span className="lb">{g.label}</span> : null}
            <div className="chips">
              {g.options.map(([id, label, n]) => (
                <Chip key={id} on={(v[g.key] ?? "") === id} onClick={() => setV({ ...v, [g.key]: id })}>
                  {label}
                  {n !== undefined ? <i className="g">&nbsp;{n}</i> : null}
                </Chip>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Dlg>
  );
}

function FilterFoot({ onDone, onReset }: { onDone: () => void; onReset: () => void }) {
  const close = useCloseDlg();
  return (
    <>
      <Btn
        onClick={() => {
          onDone();
          close();
        }}
      >
        Готово
      </Btn>
      <Btn
        kind="ghost"
        onClick={() => {
          onReset();
          close();
        }}
      >
        Сбросить
      </Btn>
    </>
  );
}

// ─── страница ───────────────────────────────────────────────────────────

export const Sk = ({ w, h, r = 28, className }: { w: string; h: number; r?: number; className?: string }) => (
  <span className={cn("sk", className)} style={{ width: w, height: h, borderRadius: r }} />
);

/** Заголовок выезжает строкой. `soft` — вторым тоном. */
export function H1({ children, soft }: { children: ReactNode; soft?: ReactNode }) {
  return (
    <h1>
      <span className="ln">
        <span>
          {children}
          {soft !== undefined ? <i className="g">&nbsp;{soft}</i> : null}
        </span>
      </span>
    </h1>
  );
}

export function Head({ title, soft, children }: { title: ReactNode; soft?: ReactNode; children?: ReactNode }) {
  return (
    <div className="hd">
      <H1 soft={soft}>{title}</H1>
      {children}
    </div>
  );
}

export function Blank({ title, second, act, small }: { title: string; second?: string; act?: ReactNode; small?: boolean }) {
  return (
    <div className={cn("empty", small && "sm")}>
      <h2>
        {title}
        {second ? <i>{second}</i> : null}
      </h2>
      {act}
    </div>
  );
}

function Slow() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOn(true), 1500);
    return () => clearTimeout(t);
  }, []);
  return on ? (
    <div className="slow" role="status">
      <span className="sp" aria-hidden />
      Ещё немного…
    </div>
  ) : null;
}

/** Загрузка страницы: каркас, «ещё немного», сбой с повтором, данные. */
export function Load<T>({ q, skeleton, error, children }: { q: AsyncState<T>; skeleton: ReactNode; error: string; children: (d: T) => ReactNode }) {
  if (q.data !== null) return <>{children(q.data)}</>;
  if (q.error && !q.loading)
    return (
      <Blank
        title={error}
        second={navigator.onLine ? undefined : "нет интернета"}
        act={<Btn onClick={q.reload}>Повторить</Btn>}
      />
    );
  return (
    <div aria-busy="true">
      <span className="sr" role="status">
        Загружаем
      </span>
      {skeleton}
      <Slow />
    </div>
  );
}

export const NothingFound = ({ onReset }: { onReset: () => void }) => (
  <Blank title="Ничего не нашлось" act={<Btn kind="card" onClick={onReset}>Сбросить</Btn>} />
);

/** Длинный список — частями: видно, сколько осталось. */
export function usePaged<T>(items: T[], step: number, resetKey: string): { shown: T[]; more: ReactNode } {
  const [state, setState] = useState({ key: resetKey, n: step });
  const n = state.key === resetKey ? state.n : step;
  const left = items.length - n;
  return {
    shown: items.slice(0, n),
    more:
      left > 0 ? (
        <div className="count">
          <Btn kind="card" onClick={() => setState({ key: resetKey, n: n + step })}>{`Ещё ${Math.min(step, left)} из ${left}`}</Btn>
        </div>
      ) : null,
  };
}

/** Заставка на весь экран, пока открывается пространство или урок. */
export function FullLoader({ label }: { label: string }) {
  return createPortal(
    <div className="adm full" role="status">
      <Loader className="size-[72px]" />
      <span>{label}</span>
    </div>,
    document.body,
  );
}

// ─── буфер обмена ───────────────────────────────────────────────────────

/** Копирование с запасным путём: в браузерах без разрешения буфера `writeText` отказывает. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    t.style.cssText = "position:fixed;opacity:0";
    // В открытом окне фокус держит оно само — поле кладём внутрь.
    (document.querySelector(".adm .dlg") ?? document.body).append(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    if (!ok) throw new Error("copy failed");
  }
}

export const copyAction = (text: string): Action => ({
  act: () => copyText(text),
  busy: "Копируем…",
  done: "Скопировано",
  error: "Браузер не дал скопировать. Выделите ссылку и скопируйте сами",
});

/** Готовая ссылка с кнопкой «Скопировать». */
export function LinkBox({ url }: { url: string }) {
  return (
    <div className="lnk">
      <input className="inp" readOnly value={url} aria-label="Ссылка" onFocus={(e) => e.target.select()} />
      <Btn action={copyAction(url)}>Скопировать</Btn>
    </div>
  );
}
