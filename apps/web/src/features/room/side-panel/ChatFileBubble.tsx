import type { ReactNode } from "react";
import { FileText, RotateCw, X } from "lucide-react";
import type { ChatFile } from "@school/shared";

import { cn } from "@/lib/utils";
import { cancelFile, fileSize, retryFile, sentOf, useChatFiles, type OutgoingFile } from "./chat-files.js";

const RING = 2 * Math.PI * 20.8;
const own = "rounded-[18px] rounded-br-md bg-primary text-primary-foreground";
const theirs = "rounded-[18px] rounded-bl-md bg-surface-2 text-foreground";
const PHOTO = "relative w-[216px] max-w-[85%] overflow-hidden text-[14.5px] leading-snug";
const DOC = "grid w-[252px] max-w-[85%] grid-cols-[44px_minmax(0,1fr)] items-center gap-x-3 py-2.5 pl-2.5 pr-3.5 text-left text-[14.5px] leading-snug";

function Caption({ className, children }: { className: string; children: string }) {
  return children ? <p className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", className)}>{children}</p> : null;
}

function DocText({ name, status }: { name: string; status: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="line-clamp-2 font-semibold leading-[1.3] [overflow-wrap:anywhere]">{name}</span>
      <span className="mt-0.5 block text-[12.5px] tabular-nums opacity-85">{status}</span>
    </span>
  );
}

/** Файл из сообщения: фото — картинкой, PDF — строкой с названием; открываются нажатием. */
export function FileBubble({ file, mine, caption, onOpen }: { file: ChatFile; mine: boolean; caption: string; onOpen: () => void }) {
  const local = useChatFiles((s) => s.previews[file.id]);
  if (!file.url) {
    return (
      <div className={cn(DOC, mine ? own : theirs)}>
        <DocIcon mine={mine} />
        <DocText name={file.name} status="Файл хранился 30 дней и удалён" />
        <Caption className="col-span-2 px-1 pt-2">{caption}</Caption>
      </div>
    );
  }
  if (file.kind === "photo") {
    return (
      <div className={cn(PHOTO, mine ? own : theirs)}>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Открыть фото «${file.name}»`}
          className="block w-full focus-visible:outline focus-visible:outline-[3px] focus-visible:-outline-offset-4 focus-visible:outline-white"
        >
          <img
            src={local ?? file.previewUrl ?? file.url}
            alt=""
            width={file.width ?? undefined}
            height={file.height ?? undefined}
            loading="lazy"
            decoding="async"
            className="block h-auto max-h-[270px] min-h-[90px] w-full object-cover"
          />
        </button>
        <Caption className="px-3.5 pb-[9px] pt-2">{caption}</Caption>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(DOC, mine ? own : theirs, "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary")}
    >
      <DocIcon mine={mine} />
      <DocText name={file.name} status={`PDF · ${fileSize(file.sizeBytes)}`} />
      <Caption className="col-span-2 px-1 pt-2">{caption}</Caption>
    </button>
  );
}

function DocIcon({ mine }: { mine: boolean }) {
  return (
    <span className={cn("flex size-11 items-center justify-center rounded-full", mine ? "bg-white/20" : "bg-primary-light text-primary")}>
      <FileText className="size-5" aria-hidden />
    </span>
  );
}

function statusOf(file: OutgoingFile): string {
  switch (file.state) {
    case "queue":
      return "В очереди";
    case "up":
      return sentOf(file.progress, file.size);
    case "check":
    case "send":
      return "Проверяем…";
    case "failed":
      return fileSize(file.size);
  }
}

/** Свой файл в пути: кольцо хода загрузки с крестиком отмены, после сбоя — «Повторить». */
export function OutgoingBubble({ file }: { file: OutgoingFile }) {
  const failed = file.state === "failed";
  const checking = file.state === "check" || file.state === "send";
  const control = (className: string) =>
    failed && file.rejected ? (
      <span className={cn("flex items-center justify-center rounded-full", className)}>
        <X className="size-5" aria-hidden />
      </span>
    ) : (
      <button
        type="button"
        onClick={() => (failed ? retryFile(file.id) : cancelFile(file.id))}
        aria-label={failed ? `Отправить «${file.name}» ещё раз` : `Отменить отправку «${file.name}»`}
        className={cn(
          "flex items-center justify-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
          className,
        )}
      >
        {failed ? (
          <RotateCw className="size-5" aria-hidden />
        ) : (
          <>
            <svg
              viewBox="0 0 48 48"
              aria-hidden
              className={cn("absolute inset-0 size-full -rotate-90 fill-none stroke-current stroke-[3] [stroke-linecap:round]", checking && "sp-turn")}
            >
              <circle
                cx="24"
                cy="24"
                r="20.8"
                strokeDasharray={RING}
                strokeDashoffset={RING * (1 - (checking ? 0.3 : Math.max(0.02, file.progress)))}
                className="transition-[stroke-dashoffset] duration-200 ease-linear"
              />
            </svg>
            <X className="size-5" aria-hidden />
          </>
        )}
      </button>
    );

  return (
    <div className="sp-rise mt-1 flex flex-col items-end gap-1">
      {file.kind === "photo" ? (
        <div className={cn(PHOTO, own, failed && "bg-destructive/10 text-foreground")}>
          <div className="relative bg-[#101828]">
            <img src={file.preview ?? ""} alt={file.name} className="block max-h-[270px] min-h-[90px] w-full object-cover opacity-[.72]" />
            {control(
              cn(
                "absolute left-1/2 top-1/2 -ml-[26px] -mt-[26px] size-[52px] text-white",
                failed ? "bg-destructive" : "bg-[rgba(16,24,40,.66)] hover:bg-[rgba(16,24,40,.86)]",
              ),
            )}
            {failed ? null : (
              <span className="absolute bottom-2 left-2 rounded-full bg-[rgba(16,24,40,.72)] px-2.5 py-1 text-[12.5px] leading-[1.3] tabular-nums text-white">
                {statusOf(file)}
              </span>
            )}
          </div>
          <Caption className="px-3.5 pb-[9px] pt-2">{file.caption}</Caption>
        </div>
      ) : (
        <div className={cn(DOC, own, failed && "bg-destructive/10 text-foreground")}>
          {control(cn("relative size-11", failed ? "bg-destructive text-white" : "bg-white/20 hover:bg-white/30"))}
          <DocText name={file.name} status={statusOf(file)} />
          <Caption className="col-span-2 px-1 pt-2">{file.caption}</Caption>
        </div>
      )}
      {failed ? (
        <span role="status" className="flex items-center gap-1 text-[12.5px]">
          <span className="text-destructive">Не отправлено</span>
          {file.rejected ? null : (
            <button type="button" onClick={() => retryFile(file.id)} className="h-8 rounded-full px-2 font-semibold text-primary hover:bg-primary-light">
              Повторить
            </button>
          )}
          <button type="button" onClick={() => cancelFile(file.id)} className="h-8 rounded-full px-2 text-text-2 hover:bg-surface-3">
            Удалить
          </button>
        </span>
      ) : null}
    </div>
  );
}
