import { Suspense, type ComponentProps } from "react";

import { warmChunk } from "@/shared/chunk-warmup";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { lazyNamed } from "@/shared/lazy-retry";
import { MediaLoader } from "@/shared/ui/media-loader";
import { GAME_CHUNK } from "./preload.js";

async function load() {
  await warmChunk(GAME_CHUNK);
  return import("./GameViews.js");
}

type Views = typeof import("./GameViews.js");

// Каждому свой загрузчик: кусок один, типы пропсов разные.
const LazyStage = lazyNamed<ComponentProps<Views["GameStage"]>, "GameStage">(load, "GameStage");
const LazyBar = lazyNamed<ComponentProps<Views["GameBar"]>, "GameBar">(load, "GameBar");
const LazyTab = lazyNamed<ComponentProps<Views["GameTab"]>, "GameTab">(load, "GameTab");

export function GameStage(props: ComponentProps<typeof import("./GameViews.js").GameStage>) {
  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <div className="relative size-full min-h-40 overflow-hidden rounded-2xl border border-border bg-card">
            <MediaLoader label="Загружаем игру…" tone="light" size="lg" />
          </div>
        }
      >
        <LazyStage {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

export function GameBar(props: ComponentProps<typeof import("./GameViews.js").GameBar>) {
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <LazyBar {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

export function GameTab(props: ComponentProps<typeof import("./GameViews.js").GameTab>) {
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <LazyTab {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
