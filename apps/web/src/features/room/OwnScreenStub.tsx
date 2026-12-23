import { useState } from "react";
import { useTracks } from "@livekit/components-react";
import { Track } from "livekit-client";

import { BrandMark } from "@/shared/ui/brand-mark";
import { Button } from "@/shared/ui/button";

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

/** На месте своей демонстрации, пока показывают весь экран. */
export function OwnScreenStub({ onStop, onReveal }: { onStop: () => void; onReveal: () => void }) {
  return (
    <section
      aria-labelledby="own-screen-title"
      className="flex size-full flex-col items-center overflow-y-auto rounded-2xl border border-border bg-card px-6 py-8 text-center shadow-xs"
    >
      <div className="my-auto flex max-w-[360px] flex-col items-center">
        <div aria-hidden className="mb-10 flex flex-col items-center [@media(max-height:620px)]:hidden">
          <div className="flex h-[104px] w-[164px] items-center justify-center rounded-2xl bg-accent">
            <BrandMark className="size-11 text-primary" />
          </div>
          <div className="h-3 w-7 bg-accent" />
          <div className="h-1.5 w-16 rounded-full bg-accent" />
        </div>
        <h2 id="own-screen-title" className="text-balance text-[22px] font-semibold leading-tight tracking-[var(--tracking-head)]">
          Вы показываете весь экран
        </h2>
        <p className="mt-3 text-pretty text-[15px] leading-relaxed text-muted-foreground">
          Остальные его видят. Чтобы видеть показ и у себя, выберите вкладку или окно.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
          <Button className="rounded-full px-5" onClick={onStop}>Остановить показ</Button>
          <Button variant="ghost" className="rounded-full px-5" onClick={onReveal}>
            Всё равно показать
          </Button>
        </div>
      </div>
    </section>
  );
}
