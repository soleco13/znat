import { warmChunk } from "@/shared/chunk-warmup";

/** Файлы инструктажа — `public/games/guess/`. */
export const INTRO_URL = "/games/guess/intro.html";
const INTRO_FILES = ["intro.html", "intro.css", "intro-data.js", "intro.js"].map((f) => `/games/guess/${f}`);
const VOICE = "/games/guess/voice.mp3";
/** Голос дольше не ждём: игра начнётся с анимацией без него. */
const VOICE_WAIT_MS = 15_000;

export const GAME_CHUNK = "src/features/games/GameViews.tsx";

async function download(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  await response.arrayBuffer();
}

let pending: Promise<void> | null = null;

/** Всё игровое — только когда учитель открыл игру. Обрыв — повторим позже. */
export function preloadGame(): Promise<void> {
  pending ??= Promise.all([
    warmChunk(GAME_CHUNK),
    ...INTRO_FILES.map(download),
    Promise.race([download(VOICE), new Promise<void>((resolve) => setTimeout(resolve, VOICE_WAIT_MS))]).catch(
      () => undefined,
    ),
  ]).then(
    () => undefined,
    (err: unknown) => {
      pending = null;
      throw err;
    },
  );
  return pending;
}
