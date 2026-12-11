import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Plus, Presentation, Trash2, X } from "lucide-react";
import type { Deck, DeckProgressEvent, DeckUploadResponse } from "@school/shared";

import { cn } from "@/lib/utils";
import { apiFetch, apiUpload, ApiError } from "@/shared/api-client";

/**
 * Э4.4/Э4.6, §8.1 ТЗ: презентации урока в боковой панели (вид одобрен
 * 2026-12-11). Нажатие — показать на доске; загрузка — с прогрессом по
 * этапам; удаление — с «Вернуть» (сервер удаляет по истечении паузы).
 */

const ACCEPT =
  ".pptx,.odp,.docx,.pdf," +
  "application/vnd.openxmlformats-officedocument.presentationml.presentation," +
  "application/vnd.oasis.opendocument.presentation," +
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document," +
  "application/pdf";

/** Пауза перед настоящим удалением — время нажать «Вернуть». */
const DELETE_DELAY_MS = 5000;

type DeckView = Pick<DeckProgressEvent, "deckId" | "title" | "status" | "progress" | "slideCount" | "error">;

function fromDeck(d: Deck): DeckView {
  return { deckId: d.id, title: d.title, status: d.status, progress: d.progress, slideCount: d.slideCount, error: d.error };
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

type Upload = {
  name: string;
  /** 0…1 — отправка файла. */
  sent: number;
  /** Ответ сервера получен — дальше статус конвертации по `deckId`. */
  deckId: string | null;
  error: string | null;
  abort: AbortController;
};

export function DeckPanel({
  lessonId,
  decks,
  statuses,
  onBoard,
  onShow,
  onRemoveFromBoard,
  onChanged,
  onNotice,
}: {
  lessonId: string;
  decks: Deck[];
  statuses: Record<string, DeckProgressEvent>;
  /** Презентации, чьи слайды уже на доске. */
  onBoard: ReadonlySet<string>;
  onShow: (deckId: string) => void;
  /** Убрать слайды презентации с доски, сама презентация остаётся в списке. */
  onRemoveFromBoard: (deckId: string) => void;
  onChanged: () => void;
  onNotice: (text: string, undo?: () => void) => void;
}) {
  const [upload, setUpload] = useState<Upload | null>(null);
  // Скрытые здесь до удаления на сервере (и после — до прихода события).
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const pendingDeletes = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const ordered = useMemo(() => {
    const byId = new Map<string, DeckView>();
    for (const d of decks) byId.set(d.id, fromDeck(d));
    for (const ev of Object.values(statuses)) byId.set(ev.deckId, ev);
    for (const id of hidden) byId.delete(id);
    // Загружаемая сейчас — в карточке загрузки, пока не готова.
    if (upload?.deckId && byId.get(upload.deckId)?.status !== "ready") byId.delete(upload.deckId);
    return [...byId.values()].sort((a, b) => a.title.localeCompare(b.title, "ru"));
  }, [decks, statuses, hidden, upload?.deckId]);

  const uploadDeck = upload?.deckId ? (statuses[upload.deckId] ?? decks.map(fromDeck).find((d) => d.deckId === upload.deckId)) : undefined;
  // Готово — карточка загрузки уступает место строке в списке.
  useEffect(() => {
    if (!upload?.deckId || !uploadDeck) return;
    if (uploadDeck.status === "ready") {
      setUpload(null);
      onNotice(`Презентация готова · ${uploadDeck.slideCount} ${plural(uploadDeck.slideCount, "слайд", "слайда", "слайдов")}`);
    } else if (uploadDeck.status === "failed") {
      setUpload((u) => (u ? { ...u, error: uploadDeck.error ?? "Не удалось обработать файл" } : u));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- реагируем только на смену статуса
  }, [upload?.deckId, uploadDeck?.status]);

  // Ушли со страницы, пока шла пауза «Вернуть», — удаляем сразу, иначе презентация осталась бы.
  useEffect(() => {
    const map = pendingDeletes.current;
    return () => {
      for (const [deckId, t] of map) {
        clearTimeout(t);
        void apiFetch(`/lessons/${lessonId}/decks/${deckId}`, { method: "DELETE" }).catch(() => undefined);
      }
      map.clear();
    };
  }, [lessonId]);

  async function start(file: File) {
    const abort = new AbortController();
    setUpload({ name: file.name, sent: 0, deckId: null, error: null, abort });
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiUpload<DeckUploadResponse>(`/lessons/${lessonId}/uploads`, form, {
        signal: abort.signal,
        onProgress: (sent) => setUpload((u) => (u && u.abort === abort ? { ...u, sent } : u)),
      });
      setUpload((u) => (u && u.abort === abort ? { ...u, sent: 1, deckId: res.deckId } : u));
      onChanged();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const message = err instanceof ApiError ? err.message : "Не удалось загрузить файл";
      setUpload((u) => (u && u.abort === abort ? { ...u, error: message } : u));
    }
  }

  function cancelUpload() {
    if (!upload) return;
    upload.abort.abort();
    // Файл уже принят — убрать и с сервера, иначе конвертация доедет и он появится в списке.
    if (upload.deckId) {
      void apiFetch(`/lessons/${lessonId}/decks/${upload.deckId}`, { method: "DELETE" })
        .catch(() => undefined)
        .finally(onChanged);
      setHidden((prev) => new Set(prev).add(upload.deckId!));
    }
    setUpload(null);
  }

  function remove(deckId: string) {
    // Слайды удалённой презентации — сразу с доски: иначе она «удалена», а у класса на экране осталась.
    if (onBoard.has(deckId)) onRemoveFromBoard(deckId);
    setHidden((prev) => new Set(prev).add(deckId));
    const timer = setTimeout(() => {
      pendingDeletes.current.delete(deckId);
      apiFetch(`/lessons/${lessonId}/decks/${deckId}`, { method: "DELETE" })
        .then(onChanged)
        .catch((err: unknown) => {
          // Уже удалена (вторая вкладка) — цель достигнута.
          if (err instanceof ApiError && err.status === 404) return;
          setHidden((prev) => {
            const next = new Set(prev);
            next.delete(deckId);
            return next;
          });
          onNotice("Не удалось удалить презентацию");
        });
    }, DELETE_DELAY_MS);
    pendingDeletes.current.set(deckId, timer);
    onNotice(onBoard.has(deckId) ? "Презентация удалена и убрана с доски" : "Презентация удалена", () => {
      clearTimeout(timer);
      pendingDeletes.current.delete(deckId);
      setHidden((prev) => {
        const next = new Set(prev);
        next.delete(deckId);
        return next;
      });
    });
  }

  const stage = !upload ? 0 : upload.deckId ? 2 : upload.sent >= 1 ? 1 : 0;
  const stageLabel = ["Загрузка", "Проверка файла", "Слайды"][stage];
  const stageDetail =
    stage === 0
      ? `${Math.round((upload?.sent ?? 0) * 100)}%`
      : stage === 2 && uploadDeck?.status === "converting" && uploadDeck.slideCount > 0
        ? `${uploadDeck.progress} из ${uploadDeck.slideCount}`
        : stage === 2
          ? "в очереди"
          : "";
  const fill = (i: number) =>
    i < stage
      ? 1
      : i > stage
        ? 0
        : stage === 0
          ? (upload?.sent ?? 0)
          : stage === 2 && uploadDeck?.status === "converting" && uploadDeck.slideCount > 0
            ? uploadDeck.progress / uploadDeck.slideCount
            : 0.15;

  return (
    <section aria-labelledby="sp-decks" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <h3 id="sp-decks" className="text-[13px] font-semibold text-text-2">
          Презентации
        </h3>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={Boolean(upload && !upload.error)}
          className="flex h-8 items-center gap-1 rounded-full px-2.5 text-[13.5px] font-semibold text-primary transition-colors hover:bg-primary-light disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <Plus className="size-4" aria-hidden />
          Добавить
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void start(file);
          }}
        />
      </div>

      {upload ? (
        <div className="sp-fade flex flex-col gap-2.5 rounded-[20px] bg-primary-light p-3.5" role="status" aria-live="polite">
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1 text-[14.5px] font-semibold text-foreground [overflow-wrap:anywhere]">{upload.name}</span>
            <button
              type="button"
              onClick={cancelUpload}
              aria-label={upload.error ? "Закрыть" : "Отменить загрузку"}
              className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-card"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          {upload.error ? (
            <p className="text-[13px] font-medium text-destructive">{upload.error}</p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-1" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="h-1.5 overflow-hidden rounded-full bg-primary-muted/60">
                    <span
                      className="block h-full rounded-full bg-primary transition-[width] duration-500 ease-ds"
                      style={{ width: `${Math.round(fill(i) * 100)}%` }}
                    />
                  </span>
                ))}
              </div>
              <p className="flex justify-between text-[13px] text-text-2">
                <span className="font-semibold text-primary">{stageLabel}</span>
                <span className="tabular-nums">{stageDetail}</span>
              </p>
            </>
          )}
        </div>
      ) : null}

      {ordered.length === 0 && !upload ? (
        <p className="px-1 text-[13px] text-text-3">.pptx, .pdf, .odp или .docx — слайды станут страницами доски</p>
      ) : null}

      <ul className="flex flex-col gap-1">
        {ordered.map((d) => {
          const shown = onBoard.has(d.deckId);
          const ready = d.status === "ready";
          const sub =
            d.status === "failed"
              ? (d.error ?? "Не удалось обработать файл")
              : !ready
                ? d.status === "converting" && d.slideCount > 0
                  ? `Слайды · ${d.progress} из ${d.slideCount}`
                  : "Готовим слайды…"
                : shown
                  ? "На доске"
                  : `${d.slideCount} ${plural(d.slideCount, "слайд", "слайда", "слайдов")}`;
          return (
            <li key={d.deckId} className="sp-row flex items-center rounded-[18px] transition-colors hover:bg-surface-2">
              <button
                type="button"
                disabled={!ready}
                onClick={() => onShow(d.deckId)}
                className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-[18px] py-2 pl-2 text-left disabled:cursor-default"
              >
                <span
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-[14px]",
                    shown ? "bg-primary text-primary-foreground" : "bg-surface-3 text-text-2",
                  )}
                >
                  {shown ? <Check className="size-[18px]" aria-hidden /> : <Presentation className="size-[18px]" aria-hidden />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col pr-2">
                  <span className="line-clamp-2 text-[14.5px] font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
                    {d.title}
                  </span>
                  <span
                    className={cn(
                      "text-[13px]",
                      d.status === "failed" ? "text-destructive" : shown ? "font-semibold text-primary" : "text-text-2",
                    )}
                  >
                    {sub}
                  </span>
                </span>
              </button>
              {shown ? (
                <button
                  type="button"
                  onClick={() => {
                    onRemoveFromBoard(d.deckId);
                    onNotice("Презентация убрана с доски");
                  }}
                  aria-label={`Убрать с доски «${d.title}»`}
                  className="mr-1 h-9 shrink-0 rounded-full px-3 text-[13px] font-semibold text-primary transition-colors hover:bg-primary-light"
                >
                  Убрать
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => remove(d.deckId)}
                aria-label={`Удалить презентацию «${d.title}»`}
                className="sp-row-action flex h-9 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-card hover:text-destructive"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
