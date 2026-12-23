import { useState } from "react";
import { useTracks } from "@livekit/components-react";
import { Track } from "livekit-client";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";

/**
 * Показывает ли человек сам ВЕСЬ экран. Тогда страница урока попадает в
 * собственный показ, и на месте демонстрации получается бесконечное зеркало —
 * у него самого и у всего класса. Вкладку и окно видно как обычно. Что именно
 * показывают, знает браузер; не сообщил — `hidden: false`, как раньше.
 */
export function useOwnFullScreenShare(): { hidden: boolean; reveal: () => void } {
  const track = useTracks([Track.Source.ScreenShare], { onlySubscribed: false })[0];
  /** «Всё равно показать» — до конца этой демонстрации (урок и показ на разных мониторах). */
  const [revealed, setRevealed] = useState<MediaStreamTrack | null>(null);
  const media = track?.participant.isLocal ? track.publication?.track?.mediaStreamTrack : undefined;
  const surface = (media?.getSettings() as (MediaTrackSettings & { displaySurface?: string }) | undefined)?.displaySurface;
  return {
    hidden: surface === "monitor" && media !== revealed,
    reveal: () => setRevealed(media ?? null),
  };
}

const PILL =
  "inline-flex h-12 items-center justify-center whitespace-nowrap rounded-full px-6 text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-primary";

/**
 * На месте своей демонстрации, пока показывают весь экран. Тот же язык, что у
 * «Настроек урока» и кабинета методиста: синяя панель, знак за краем, Manrope
 * в два тона, белая кнопка.
 */
export function OwnScreenStub({ onStop, onReveal }: { onStop: () => void; onReveal: () => void }) {
  return (
    <section
      aria-labelledby="own-screen-title"
      className="relative size-full overflow-hidden rounded-[28px] bg-primary text-white"
    >
      <BrandMark className="pointer-events-none absolute -bottom-[18%] -right-[9%] size-[min(78%,620px)] text-white/[0.08] motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-90 motion-safe:duration-700" />
      <div className="relative flex size-full flex-col justify-between gap-8 overflow-y-auto p-6 sm:p-10 xl:p-14">
        <div className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-4 motion-safe:duration-500">
          <h2
            id="own-screen-title"
            className="font-display text-[36px] font-extrabold leading-none tracking-[-0.045em] sm:text-[52px] xl:text-[68px] [@media(max-height:620px)]:text-[40px]"
          >
            Вы показываете <span className="block text-white/60">весь экран</span>
          </h2>
          <p className="mt-5 text-pretty text-base leading-relaxed text-white/80 xl:text-lg">
            <span className="block">Остальные его видят.</span>
            Чтобы видеть показ и у себя, выберите вкладку или окно.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={onStop} className={cn(PILL, "bg-white text-[#1d4ed8] hover:bg-white/90")}>
            Остановить показ
          </button>
          <button type="button" onClick={onReveal} className={cn(PILL, "bg-white/[0.14] text-white hover:bg-white/25")}>
            Всё равно показать
          </button>
        </div>
      </div>
    </section>
  );
}
