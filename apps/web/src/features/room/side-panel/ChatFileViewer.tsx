import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Download, Trash2, X } from "lucide-react";
import type { ChatFile, ChatFilePage, ChatMessage } from "@school/shared";

import { cn } from "@/lib/utils";
import { apiFetch } from "../../../shared/api-client.js";
import { formatClock } from "../format.js";

const ACTION =
  "flex size-11 shrink-0 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white";

/** Файл из чата на весь экран: фото целиком, PDF — картинками страниц, оригинал — «Скачать». */
export function ChatFileViewer({
  message,
  file,
  own,
  onDelete,
  onClose,
}: {
  message: ChatMessage;
  file: ChatFile;
  own: boolean;
  /** Только у учителя. */
  onDelete?: () => void;
  onClose: () => void;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="sp-fade fixed inset-0 z-[60] flex flex-col bg-[#0e1118] pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-white outline-none"
        >
          <header className="flex shrink-0 items-center gap-1 py-3 pl-5 pr-3">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-[15px] font-semibold leading-tight">{file.name}</DialogPrimitive.Title>
              <p className="truncate text-[13px] text-white/70">
                {own ? "Вы" : message.authorName} · {formatClock(message.createdAt)}
              </p>
            </div>
            <a href={file.url ?? undefined} download={file.name} aria-label="Скачать" title="Скачать" className={ACTION}>
              <Download className="size-5" aria-hidden />
            </a>
            {onDelete ? (
              <button type="button" onClick={onDelete} aria-label="Удалить у всех" title="Удалить у всех" className={ACTION}>
                <Trash2 className="size-5" aria-hidden />
              </button>
            ) : null}
            <DialogPrimitive.Close aria-label="Закрыть" title="Закрыть" className={ACTION}>
              <X className="size-5" aria-hidden />
            </DialogPrimitive.Close>
          </header>
          {file.kind === "photo" ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
              <img src={file.url ?? ""} alt={file.name} className="max-h-full max-w-full rounded-lg object-contain" />
            </div>
          ) : (
            <div tabIndex={0} aria-label="Страницы документа" className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 outline-none">
              <div className="mx-auto flex max-w-[860px] flex-col gap-3">
                {Array.from({ length: file.pages ?? 0 }, (_, i) => (
                  <PdfPage key={i} lessonId={message.lessonId} fileId={file.id} page={i + 1} total={file.pages ?? 0} />
                ))}
              </div>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Страница запрашивается, когда до неё долистали. */
function PdfPage({ lessonId, fileId, page, total }: { lessonId: string; fileId: string; page: number; total: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "600px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let stale = false;
    setFailed(false);
    apiFetch<ChatFilePage>(`/lessons/${lessonId}/chat-files/${fileId}/pages/${page}`)
      .then((r) => !stale && setUrl(r.url))
      .catch(() => !stale && setFailed(true));
    return () => {
      stale = true;
    };
  }, [near, attempt, lessonId, fileId, page]);

  return (
    <div ref={ref} className={cn("relative w-full overflow-hidden rounded bg-white", !shown && "aspect-[1/1.414]")}>
      {url ? <img src={url} alt={`Страница ${page} из ${total}`} onLoad={() => setShown(true)} onError={() => setFailed(true)} className="block w-full" /> : null}
      {shown ? null : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[14px] text-[#475467]">
          {failed ? (
            <>
              Страница не загрузилась
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="h-11 rounded-full bg-[#f0f2f5] px-5 font-semibold text-[#101828] hover:bg-[#e4e8ee]">
                Повторить
              </button>
            </>
          ) : (
            <span className="sp-pulse">Страница {page}</span>
          )}
        </div>
      )}
    </div>
  );
}
