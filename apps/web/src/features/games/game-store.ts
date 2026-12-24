import { create } from "zustand";
import type { GuessAction, GuessSettings, GuessStateResponse, GuessView } from "@school/shared";
import { apiFetch } from "@/shared/api-client";

/**
 * Игра на уроке глазами этой вкладки. Всё решает сервер: здесь только его
 * последняя картина и поправка часов. Модуль лёгкий — в общем куске урока,
 * сами экраны игры грузятся, когда учитель её открыл.
 */
interface GameStore {
  game: GuessView | null;
  /** Часы сервера минус часы устройства, мс. */
  offset: number;
  apply: (game: GuessView | null) => void;
}

export const useGameStore = create<GameStore>((set) => ({
  game: null,
  offset: 0,
  apply: (game) =>
    set((state) => {
      // Ответ на нажатие может прийти позже более свежей рассылки.
      if (game && state.game?.id === game.id && game.version < state.game.version) return state;
      return { game, offset: game ? game.serverNow - Date.now() : 0 };
    }),
}));

/** Этапы в окне доски (камеры сбоку); остальные — на обычной сетке камер. */
export const inGameWindow = (game: GuessView | null): boolean =>
  game !== null && ["gathering", "intro", "choosing", "results"].includes(game.phase);

export async function loadGame(lessonId: string): Promise<void> {
  const { game } = await apiFetch<GuessStateResponse>(`/lessons/${lessonId}/game`);
  useGameStore.getState().apply(game);
}

export async function startGame(lessonId: string, settings: GuessSettings): Promise<void> {
  const { game } = await apiFetch<GuessStateResponse>(`/lessons/${lessonId}/game`, {
    method: "POST",
    body: JSON.stringify({ settings }),
  });
  useGameStore.getState().apply(game);
}

export async function gameAction(lessonId: string, action: GuessAction): Promise<void> {
  const { game } = await apiFetch<GuessStateResponse>(`/lessons/${lessonId}/game/actions`, {
    method: "POST",
    body: JSON.stringify(action),
  });
  useGameStore.getState().apply(game);
}
