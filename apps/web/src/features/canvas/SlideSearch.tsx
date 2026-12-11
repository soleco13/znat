import { useEffect, useMemo, useState } from "react";
import type { Deck } from "@school/shared";
import { getPdfPageTexts } from "./pdf.js";
import { cn } from "@/lib/utils";

/**
 * Э4.8, §3.5 ТЗ: «текстовый слой из pdftotext -bbox: поиск по презентации».
 * Ищет среди слайдов, уже импортированных на холст (`Board.tsx#slidePages`).
 *
 * Источник текста слайда:
 * - `renderMode: "images"` — серверный текстовый слой (`deck.slides[i].textLayer`,
 *   склеенные слова из `pdftotext -bbox`, Э4.8);
 * - `renderMode: "pdf"` (Э4.7) — сервер текст не извлекает (см. комментарий в
 *   `services/converter/src/convert.ts`), текст берёт сам pdf.js в браузере
 *   (`getPdfPageTexts`, лениво и только когда есть запрос — не парсить 40
 *   страниц ради ленты миниатюр, которая и так уже есть).
 */

type SlideRef = { deckId: string; index: number; pdfUrl?: string };

function slideText(ref: SlideRef, decks: Deck[], pdfTextCache: Record<string, string>): string {
  if (ref.pdfUrl) return pdfTextCache[`${ref.deckId}:${ref.index}`] ?? "";
  const deck = decks.find((d) => d.id === ref.deckId);
  const textLayer = deck?.slides.find((s) => s.index === ref.index)?.textLayer;
  return textLayer ? textLayer.map((b) => b.text).join(" ") : "";
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

export function SlideSearch({
  slides,
  decks,
  onJump,
  className,
}: {
  /** Страницы-слайды сейчас на холсте, в порядке ленты миниатюр. */
  slides: Array<{ pageId: string; slideNumber: number; ref: SlideRef }>;
  decks: Deck[];
  onJump: (pageId: string) => void;
  /** Классы корня; по умолчанию — отступ снизу. */
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [pdfTextCache, setPdfTextCache] = useState<Record<string, string>>({});

  const pdfDeckUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of slides) if (s.ref.pdfUrl) map.set(s.ref.deckId, s.ref.pdfUrl);
    return map;
  }, [slides]);

  useEffect(() => {
    if (query.trim().length < 2) return;
    for (const [deckId, pdfUrl] of pdfDeckUrls) {
      if (`${deckId}:0` in pdfTextCache) continue; // уже проиндексирован (или пуст)
      getPdfPageTexts(pdfUrl)
        .then((texts) => {
          setPdfTextCache((prev) => {
            const next = { ...prev };
            texts.forEach((t, i) => {
              next[`${deckId}:${i}`] = t;
            });
            return next;
          });
        })
        .catch(() => undefined);
    }
  }, [query, pdfDeckUrls, pdfTextCache]);

  if (slides.length === 0) return null;

  const q = query.trim().toLocaleLowerCase("ru");
  const matches =
    q.length < 2
      ? []
      : slides.filter((s) => slideText(s.ref, decks, pdfTextCache).toLocaleLowerCase("ru").includes(q));

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Найти слайд"
        aria-label="Поиск по тексту слайдов"
        className="h-8 w-full min-w-0 rounded-md border border-border bg-card px-2 text-[13px] outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
      />
      {q.length >= 2 && (
        <span className="text-xs text-muted-foreground">
          {matches.length === 0
            ? "Не найдено"
            : `${matches.length} ${plural(matches.length, "совпадение", "совпадения", "совпадений")}:`}
        </span>
      )}
      {matches.length > 0 && (
        // В учебнике на 350 страниц совпадений бывают десятки — свой скролл,
        // чтобы не выдавить миниатюры из колонки.
        <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
          {matches.map((m) => (
            <button
              key={m.pageId}
              onClick={() => onJump(m.pageId)}
              aria-label={`Слайд ${m.slideNumber}`}
              title={`Слайд ${m.slideNumber}`}
              className="rounded-md border border-border bg-card px-1.5 py-0.5 text-xs font-medium tabular-nums transition-colors hover:bg-secondary"
            >
              {m.slideNumber}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
