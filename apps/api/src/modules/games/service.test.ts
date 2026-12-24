import { beforeEach, describe, expect, it, vi } from "vitest";
import { GUESS_DEFAULT_SETTINGS, type ServerRoomMessage } from "@school/shared";
import type { GameState } from "./engine.js";

const uid = (i: number) => `00000000-0000-4000-8000-00000000000${i}`;
const [T, A, B, C] = [0, 1, 2, 3].map(uid) as [string, string, string, string];

const members = [T, A, B, C].map((id, i) => ({
  id,
  name: `Участник ${i}`,
  teacher: i === 0,
  connected: true,
  joinedAt: String(i),
}));
const sent: { to: string; message: ServerRoomMessage }[] = [];
const published: ServerRoomMessage[] = [];
const chatLock = vi.fn();
let saved: GameState | null = null;

vi.mock("../rooms/service.js", () => ({
  listLessonMembers: async () => members,
  getLessonMember: async (_: string, id: string) => members.find((m) => m.id === id) ?? null,
  sendToParticipant: (_: string, to: string, message: ServerRoomMessage) => sent.push({ to, message }),
  publishToLesson: (_: string, message: ServerRoomMessage) => published.push(message),
  setGameChatLocked: async (_: string, locked: boolean) => chatLock(locked),
}));
vi.mock("./store.js", () => ({
  load: async () => (saved ? structuredClone(saved) : null),
  save: async (_: string, expected: number | null, state: GameState) => {
    if ((saved?.version ?? null) !== expected) return false;
    saved = structuredClone(state);
    return true;
  },
  remove: async () => {
    saved = null;
  },
  activeLessons: async () => [],
  forget: async () => undefined,
}));

const games = await import("./service.js");

beforeEach(() => {
  saved = null;
  sent.length = 0;
  published.length = 0;
  chatLock.mockClear();
});

async function toTurn(): Promise<void> {
  await games.start("lesson", T, GUESS_DEFAULT_SETTINGS);
  for (const id of [A, B, C]) await games.doAction("lesson", id, { type: "ready" });
  await games.doAction("lesson", T, { type: "skip_intro" });
  for (const id of [A, B, C]) await games.doAction("lesson", id, { type: "choose", index: 0 });
}

describe("игра на уроке", () => {
  it("открывает только учитель", async () => {
    await expect(games.start("lesson", A, GUESS_DEFAULT_SETTINGS)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("своё слово не уходит ученику ни в одном сообщении, пока не открыто", async () => {
    await toTurn();
    expect(saved!.phase).toBe("turn");
    for (const id of [A, B, C]) {
      const word = saved!.words[id]!;
      // Пять вариантов для друга ученик видит при выборе — это не его слово.
      const toMe = sent.filter((s) => s.to === id).map((s) => JSON.stringify(s.message));
      expect(toMe.length).toBeGreaterThan(0);
      expect(toMe.some((m) => m.includes(word))).toBe(false);
    }
    const everyone = published.map((m) => JSON.stringify(m)).join();
    for (const word of Object.values(saved!.words)) expect(everyone).not.toContain(word);
  });

  it("на время хода закрывает чат и открывает после конца игры", async () => {
    await toTurn();
    expect(chatLock).toHaveBeenLastCalledWith(true);
    await games.doAction("lesson", T, { type: "end" });
    expect(chatLock).toHaveBeenLastCalledWith(false);
    expect(saved).toBeNull();
    expect(sent.at(-1)!.message).toEqual({ type: "game_state", game: null });
  });
});
