import { useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Disc, DoorOpen, Gift, MessageSquareText, Share2, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";
import { LEAVING_CHIPS, feedbackCopy, type FeedbackPrompt } from "./feedback-copy.js";
// Анимации и пластика — из «Личного кабинета» учителя (account.css, макет 2026-11-28).
import "../account/account.css";

export type FeedbackStep = "ask" | "review" | "leaving" | "thanks";

export interface FeedbackAnswer {
  choice: "review" | "leaving" | "skipped";
  chips: string[];
  comment: string;
}

interface Props {
  prompt: FeedbackPrompt;
  open: boolean;
  /** Ответ или закрытие — окно больше не покажется (решает сервер). */
  onAnswer: (answer: FeedbackAnswer) => Promise<void> | void;
  onClose: () => void;
  /** Только для предпросмотра: с какого шага начать. */
  initialStep?: FeedbackStep;
  initialChoice?: "review" | "leaving";
}

const display = "font-display font-extrabold tracking-[-0.045em]";
const dot = "flex size-11 shrink-0 items-center justify-center rounded-full";

function anim(name: string, dur: number, delay = 0): CSSProperties {
  return { animationName: name, animationDuration: `${dur}s`, animationDelay: `${delay}s` };
}

/** Синяя шапка письма: от кого, и заголовок в два тона — строки выезжают по очереди. */
function Head({ first, second, children }: { first: string; second: string; children?: ReactNode }) {
  return (
    <header className="pf-ease-in-out relative overflow-hidden bg-primary px-5 pb-8 pt-5 text-white sm:px-10 sm:pb-10 sm:pt-8" style={anim("pf-bloom", 1)}>
      {/* Знак Матиса — крупно, за текстом, как водяной знак на бланке */}
      <span aria-hidden className="pf-ease pointer-events-none absolute -bottom-16 -right-10" style={anim("pf-zoom", 1.6)}>
        <BrandMark className="size-56 text-white/[0.07]" />
      </span>
      <p className="flex items-center gap-2.5 pr-14 text-sm font-semibold text-white/70">
        <span className="pf-ease flex size-8 shrink-0 items-center justify-center rounded-full bg-white" style={anim("pf-dot", 0.5, 0.4)}>
          <BrandMark className="size-5 shrink-0 text-primary" />
        </span>
        Александр, основатель Матиса
      </p>
      <DialogPrimitive.Title className={cn(display, "relative mt-7 text-balance text-[30px] leading-[1] sm:text-[40px]")}>
        <span className="block overflow-hidden pb-[0.08em]">
          <span className="pf-ease block" style={anim("pf-line", 0.8, 0.35)}>
            {first}
          </span>
        </span>
        <span className="block overflow-hidden pb-[0.08em] text-white/55">
          <span className="pf-ease block" style={anim("pf-line", 0.8, 0.47)}>
            {second}
          </span>
        </span>
      </DialogPrimitive.Title>
      {children}
    </header>
  );
}

/** Вариант ответа — строка с иконкой и стрелкой, стрелка уезжает вправо при наведении. */
function Choice({
  icon,
  title,
  note,
  onClick,
  accent,
  delay,
}: {
  icon: ReactNode;
  title: string;
  note: string;
  onClick: () => void;
  accent?: boolean;
  delay: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "pf-ease group flex w-full items-center gap-3 rounded-[22px] p-2.5 pr-3.5 text-left transition-colors duration-200 sm:gap-4 sm:p-3 sm:pr-4",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        accent ? "bg-accent hover:bg-primary-muted/60" : "bg-secondary hover:bg-surface-3",
      )}
      style={anim("pf-slide-x", 0.7, delay)}
    >
      <span className={cn(dot, "size-10 sm:size-12", accent ? "bg-primary text-white" : "bg-card text-foreground")}>{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[16px] font-bold leading-snug tracking-[-0.02em] text-foreground sm:text-[16.5px]">{title}</span>
        <span className="text-[13.5px] leading-snug text-muted-foreground sm:text-sm">{note}</span>
      </span>
      <ArrowRight
        className={cn("size-5 shrink-0 transition-transform duration-200 ease-ds group-hover:translate-x-1", accent ? "text-primary" : "text-muted-foreground")}
        aria-hidden
      />
    </button>
  );
}

/**
 * Вместо вариантов ответа у окна-подарка: как включить запись (просто строка)
 * и просьба рассказать о Матисе — нажатие копирует ссылку.
 */
function GiftRows({ copied, onShare }: { copied: boolean; onShare: () => void }) {
  return (
    <>
      <div className="pf-ease flex items-center gap-3 rounded-[22px] bg-secondary p-2.5 pr-3.5 sm:gap-4 sm:p-3 sm:pr-4" style={anim("pf-slide-x", 0.7, 0.7)}>
        <span className={cn(dot, "size-10 bg-card text-foreground sm:size-12")}>
          <Disc className="size-5" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[16px] font-bold leading-snug tracking-[-0.02em] text-foreground sm:text-[16.5px]">10 часов записи в месяц</span>
          <span className="text-[13.5px] leading-snug text-muted-foreground sm:text-sm">Включается в меню урока: «Запись урока»</span>
        </span>
      </div>
      <Choice
        accent
        icon={copied ? <Check className="size-5" aria-hidden /> : <Share2 className="size-5" aria-hidden />}
        title={copied ? "Ссылка скопирована" : "Расскажите о Матисе друзьям"}
        note={copied ? "Отправьте её тем, кто тоже преподаёт" : "Нажмите, и мы скопируем ссылку"}
        onClick={onShare}
        delay={0.8}
      />
      <span className="sr-only" role="status">
        {copied ? "Ссылка скопирована" : ""}
      </span>
    </>
  );
}

function Chips({ options, value, onChange, label }: { options: string[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o, i) => {
        const on = value.includes(o);
        return (
          <button
            key={o}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o) : [...value, o])}
            className={cn(
              "pf-ease inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[14px] font-semibold transition-colors duration-200",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              on ? "bg-primary text-white" : "bg-secondary text-foreground hover:bg-accent",
            )}
            style={anim("pf-pop", 0.45, 0.2 + i * 0.04)}
          >
            {on ? <Check className="pf-ease size-4" style={anim("pf-dot", 0.35)} aria-hidden /> : null}
            {o}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Разовое окно «Как вам Матис?» для тех, кого 07.12 просили об отзыве письмом.
 * Письмо от основателя: синяя шапка с обращением, два варианта ответа и
 * отрывной купон с подарком. Отзыв, «больше не пользуюсь» или «пропустить» —
 * любой путь последний: окно больше не покажется.
 */
export function FeedbackPromptDialog({ prompt, open, onAnswer, onClose, initialStep = "ask", initialChoice }: Props) {
  const copy = feedbackCopy(prompt);
  const [step, setStep] = useState<FeedbackStep>(initialStep);
  const [chips, setChips] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<"review" | "leaving" | null>(initialChoice ?? null);
  const [copied, setCopied] = useState(false);
  const isGift = prompt.variant === "gift_recording";
  const commentId = useId();
  const contentRef = useRef<HTMLDivElement>(null);

  const finish = async (choice: FeedbackAnswer["choice"]) => {
    setSending(true);
    try {
      await onAnswer({ choice, chips, comment: comment.trim() });
    } finally {
      setSending(false);
    }
    if (choice === "skipped") {
      onClose();
      return;
    }
    setSent(choice);
    setStep("thanks");
  };

  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopied(true);
    } catch {
      /* буфер недоступен — оставляем строку как есть, окно не мешаем закрыть */
    }
  };

  const handleOpenChange = (next: boolean) => {
    if (next) return;
    if (step === "thanks") onClose();
    else void finish("skipped");
  };

  const canSend = chips.length > 0 || comment.trim().length > 0;
  const writing = step === "review" || step === "leaving";

  return (
    <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="pf-ease fixed inset-0 z-50 bg-foreground/50 backdrop-blur-[5px]" style={anim("pf-fade", 0.4)} />
        <DialogPrimitive.Content
          ref={contentRef}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            contentRef.current?.focus();
          }}
          className="pf-root fixed inset-0 z-50 overflow-y-auto focus:outline-none"
        >
          <div className="flex min-h-full items-center justify-center p-3 sm:p-6">
            <div
              key={step}
              className="pf-ease relative w-full max-w-[560px] overflow-hidden rounded-[32px] bg-card shadow-[0_32px_80px_-24px_rgba(16,24,40,0.45)]"
              style={anim("pf-rise", 0.8)}
            >
              {step !== "thanks" ? (
                <DialogPrimitive.Close
                  className="pf-ease absolute right-4 top-4 z-10 flex size-11 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:right-6 sm:top-6"
                  style={anim("pf-twist", 0.6, 0.5)}
                  aria-label="Закрыть"
                >
                  <X className="size-5" aria-hidden />
                </DialogPrimitive.Close>
              ) : null}

              {step === "ask" ? (
                <>
                  <Head first={copy.title} second={copy.question} />
                  <div className="px-5 pb-2 pt-6 sm:px-10 sm:pt-8">
                    <p className="pf-ease text-[15.5px] leading-relaxed text-text-2" style={anim("pf-fade", 0.5, 0.6)}>
                      {copy.lead}
                    </p>
                    <div className="mt-6 flex flex-col gap-2.5">
                      {isGift ? (
                        <GiftRows copied={copied} onShare={() => void share()} />
                      ) : (
                        <>
                          <Choice
                            accent
                            icon={<MessageSquareText className="size-5" aria-hidden />}
                            title="Оставить отзыв"
                            note="Пара минут, читаю каждый сам"
                            onClick={() => setStep("review")}
                            delay={0.7}
                          />
                          <Choice
                            icon={<DoorOpen className="size-5" aria-hidden />}
                            title="Больше не пользуюсь Матисом"
                            note="Подскажите почему — это тоже ответ"
                            onClick={() => setStep("leaving")}
                            delay={0.8}
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Отрывной купон: линия отреза с полукруглыми вырезами по краям */}
                  <div className="relative mt-6" aria-hidden>
                    <span className="absolute -left-3 top-1/2 size-6 -translate-y-1/2 rounded-full bg-foreground/50" />
                    <span className="absolute -right-3 top-1/2 size-6 -translate-y-1/2 rounded-full bg-foreground/50" />
                    <div className="mx-6 border-t-2 border-dashed border-[#e7eaef]" />
                  </div>
                  <div className="pf-ease flex flex-wrap items-center gap-3 px-5 py-5 sm:flex-nowrap sm:gap-4 sm:px-10 sm:py-6" style={anim("pf-rise", 0.7, 0.9)}>
                    <span className={cn(dot, "pf-ease size-12 bg-foreground text-white")} style={anim("pf-twist", 0.7, 1)}>
                      <Gift className="size-5" aria-hidden />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={cn(display, "text-[19px] leading-tight tracking-[-0.03em] text-foreground")}>{copy.giftTitle}</span>
                      <span className="text-sm text-muted-foreground">{copy.giftNote}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void finish("skipped")}
                      disabled={sending}
                      className="h-11 w-full shrink-0 rounded-full bg-secondary px-4 text-sm font-semibold text-muted-foreground sm:h-auto sm:w-auto sm:bg-transparent sm:px-3 sm:py-2 transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                    >
                      {isGift ? "Закрыть" : "Пропустить"}
                    </button>
                  </div>
                </>
              ) : null}

              {writing ? (
                <>
                  <Head
                    first={step === "review" ? "Расскажите," : "Жаль,"}
                    second={step === "review" ? "что нравится и что мешает" : "подскажите почему"}
                  />
                  <div className="flex flex-col gap-5 px-5 py-6 sm:px-10 sm:py-8">
                    <Chips
                      label={step === "review" ? "О чём отзыв" : "Почему уходите"}
                      options={step === "review" ? copy.reviewChips : LEAVING_CHIPS}
                      value={chips}
                      onChange={setChips}
                    />
                    <label htmlFor={commentId} className="sr-only">
                      Комментарий
                    </label>
                    <textarea
                      id={commentId}
                      className="pf-ease min-h-[120px] w-full resize-none rounded-[20px] bg-secondary px-5 py-4 text-[15px] text-foreground outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-[3.5px] focus-visible:ring-primary/20"
                      style={anim("pf-fade", 0.5, 0.5)}
                      placeholder={step === "review" ? copy.reviewPlaceholder : "Что было бы для вас важно?"}
                      value={comment}
                      maxLength={2000}
                      onChange={(e) => setComment(e.target.value)}
                    />
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          setChips([]);
                          setStep("ask");
                        }}
                        disabled={sending}
                        className="flex h-12 items-center justify-center gap-2 rounded-full px-4 text-[14.5px] font-semibold text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ArrowLeft className="size-[18px]" aria-hidden />
                        Назад
                      </button>
                      <button
                        type="button"
                        onClick={() => void finish(step)}
                        disabled={!canSend || sending}
                        className="pf-ease flex h-12 items-center justify-center gap-2.5 rounded-full bg-foreground px-7 text-[15px] font-semibold text-white transition-colors hover:bg-[#1d2939] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:bg-foreground/25"
                        style={anim("pf-slide-xr", 0.7, 0.5)}
                      >
                        {sending ? "Отправляем…" : "Отправить"}
                        <ArrowUpRight className="size-[18px]" aria-hidden />
                      </button>
                    </div>
                  </div>
                </>
              ) : null}

              {step === "thanks" ? (
                <div className="pf-ease-in-out relative flex flex-col items-center overflow-hidden bg-primary px-6 pb-8 pt-12 text-center text-white sm:px-10 sm:pb-10" style={anim("pf-bloom", 1)}>
                  <span aria-hidden className="pf-ease pointer-events-none absolute -bottom-20 -left-12" style={anim("pf-zoom", 1.6)}>
                    <BrandMark className="size-64 text-white/[0.07]" />
                  </span>
                  <span className="pf-ease flex size-20 items-center justify-center rounded-full bg-white text-primary" style={anim("pf-dot", 0.6, 0.3)}>
                    <Check className="size-9" strokeWidth={2.75} aria-hidden />
                  </span>
                  <DialogPrimitive.Title className={cn(display, "relative mt-7 text-[30px] leading-[1] sm:text-[40px]")}>
                    <span className="block overflow-hidden pb-[0.08em]">
                      <span className="pf-ease block" style={anim("pf-line", 0.8, 0.45)}>
                        Спасибо, {prompt.firstName}!
                      </span>
                    </span>
                  </DialogPrimitive.Title>
                  <p className="pf-ease relative mt-4 max-w-[400px] text-[15.5px] leading-relaxed text-white/75" style={anim("pf-fade", 0.5, 0.7)}>
                    {sent === "leaving"
                      ? "Учтём каждое слово. Если решите вернуться — уроки, материалы и подарок будут ждать вас."
                      : "Прочитаю лично. Подарок включим в течение дня — он появится в разделе «Тариф»."}
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="pf-ease relative mt-8 flex h-12 items-center gap-2.5 rounded-full bg-white px-7 text-[15px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-primary"
                    style={anim("pf-rise", 0.7, 0.85)}
                  >
                    {sent === "leaving" ? "Закрыть" : "Вернуться в Матис"}
                    <ArrowUpRight className="size-[18px]" aria-hidden />
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
