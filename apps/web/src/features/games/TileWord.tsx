import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { inGameWindow, useGameStore } from "./game-store.js";

/** Отступ сверху, высота и предел кегля по размеру плитки. */
const SIZE = {
  lg: { top: 12, max: 22 },
  md: { top: 8, max: 18 },
  sm: { top: 6, max: 15 },
  xs: { top: 4, max: 10 },
} as const;

/** Кегль по ширине плитки: слово помещается целиком, а не обрезается. */
const fontSize = (text: string, max: number): string =>
  `max(9px, min(8.5cqw, ${max}px, calc((100cqw - 26px) / ${(Math.max(5, text.length) * 0.66).toFixed(2)})))`;

/**
 * Слово игрока на его камере (вверху, чтобы не закрывать лицо) и обводка —
 * как у говорящего: у того, чья очередь подсказывать, и у отгадывающего на
 * проверке.
 */
export function TileWord({ userId, size }: { userId: string; size: keyof typeof SIZE }) {
  const game = useGameStore((s) => (s.game && !inGameWindow(s.game) ? s.game : null));
  const player = game?.players.find((p) => p.id === userId);
  if (!game || !player) return null;
  const current = game.currentId === userId;
  const ring =
    (game.phase === "turn" && game.hinterId === userId) || (current && game.phase !== "turn");
  const text = player.hidden ? "???" : player.word;
  return (
    <>
      {ring ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_3px_hsl(var(--primary-ink)),inset_0_0_0_5px_hsl(var(--card))]"
        />
      ) : null}
      {text ? (
        <span
          className="pointer-events-none absolute inset-x-0 z-10 flex justify-center [container-type:inline-size]"
          style={{ top: SIZE[size].top }}
        >
          <span
            className={cn(
              "flex max-w-[calc(100%-8px)] items-center gap-[.3em] whitespace-nowrap rounded-full px-[.7em] py-[.25em] font-extrabold leading-[1.35] tracking-[-.02em] shadow-[0_4px_14px_rgba(16,24,40,.22)] transition-colors",
              player.hidden
                ? "bg-[#1d4ed8] text-white ring-2 ring-white"
                : player.solved
                  ? "bg-[#16a34a] text-white"
                  : "bg-white/95 text-[#101828]",
            )}
            style={{ fontSize: fontSize(text, SIZE[size].max) }}
            aria-label={player.hidden ? "Ваше слово скрыто" : `Слово: ${text}`}
          >
            {player.solved ? <Check className="size-[1em] shrink-0" aria-hidden /> : null}
            <span className="truncate">{text}</span>
          </span>
        </span>
      ) : null}
    </>
  );
}
