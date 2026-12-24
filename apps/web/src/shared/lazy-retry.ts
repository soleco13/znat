import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/**
 * Загрузка куска сборки с повторами: на мобильной сети с потерями запрос
 * куска может оборваться, и без повтора `lazy` уронил бы страницу в ошибку.
 */
export function withRetry<T>(load: () => Promise<T>, attempts = 4, delayMs = 1500): () => Promise<T> {
  return async () => {
    for (let i = 1; ; i++) {
      try {
        return await load();
      } catch (err) {
        if (i >= attempts) throw err;
        await new Promise((resolve) => setTimeout(resolve, delayMs * i));
      }
    }
  };
}

/** Ленивая страница, которую можно начать качать до показа. */
export type Preloadable<P> = LazyExoticComponent<ComponentType<P>> & { preload: () => void };

/** `lazy` для именованного экспорта, с повторами загрузки. `preload` не бросает: ошибку покажет сам показ страницы. */
export function lazyNamed<P extends object, K extends string>(
  load: () => Promise<{ [key in K]: ComponentType<P> }>,
  name: K,
): Preloadable<P> {
  const loadWithRetry = withRetry(load);
  return Object.assign(
    lazy(async () => ({ default: (await loadWithRetry())[name] })),
    { preload: () => void load().catch(() => undefined) },
  );
}
