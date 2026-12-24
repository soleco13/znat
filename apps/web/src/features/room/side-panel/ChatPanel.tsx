import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUp, FileText, Paperclip, X } from "lucide-react";
import type { ChatMessage } from "@school/shared";

import { cn } from "@/lib/utils";
import { formatClock } from "../format.js";
import { FileBubble, OutgoingBubble } from "./ChatFileBubble.js";
import { ChatFileViewer } from "./ChatFileViewer.js";
import { CHAT_FILE_ACCEPT, fileSize, pickFiles, sendPicked, unpick, useChatFiles } from "./chat-files.js";

export type PendingChat = { id: string; body: string; at: number; failed?: boolean };

/** Ближе этого к концу ленты — держимся за новые сообщения; отлистали выше — не дёргаем. */
const STICK_PX = 80;

/**
 * Вкладка «Чат» боковой панели (макет одобрен 2026-12-11): свои сообщения —
 * синие справа, чужие — серые слева; подпись «автор · время» только у
 * первого в серии. Уведомление панели — над полем ввода, в потоке.
 * Фото и PDF (макет одобрен 2026-12-24) — скрепкой, вставкой или перетаскиванием.
 */
export function ChatPanel({
  messages,
  pending,
  selfId,
  isTeacher,
  locked,
  filesLocked,
  draft,
  onDraft,
  onSend,
  onRetry,
  onDiscard,
  onDeleteMessage,
  onProblem,
  notice,
}: {
  messages: ChatMessage[];
  pending: PendingChat[];
  selfId: string | undefined;
  isTeacher: boolean;
  locked: boolean;
  /** Учитель запретил ученикам отправлять файлы. */
  filesLocked: boolean;
  draft: string;
  onDraft: (value: string) => void;
  onSend: (e: FormEvent) => void;
  onRetry: (id: string, body: string) => void;
  onDiscard: (id: string) => void;
  /** Удалить сообщение у всех — только у учителя. */
  onDeleteMessage?: (message: ChatMessage) => void;
  onProblem: (text: string) => void;
  notice?: ReactNode;
}) {
  const mine = (m: ChatMessage) => Boolean(selfId) && (m.authorId ?? m.userId) === selfId;
  const picked = useChatFiles((s) => s.picked);
  const outgoing = useChatFiles((s) => s.outgoing);
  const empty = messages.length === 0 && pending.length === 0 && outgoing.length === 0;
  const canAttach = !(locked || filesLocked) || isTeacher;

  const [openId, setOpenId] = useState<string | null>(null);
  const opened = openId ? messages.find((m) => m.id === openId && m.file?.url) : undefined;

  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const textInput = useRef<HTMLInputElement>(null);
  const take = (files: Iterable<File>) => {
    const problem = pickFiles(files);
    if (problem) onProblem(problem);
    textInput.current?.focus();
  };

  const log = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const toEnd = () => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  };
  // Своё сообщение или файл — к концу, даже если лента отлистана вверх.
  const ownCount = pending.length + outgoing.length;
  const lastOwnCount = useRef(ownCount);
  useLayoutEffect(() => {
    if (ownCount > lastOwnCount.current) stick.current = true;
    lastOwnCount.current = ownCount;
    if (stick.current) toEnd();
  }, [messages, ownCount]);
  // Догрузилась картинка, вырос лоток с файлами — конец ленты остаётся на виду.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (stick.current) toEnd();
    });
    if (log.current) observer.observe(log.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [empty]);

  const submit = (e: FormEvent) => {
    if (picked.length === 0) return onSend(e);
    e.preventDefault();
    sendPicked(draft.trim());
    onDraft("");
  };

  const unsent = [
    ...pending.map((m) => ({ at: m.at, id: m.id, node: <PendingText key={m.id} message={m} onRetry={onRetry} onDiscard={onDiscard} /> })),
    ...outgoing.map((f) => ({ at: f.at, id: f.id, node: <OutgoingBubble key={f.id} file={f} /> })),
  ].sort((a, b) => a.at - b.at);

  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onPaste={(e) => {
        if (!canAttach || e.clipboardData.files.length === 0) return;
        e.preventDefault();
        take(e.clipboardData.files);
      }}
      onDragOver={(e) => {
        if (!canAttach || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (!canAttach || e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        take(e.dataTransfer.files);
      }}
    >
      {empty ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 px-8 text-center">
          <span className="text-[15px] font-semibold text-foreground">Сообщений пока нет</span>
          <span className="text-[13.5px] text-text-2 [text-wrap:pretty]">
            {isTeacher ? "Сюда ученики пишут вопросы, не перебивая урок" : "Напишите вопрос — его увидит весь класс"}
          </span>
        </div>
      ) : (
        <div
          ref={log}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX;
          }}
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-3 pt-1 [scrollbar-width:thin]"
          aria-live="polite"
        >
          <div ref={content} className="flex flex-col gap-1">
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
                  {m.file ? (
                    <FileBubble file={m.file} mine={own} caption={m.body} onOpen={() => setOpenId(m.id)} />
                  ) : (
                    <Bubble own={own}>{m.body}</Bubble>
                  )}
                </div>
              );
            })}
            {unsent.map((m) => m.node)}
          </div>
        </div>
      )}

      {notice ? <div className="shrink-0 px-3 pb-2">{notice}</div> : null}

      {locked && !isTeacher ? (
        <p role="status" className="mx-3 mb-3 shrink-0 rounded-[18px] bg-surface-2 px-4 py-3 text-[13.5px] text-text-2">
          Учитель закрыл чат — сообщения можно только читать
        </p>
      ) : (
        <form onSubmit={submit} className="flex shrink-0 items-end gap-2 px-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <div className="min-w-0 flex-1 rounded-[24px] bg-surface-3 transition-shadow focus-within:shadow-[0_0_0_2px_hsl(var(--primary))]">
            {picked.length > 0 ? <Tray /> : null}
            <div className="flex items-center">
              {canAttach ? (
                <>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    aria-label="Прикрепить фото или PDF"
                    title="Прикрепить фото или PDF"
                    className="flex h-12 w-11 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-primary"
                  >
                    <Paperclip className="size-5" aria-hidden />
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept={CHAT_FILE_ACCEPT}
                    hidden
                    onChange={(e) => {
                      if (e.target.files) take([...e.target.files]);
                      e.target.value = "";
                    }}
                  />
                </>
              ) : null}
              <input
                ref={textInput}
                value={draft}
                onChange={(e) => onDraft(e.target.value)}
                placeholder={picked.length > 0 ? "Добавить подпись" : "Сообщение классу"}
                aria-label={picked.length > 0 ? "Подпись к файлу" : "Сообщение классу"}
                maxLength={2000}
                className={cn(
                  "h-12 min-w-0 flex-1 bg-transparent pr-4 text-[14.5px] text-foreground outline-none placeholder:text-text-3",
                  !canAttach && "pl-4",
                )}
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={!draft.trim() && picked.length === 0}
            aria-label="Отправить"
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary-hover disabled:bg-primary-muted disabled:hover:bg-primary-muted"
          >
            <ArrowUp className="size-5" aria-hidden />
          </button>
        </form>
      )}

      {dragging ? (
        <div className="sp-fade pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-[18px] bg-primary-light p-6 text-center text-base font-semibold text-primary">
          Отпустите, чтобы прикрепить
        </div>
      ) : null}

      {opened?.file ? (
        <ChatFileViewer
          message={opened}
          file={opened.file}
          own={mine(opened)}
          onClose={() => setOpenId(null)}
          onDelete={
            onDeleteMessage
              ? () => {
                  setOpenId(null);
                  onDeleteMessage(opened);
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

/** Выбранные файлы над полем ввода: посмотреть, убрать лишний, подписать. */
function Tray() {
  const picked = useChatFiles((s) => s.picked);
  return (
    <div className="flex gap-2 overflow-x-auto px-2 pb-0.5 pt-3 [scrollbar-width:none]">
      {picked.map((f) => (
        <div
          key={f.id}
          className={cn(
            "sp-rise relative h-[68px] shrink-0 overflow-hidden rounded-[14px]",
            f.kind === "photo" ? "w-[68px]" : "flex w-[158px] items-center gap-2.5 bg-card pl-2.5 pr-[30px]",
          )}
        >
          {f.kind === "photo" ? (
            <img src={f.preview ?? ""} alt={f.name} className="size-full object-cover" />
          ) : (
            <>
              <FileText className="size-5 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 text-[12.5px] leading-[1.3]">
                <span className="line-clamp-2 font-semibold [overflow-wrap:anywhere]">{f.name}</span>
                <span className="text-text-2">{fileSize(f.size)}</span>
              </span>
            </>
          )}
          <button
            type="button"
            onClick={() => unpick(f.id)}
            aria-label={`Убрать «${f.name}»`}
            className="group absolute right-0 top-0 flex size-8 items-center justify-center text-white focus-visible:outline-none"
          >
            <span className="flex size-6 items-center justify-center rounded-full bg-[rgba(16,24,40,.72)] group-focus-visible:shadow-[0_0_0_2px_hsl(var(--primary))]">
              <X className="size-3.5" aria-hidden />
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}

function PendingText({
  message: m,
  onRetry,
  onDiscard,
}: {
  message: PendingChat;
  onRetry: (id: string, body: string) => void;
  onDiscard: (id: string) => void;
}) {
  return (
    <div className="mt-1 flex flex-col items-end gap-1">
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
          <button type="button" onClick={() => onDiscard(m.id)} className="h-7 rounded-full px-2 text-text-2 hover:bg-surface-3">
            Удалить
          </button>
        </span>
      ) : (
        <span className="px-1 text-[12px] text-text-3">Отправляется…</span>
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
