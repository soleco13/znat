import { randomUUID } from "node:crypto";
import {
  GUESS_MIN_PLAYERS,
  GUESS_OPTIONS,
  type GuessAction,
  type GuessSettings,
  type GuessView,
} from "@school/shared";
import { AppError } from "../../plugins/errors.js";
import { logTaskFailure } from "../../plugins/logger.js";
import * as roomsService from "../rooms/service.js";
import type { LessonMember } from "../rooms/service.js";
import { act, createGame, hinterAt, tick, viewFor, type GameState, type World } from "./engine.js";
import * as store from "./store.js";
import { dealWords, wordPool } from "./words.js";

const SWEEP_MS = 1_000;
const SAVE_ATTEMPTS = 20;

/**
 * Что участники видели в прошлый раз (связь, подсказывающий) — чтобы не слать
 * то же самое каждую секунду. Кеш: потеряли — отправим ещё раз.
 */
const lastSeen = new Map<string, string>();

function worldFor(state: Pick<GameState, "settings">, members: LessonMember[]): World {
  const online = new Set(members.filter((m) => m.connected).map((m) => m.id));
  return {
    connected: (id) => online.has(id),
    deal: (choosers) =>
      dealWords(wordPool(state.settings.subject, state.settings.grade), choosers, GUESS_OPTIONS, Math.random),
    random: Math.random,
  };
}

const teacherHere = (members: LessonMember[]): boolean => members.some((m) => m.teacher && m.connected);

/** Чат ученикам закрыт, пока идут ходы: слово нельзя написать. */
const chatClosed = (state: GameState | null): boolean =>
  state !== null && ["turn", "checking", "reveal"].includes(state.phase);

/** Каждому — своя картина; всему уроку и записи — картина зрителя. */
async function broadcast(lessonId: string, state: GameState | null, members: LessonMember[]): Promise<void> {
  await roomsService.setGameChatLocked(lessonId, chatClosed(state));
  const now = Date.now();
  const { connected } = worldFor(state ?? { settings: {} as GuessSettings }, members);
  for (const member of members) {
    if (!member.connected) continue;
    roomsService.sendToParticipant(lessonId, member.id, {
      type: "game_state",
      game: state ? viewFor(state, member, connected, now) : null,
    });
  }
  roomsService.publishToLesson(lessonId, {
    type: "game_public",
    game: state ? viewFor(state, null, connected, now) : null,
  });
}

async function requireMember(lessonId: string, userId: string): Promise<LessonMember> {
  const member = await roomsService.getLessonMember(lessonId, userId);
  if (!member) throw new AppError(409, "not_in_room", "Сначала войдите в урок");
  return member;
}

export async function getView(lessonId: string, userId: string): Promise<GuessView | null> {
  const member = await requireMember(lessonId, userId);
  const state = await store.load(lessonId);
  if (!state) return null;
  const { connected } = worldFor(state, await roomsService.listLessonMembers(lessonId));
  return viewFor(state, member, connected, Date.now());
}

export async function start(lessonId: string, userId: string, settings: GuessSettings): Promise<GuessView> {
  const member = await requireMember(lessonId, userId);
  if (!member.teacher) throw new AppError(403, "forbidden", "Игру открывает учитель");
  const members = await roomsService.listLessonMembers(lessonId);
  const students = members
    .filter((m) => !m.teacher && m.connected)
    .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  if (students.length < GUESS_MIN_PLAYERS) {
    throw new AppError(409, "not_enough_players", `Для игры нужно минимум ${GUESS_MIN_PLAYERS} ученика на уроке`);
  }
  const current = await store.load(lessonId);
  if (current && current.phase !== "results") throw new AppError(409, "game_running", "Игра уже идёт");
  if (current) await store.remove(lessonId);
  const state = createGame(
    randomUUID(),
    settings,
    students.map((s) => ({ id: s.id, name: s.name })),
    Date.now(),
  );
  if (!(await store.save(lessonId, null, state))) throw new AppError(409, "game_running", "Игра уже идёт");
  await broadcast(lessonId, state, members);
  return viewFor(state, member, worldFor(state, members).connected, Date.now());
}

/**
 * Применяет изменение с повтором при гонке. `change` возвращает то же
 * состояние (ничего не менять), новое или `null` (закрыть игру).
 */
async function update(
  lessonId: string,
  members: LessonMember[],
  change: (state: GameState) => GameState | null,
): Promise<{ state: GameState | null; changed: boolean }> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const state = await store.load(lessonId);
    if (!state) return { state: null, changed: false };
    const next = change(state);
    if (next === state) return { state, changed: false };
    if (next === null) {
      await store.remove(lessonId);
      await broadcast(lessonId, null, members);
      return { state: null, changed: true };
    }
    const saved = { ...next, version: state.version + 1 };
    if (await store.save(lessonId, state.version, saved)) {
      await broadcast(lessonId, saved, members);
      return { state: saved, changed: true };
    }
  }
  throw new AppError(503, "game_busy", "Не получилось — нажмите ещё раз");
}

export async function doAction(lessonId: string, userId: string, action: GuessAction): Promise<GuessView | null> {
  const member = await requireMember(lessonId, userId);
  const members = await roomsService.listLessonMembers(lessonId);
  const { state } = await update(lessonId, members, (s) =>
    act(s, member, action, worldFor(s, members), Date.now()),
  );
  return state ? viewFor(state, member, worldFor(state, members).connected, Date.now()) : null;
}

async function sweepLesson(lessonId: string): Promise<void> {
  const members = await roomsService.listLessonMembers(lessonId);
  const { state, changed } = await update(lessonId, members, (s) =>
    tick(s, teacherHere(members), worldFor(s, members), Date.now()),
  );
  if (!state) {
    lastSeen.delete(lessonId);
    await store.forget(lessonId);
    return;
  }
  // Без смены состояния меняются только «кто на связи» и «кто подсказывает».
  const { connected } = worldFor(state, members);
  const signature = [
    hinterAt(state, Date.now(), connected),
    ...members.filter((m) => m.connected).map((m) => m.id),
  ].join(",");
  const previous = lastSeen.get(lessonId);
  lastSeen.set(lessonId, signature);
  if (!changed && previous !== undefined && previous !== signature) await broadcast(lessonId, state, members);
  // Замок чата живёт по сроку: пауза дольше него не должна открыть чат.
  else if (chatClosed(state)) await roomsService.setGameChatLocked(lessonId, true);
}

let timer: ReturnType<typeof setInterval> | null = null;
let sweeping = false;

export function startGameSweep(): void {
  timer ??= setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    void store
      .activeLessons()
      .then((lessons) => Promise.all(lessons.map((id) => sweepLesson(id))))
      .catch((err: unknown) => logTaskFailure("game_sweep", err))
      .finally(() => {
        sweeping = false;
      });
  }, SWEEP_MS);
}

export function stopGameSweep(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
