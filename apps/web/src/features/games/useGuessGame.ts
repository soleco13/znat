import { useEffect } from "react";

import { gameAction, loadGame, useGameStore } from "./game-store.js";
import { preloadGame } from "./preload.js";

/**
 * Связь игры с уроком: после (пере)подключения канала берём картину заново, а
 * на сборе ученик докачивает игру и сообщает, что готов.
 */
export function useGuessGame(lessonId: string | undefined, connected: boolean, isTeacher: boolean): void {
  useEffect(() => {
    if (!lessonId || !connected) return;
    // Нет ответа — следующая рассылка сервера принесёт ту же картину.
    loadGame(lessonId).catch(() => undefined);
  }, [lessonId, connected]);

  // Ушли из урока — чужую игру на следующем не показываем.
  useEffect(() => () => useGameStore.getState().apply(null), [lessonId]);

  const gathering = useGameStore((s) => s.game?.gathering ?? null);
  const id = useGameStore((s) => s.game?.id ?? null);
  const opened = id !== null;
  useEffect(() => {
    if (opened) void preloadGame();
  }, [opened]);

  const needsReady = !isTeacher && gathering !== null && !gathering.meReady;
  useEffect(() => {
    if (!lessonId || !needsReady) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const report = () =>
      preloadGame()
        .then(() => (stopped ? undefined : gameAction(lessonId, { type: "ready" })))
        .catch(() => {
          if (!stopped) timer = setTimeout(report, 2000);
        });
    void report();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [lessonId, needsReady, id]);
}
