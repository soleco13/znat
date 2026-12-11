import type { FormEvent, ReactNode, RefObject } from "react";
import { ArrowUp } from "lucide-react";
import type { ChatMessage } from "@school/shared";

import { cn } from "@/lib/utils";
import { formatClock } from "../format.js";

export type PendingChat = { id: string; body: string; failed?: boolean };

/**
 * Вкладка «Чат» боковой панели (макет одобрен 2026-12-11): свои сообщения —
 * синие справа, чужие — серые слева; подпись «автор · время» только у
 * первого в серии. Уведомление панели — над полем ввода, в потоке.
 */
export function ChatPanel({
  messages,
  pending,
  selfId,
  isTeacher,
  locked,
  draft,
  onDraft,
  onSend,
  onRetry,
  onDiscard,
  endRef,
  notice,
}: {
  messages: ChatMessage[];
  pending: PendingChat[];
  selfId: string | undefined;
  isTeacher: boolean;
  locked: boolean;
  draft: string;
  onDraft: (value: string) => void;
  onSend: (e: FormEvent) => void;
  onRetry: (id: string, body: string) => void;
  onDiscard: (id: string) => void;
  endRef: RefObject<HTMLDivElement | null>;
  notice?: ReactNode;
}) {
  const mine = (m: ChatMessage) => Boolean(selfId) && (m.authorId ?? m.userId) === selfId;
  const empty = messages.length === 0 && pending.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {empty ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-8 text-center">
          <span className="text-[15px] font-semibold text-foreground">Сообщений пока нет</span>
          <span className="text-[13.5px] text-text-2 [text-wrap:pretty]">
            {isTeacher ? "Сюда ученики пишут вопросы, не перебивая урок" : "Напишите вопрос — его увидит весь класс"}
          </span>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 pt-1 [scrollbar-width:thin]" aria-live="polite">
          <div className="flex flex-col gap-1">
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const own = mine(m);
              const continued =
                prev !== undefined && prev.authorName === m.authorName && (prev.authorId ?? prev.userId) === (m.authorId ?? m.userId);
              return (
                <div key={m.id} className={cn("flex flex-col gap-1", own ? "items-end" : "items-start", !continued && i > 0 && "mt-2.5")}>
                  {continued ? null : (
                    <span className="max-w-full truncate px-1 text-[12.5px] text-text-2">
                      {own ? "Вы" : m.authorName} · {formatClock(m.createdAt)}
                    </span>
                  )}
                  <Bubble own={own}>{m.body}</Bubble>
                </div>
              );
            })}
            {pending.map((m) => (
              <div key={m.id} className="mt-1 flex flex-col items-end gap-1">
                <Bubble own className={m.failed ? "bg-destructive/10 text-foreground" : "opacity-60"}>
                  {m.body}
                </Bubble>
                {m.failed ? (
                  <span className="flex items-center gap-1 text-[12.5px]">
                    <span className="text-destructive">Не отправлено</span>
                    <button
                      type="button"
                      onClick={() => onRetry(m.id, m.body)}
                      className="h-7 rounded-full px-2 font-semibold text-primary hover:bg-primary-light"
                    >
                      Повторить
                    </button>
                    <button
                      type="button"
                      onClick={() => onDiscard(m.id)}
                      className="h-7 rounded-full px-2 text-text-2 hover:bg-surface-3"
                    >
                      Удалить
                    </button>
                  </span>
                ) : (
                  <span className="px-1 text-[12px] text-text-3">Отправляется…</span>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>
        </div>
      )}

      {notice ? <div className="shrink-0 px-3 pb-2">{notice}</div> : null}

      {locked && !isTeacher ? (
        <p role="status" className="mx-3 mb-3 shrink-0 rounded-[18px] bg-surface-2 px-4 py-3 text-[13.5px] text-text-2">
          Учитель закрыл чат — сообщения можно только читать
        </p>
      ) : (
        <form onSubmit={onSend} className="flex shrink-0 items-center gap-2 px-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <input
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            placeholder="Сообщение классу"
            aria-label="Сообщение классу"
            maxLength={2000}
            className="h-12 min-w-0 flex-1 rounded-full bg-surface-3 px-4 text-[14.5px] text-foreground outline-none transition-shadow placeholder:text-text-3 focus:shadow-[0_0_0_2px_hsl(var(--primary))]"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label="Отправить"
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:bg-primary-muted disabled:hover:bg-primary-muted"
          >
            <ArrowUp className="size-5" aria-hidden />
          </button>
        </form>
      )}
    </div>
  );
}

function Bubble({ own, className, children }: { own?: boolean; className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "max-w-[85%] whitespace-pre-wrap rounded-[18px] px-3.5 py-2 text-[14.5px] leading-snug [overflow-wrap:anywhere]",
        own ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-surface-2 text-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}
