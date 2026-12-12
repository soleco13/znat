import { forwardRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { SCHOOL_SUBJECTS } from "@school/shared";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";
// Анимации и пластика — из «Личного кабинета» учителя (макет 2026-11-28).
import "../account/account.css";
import "./methodist.css";

/**
 * Общие детали кабинета методиста (макет 2026-12-12): плитки 28px без рамок,
 * заголовки Manrope в два тона, кнопки-таблетки, синие окна со знаком Матиса —
 * тот же язык, что «Личный кабинет» и окно «Как вам Матис?».
 */

export function anim(name: string, dur: number, delay = 0): CSSProperties {
  return { animationName: name, animationDuration: `${dur}s`, animationDelay: `${delay}s` };
}

export const display = "font-display font-extrabold tracking-[-0.045em]";

export const SUBJECT_OTHER = "Другое";
export const SUBJECT_OPTIONS = [...SCHOOL_SUBJECTS, SUBJECT_OTHER] as const;

const SUBJECT_COLORS: Record<string, string> = {
  "Математика": "#1d4ed8",
  "Алгебра": "#1d4ed8",
  "Геометрия": "#0f766e",
  "Русский язык": "#6d28d9",
  "Литература": "#9d174d",
  "Английский язык": "#0e7490",
  "Физика": "#1e3a8a",
  "Химия": "#b45309",
  "Биология": "#4d7c0f",
  "Окружающий мир": "#4d7c0f",
  "География": "#a16207",
  "История": "#9a3412",
  "Обществознание": "#9a3412",
  "Информатика": "#0369a1",
};

/** Цвет предмета: школьные — закреплённый, прочие — серый. Тёмные тона, белый текст читается. */
export function subjectColor(subject: string): string {
  return SUBJECT_COLORS[subject.trim()] ?? "#475467";
}

export function subjectInitial(subject: string): string {
  const s = subject.trim();
  if (s === "Английский язык") return "En";
  if (s === "Русский язык") return "Ру";
  return (s[0] ?? "?").toUpperCase();
}

/** «8 класс», «5–9 класс» (подряд), «7, 9 класс». */
export function gradesLabel(grades: number[]): string {
  if (grades.length === 0) return "";
  const g = [...grades].sort((a, b) => a - b);
  if (g.length === 1) return `${g[0]} класс`;
  const run = g.every((v, i) => i === 0 || v === g[i - 1]! + 1);
  return run ? `${g[0]}–${g[g.length - 1]} класс` : `${g.join(", ")} класс`;
}

export function plural(n: number, forms: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1];
  return forms[2];
}

/** «сегодня, 14:20», «вчера», «9 декабря». */
export function whenLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff === 0) return `сегодня, ${d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
  if (diff === 1) return "вчера";
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

// ─── кнопки ─────────────────────────────────────────────────────────────

type PillVariant = "dark" | "blue" | "white" | "soft" | "ghost" | "danger";

const PILL_BASE =
  "inline-flex shrink-0 items-center justify-center gap-2.5 whitespace-nowrap rounded-full font-semibold transition-[background-color,color,opacity,transform] duration-200 ease-ds focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 aria-busy:cursor-progress aria-busy:opacity-100";

const PILL_VARIANT: Record<PillVariant, string> = {
  dark: "bg-foreground text-white enabled:hover:bg-[#1d2939]",
  blue: "bg-primary text-white enabled:hover:bg-primary-hover",
  white: "bg-white text-foreground enabled:hover:bg-white/90",
  soft: "bg-secondary text-foreground enabled:hover:bg-surface-3",
  ghost: "text-muted-foreground enabled:hover:bg-secondary enabled:hover:text-foreground",
  danger: "text-destructive enabled:hover:bg-destructive/10",
};

export function pill(variant: PillVariant = "dark", size: "md" | "sm" = "md"): string {
  return cn(PILL_BASE, PILL_VARIANT[variant], size === "md" ? "h-12 px-6 text-[15px]" : "h-10 px-4 text-sm gap-2");
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-[18px] shrink-0 animate-spin rounded-full border-[2.5px] border-current border-r-transparent", className)}
    />
  );
}

/** Кнопка-таблетка с состоянием «идёт процесс»: спиннер и слово, что сейчас происходит. */
export const Pill = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: PillVariant;
    size?: "md" | "sm";
    busy?: boolean;
    busyLabel?: string;
  }
>(function Pill({ variant = "dark", size = "md", busy, busyLabel, className, children, disabled, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      className={cn(pill(variant, size), className)}
      {...rest}
    >
      {busy ? (
        <>
          <Spinner />
          {busyLabel ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
});

/** Круглая кнопка-значок (как стрелки в «Личном кабинете»). */
export const DotButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "soft" | "card"; size?: "md" | "sm"; label: string }
>(function DotButton({ tone = "soft", size = "md", label, className, children, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,transform] duration-200 ease-ds focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.94]",
        size === "md" ? "size-11" : "size-9",
        tone === "soft" ? "bg-secondary text-foreground hover:bg-surface-3" : "bg-card text-foreground hover:bg-secondary",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

/** Кнопка-фильтр (предмет, класс). `pressed` — выбран. */
export function Chip({
  pressed,
  onClick,
  children,
  tone = "card",
  className,
  ...rest
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  tone?: "card" | "soft";
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[14px] font-semibold transition-[background-color,color,transform] duration-200 ease-ds focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96]",
        pressed
          ? tone === "soft"
            ? "bg-primary text-white"
            : "bg-foreground text-white"
          : tone === "soft"
            ? "bg-secondary text-foreground hover:bg-accent"
            : "bg-card text-foreground hover:bg-accent",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Переключатель-сегмент на белой подложке (вкладки «Опубликованные / Архив», «Правка / Ученик»). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex gap-1 rounded-full bg-card p-[5px]", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-10 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-[14px] font-semibold transition-[background-color,color] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === o.value ? "bg-foreground text-white" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ─── окно в духе «Как вам Матис?» ───────────────────────────────────────

/**
 * Окно методиста: синяя шапка со знаком Матиса и заголовком в два тона,
 * белое тело. Закрытие — крестик, Esc или клик мимо.
 */
export function MDialog({
  open,
  onOpenChange,
  first,
  second,
  children,
  wide,
  dismissable = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  first: string;
  second?: string;
  children: ReactNode;
  wide?: boolean;
  /** `false` — пока идёт процесс, окно не закрыть мимо. */
  dismissable?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => (o || dismissable) && onOpenChange(o)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="pf-ease fixed inset-0 z-50 bg-foreground/50 backdrop-blur-[5px]" style={anim("pf-fade", 0.3)} />
        <DialogPrimitive.Content aria-describedby={undefined} className="pf-root fixed inset-0 z-50 overflow-y-auto focus:outline-none">
          <div
            className="flex min-h-full items-center justify-center p-3 sm:p-6"
            onPointerDown={(e) => {
              if (e.target === e.currentTarget && dismissable) onOpenChange(false);
            }}
          >
            <div
              className={cn(
                "pf-ease relative w-full overflow-hidden rounded-[32px] bg-card shadow-[0_32px_80px_-24px_rgba(16,24,40,0.45)]",
                wide ? "max-w-[860px]" : "max-w-[600px]",
              )}
              style={anim("pf-rise", 0.6)}
            >
              {dismissable ? (
                <DialogPrimitive.Close
                  className="pf-ease absolute right-4 top-4 z-10 flex size-11 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:right-6 sm:top-6"
                  style={anim("pf-twist", 0.6, 0.3)}
                  aria-label="Закрыть"
                >
                  <X className="size-5" aria-hidden />
                </DialogPrimitive.Close>
              ) : null}
              <header className="pf-ease-in-out relative overflow-hidden bg-primary px-5 pb-7 pt-6 text-white sm:px-10 sm:pb-9 sm:pt-8" style={anim("pf-bloom", 0.9)}>
                <span aria-hidden className="pf-ease pointer-events-none absolute -bottom-16 -right-10" style={anim("pf-zoom", 1.6)}>
                  <BrandMark className="size-56 text-white/[0.08]" />
                </span>
                <DialogPrimitive.Title className={cn(display, "relative pr-14 text-balance text-[30px] leading-[1] sm:text-[40px]")}>
                  <span className="block overflow-hidden pb-[0.08em]">
                    <span className="pf-ease block" style={anim("pf-line", 0.8, 0.25)}>
                      {first}
                    </span>
                  </span>
                  {second ? (
                    <span className="block overflow-hidden pb-[0.08em] text-white/55">
                      <span className="pf-ease block" style={anim("pf-line", 0.8, 0.35)}>
                        {second}
                      </span>
                    </span>
                  ) : null}
                </DialogPrimitive.Title>
              </header>
              <div className="flex flex-col gap-6 px-5 py-6 sm:px-10 sm:py-8">{children}</div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-semibold text-muted-foreground">
      {children}
    </label>
  );
}

export const textInput =
  "h-14 w-full rounded-[20px] bg-secondary px-5 text-[17px] font-semibold text-foreground outline-none transition-shadow placeholder:font-medium placeholder:text-text-3 focus-visible:ring-[3.5px] focus-visible:ring-primary/20";
