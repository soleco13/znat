/**
 * Правила игры «Угадай!» — чистые функции: «состояние + событие + время →
 * новое состояние». Ни Redis, ни сокетов, ни часов внутри: всё, что зависит от
 * мира (кто на связи, какие слова достались), приходит снаружи.
 */
import {
  GUESS_HINT_MS,
  GUESS_MAX_PLAYERS,
  GUESS_MIN_PLAYERS,
  GUESS_OPTIONS,
  type GuessAction,
  type GuessSettings,
  type GuessView,
} from "@school/shared";

export const GATHER_MS = 20_000;
export const INTRO_MS = 60_000;
export const REVEAL_MS = 3_000;
export const LOST_MS = 15_000;
export const TEACHER_AWAY_END_MS = 10 * 60_000;

export interface Person {
  id: string;
  name: string;
}

export interface Player extends Person {
  score: number;
  /** Ход этого игрока уже переносили в конец очереди из-за обрыва. */
  deferred: boolean;
  done: boolean;
  solved: boolean;
}

export interface GameState {
  id: string;
  version: number;
  settings: GuessSettings;
  phase: GuessView["phase"];
  /** Срок этапа; `null` — без срока или на паузе. */
  endsAt: number | null;
  pausedLeftMs: number | null;
  pause: "manual" | "teacher_away" | null;
  /** С какого момента учителя нет на уроке. */
  teacherAwayAt: number | null;
  candidates: Person[];
  ready: string[];
  players: Player[];
  introStartedAt: number | null;
  skipVotes: string[];
  /** Кто выбирает → для кого. */
  targets: Record<string, string>;
  options: Record<string, string[]>;
  /** Игрок → его слово. */
  words: Record<string, string>;
  chosen: string[];
  queue: string[];
  currentId: string | null;
  turn: number;
  /** Остаток времени хода, пока учитель проверяет ответ. */
  answerLeftMs: number | null;
  /** С какого момента отгадывающий не на связи. */
  lostAt: number | null;
}

/** То, что движок не умеет сам. */
export interface World {
  connected: (id: string) => boolean;
  /** По 5 слов каждому выбирающему; слова в одной игре не повторяются. */
  deal: (choosers: string[]) => Record<string, string[]>;
  random: () => number;
}

export function createGame(id: string, settings: GuessSettings, candidates: Person[], now: number): GameState {
  return {
    id,
    version: 1,
    settings,
    phase: "gathering",
    endsAt: now + GATHER_MS,
    pausedLeftMs: null,
    pause: null,
    teacherAwayAt: null,
    candidates,
    ready: [],
    players: [],
    introStartedAt: null,
    skipVotes: [],
    targets: {},
    options: {},
    words: {},
    chosen: [],
    queue: [],
    currentId: null,
    turn: 0,
    answerLeftMs: null,
    lostAt: null,
  };
}

/** Кто станет игроком, если начать сейчас: загрузившиеся и на связи, не больше десяти. */
function willPlay(state: GameState, world: World): Person[] {
  return state.candidates.filter((p) => state.ready.includes(p.id) && world.connected(p.id)).slice(0, GUESS_MAX_PLAYERS);
}

function startIntro(state: GameState, world: World, now: number): GameState {
  const people = willPlay(state, world);
  if (people.length < GUESS_MIN_PLAYERS) return { ...state, endsAt: null };
  return {
    ...state,
    phase: "intro",
    players: people.map((p) => ({ ...p, score: 0, deferred: false, done: false, solved: false })),
    introStartedAt: now,
    endsAt: now + INTRO_MS,
    skipVotes: [],
  };
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function startChoosing(state: GameState, world: World, now: number): GameState {
  const order = shuffle(state.players, world.random);
  const targets: Record<string, string> = {};
  order.forEach((p, i) => (targets[p.id] = order[(i + 1) % order.length]!.id));
  return {
    ...state,
    phase: "choosing",
    players: order,
    targets,
    options: world.deal(order.map((p) => p.id)),
    words: {},
    chosen: [],
    skipVotes: [],
    introStartedAt: null,
    endsAt: now + state.settings.chooseSec * 1000,
  };
}

function choose(state: GameState, chooserId: string, index: number): GameState {
  const target = state.targets[chooserId];
  const word = state.options[chooserId]?.[index];
  if (!target || !word || state.chosen.includes(chooserId)) return state;
  return { ...state, words: { ...state.words, [target]: word }, chosen: [...state.chosen, chooserId] };
}

/** Начинает ход следующего в очереди; пустая очередь — итоги. */
function nextTurn(state: GameState, world: World, now: number): GameState {
  let players = state.players;
  let queue = state.queue;
  while (queue.length > 0) {
    const [id, ...rest] = queue;
    const player = players.find((p) => p.id === id)!;
    if (world.connected(player.id)) {
      return {
        ...state,
        players,
        queue: rest,
        phase: "turn",
        currentId: player.id,
        turn: state.turn + 1,
        answerLeftMs: null,
        lostAt: null,
        endsAt: now + state.settings.answerSec * 1000,
      };
    }
    // Не на связи: один раз уходит в конец очереди, потом слово открывается без балла.
    if (!player.deferred && rest.some((other) => world.connected(other))) {
      players = players.map((p) => (p.id === id ? { ...p, deferred: true } : p));
      queue = [...rest, id!];
    } else {
      players = players.map((p) => (p.id === id ? { ...p, done: true } : p));
      queue = rest;
    }
  }
  return { ...state, players, queue, phase: "results", currentId: null, endsAt: null, lostAt: null, answerLeftMs: null };
}

function startTurns(state: GameState, world: World, now: number): GameState {
  // Кто не выбрал — за него выбирает сервер.
  let next = state;
  for (const id of Object.keys(state.targets)) {
    if (!next.chosen.includes(id)) next = choose(next, id, Math.floor(world.random() * GUESS_OPTIONS));
  }
  return nextTurn({ ...next, queue: next.players.map((p) => p.id), turn: 0 }, world, now);
}

/** Кто подсказывает сейчас: по кругу по 10 секунд среди остальных на связи. */
export function hinterAt(state: GameState, now: number, connected: (id: string) => boolean): string | null {
  if (state.settings.hints !== "queue" || !state.currentId) return null;
  if (state.phase !== "turn" && state.phase !== "checking") return null;
  const others = state.players.filter((p) => p.id !== state.currentId && connected(p.id));
  if (others.length === 0) return null;
  const left =
    state.phase === "checking" ? state.answerLeftMs : (state.pausedLeftMs ?? (state.endsAt ?? now) - now);
  const passed = Math.max(0, state.settings.answerSec * 1000 - (left ?? 0));
  return others[Math.floor(passed / GUESS_HINT_MS) % others.length]!.id;
}

function finishTurn(state: GameState, world: World, now: number, solved: boolean): GameState {
  const hinter = solved && state.settings.scores ? hinterAt(state, now, world.connected) : null;
  const point = solved && state.settings.scores ? 1 : 0;
  return {
    ...state,
    phase: "reveal",
    endsAt: now + REVEAL_MS,
    lostAt: null,
    players: state.players.map((p) => {
      if (p.id === state.currentId) return { ...p, done: true, solved, score: p.score + point };
      if (p.id === hinter) return { ...p, score: p.score + 1 };
      return p;
    }),
  };
}

function pause(state: GameState, reason: "manual" | "teacher_away", now: number): GameState {
  if (state.pause || state.phase === "results") return state;
  return { ...state, pause: reason, pausedLeftMs: state.endsAt === null ? null : Math.max(0, state.endsAt - now), endsAt: null };
}

function resume(state: GameState, now: number): GameState {
  if (!state.pause) return state;
  return {
    ...state,
    pause: null,
    endsAt: state.pausedLeftMs === null ? null : now + state.pausedLeftMs,
    pausedLeftMs: null,
    lostAt: null,
  };
}

export function skipNeeded(state: GameState, connected: (id: string) => boolean): number {
  return Math.max(1, Math.ceil(state.players.filter((p) => connected(p.id)).length / 2));
}

export type Actor = { id: string; teacher: boolean };

const TEACHER_ONLY: ReadonlySet<GuessAction["type"]> = new Set([
  "begin",
  "skip_intro",
  "close_choosing",
  "judge",
  "skip_turn",
  "pause",
  "resume",
  "again",
  "end",
]);

/**
 * Действие участника. Возвращает новое состояние, то же самое (действие не к
 * месту — например, опоздавшее нажатие) или `null` — игра закрыта.
 */
export function act(state: GameState, actor: Actor, action: GuessAction, world: World, now: number): GameState | null {
  if (TEACHER_ONLY.has(action.type) && !actor.teacher) return state;
  if (action.type === "end") return null;
  if (action.type === "pause") return pause(state, "manual", now);
  if (action.type === "resume") return state.pause === "manual" ? resume(state, now) : state;
  if (state.pause) return state;

  const isPlayer = state.players.some((p) => p.id === actor.id);
  switch (action.type) {
    case "ready": {
      if (state.phase !== "gathering" || state.ready.includes(actor.id)) return state;
      if (!state.candidates.some((p) => p.id === actor.id)) return state;
      const next = { ...state, ready: [...state.ready, actor.id] };
      const everyone = next.candidates.every((p) => next.ready.includes(p.id) || !world.connected(p.id));
      return everyone ? startIntro(next, world, now) : next;
    }
    case "begin":
      return state.phase === "gathering" ? startIntro(state, world, now) : state;
    case "vote_skip": {
      if (state.phase !== "intro" || !isPlayer || state.skipVotes.includes(actor.id)) return state;
      const next = { ...state, skipVotes: [...state.skipVotes, actor.id] };
      return next.skipVotes.length >= skipNeeded(next, world.connected) ? startChoosing(next, world, now) : next;
    }
    case "skip_intro":
      return state.phase === "intro" ? startChoosing(state, world, now) : state;
    case "choose": {
      if (state.phase !== "choosing") return state;
      const next = choose(state, actor.id, action.index);
      const everyone = next.players.every((p) => next.chosen.includes(p.id) || !world.connected(p.id));
      return next !== state && everyone ? startTurns(next, world, now) : next;
    }
    case "close_choosing":
      return state.phase === "choosing" ? startTurns(state, world, now) : state;
    case "answer":
      if (state.phase !== "turn" || action.turn !== state.turn || actor.id !== state.currentId) return state;
      return { ...state, phase: "checking", answerLeftMs: Math.max(0, (state.endsAt ?? now) - now), endsAt: null };
    case "judge":
      if (action.turn !== state.turn || (state.phase !== "checking" && state.phase !== "turn")) return state;
      if (action.correct) return finishTurn(state, world, now, true);
      return state.phase === "checking"
        ? { ...state, phase: "turn", endsAt: now + (state.answerLeftMs ?? 0), answerLeftMs: null }
        : state;
    case "skip_turn":
      if (action.turn !== state.turn || (state.phase !== "turn" && state.phase !== "checking")) return state;
      return finishTurn(state, world, now, false);
    case "again":
      if (state.phase !== "results") return state;
      return startChoosing(
        {
          ...state,
          players: state.players
            .filter((p) => world.connected(p.id))
            .map((p) => ({ ...p, deferred: false, done: false, solved: false })),
        },
        world,
        now,
      );
  }
  return state;
}

/**
 * Раз в секунду: сроки этапов, обрывы связи, отсутствие учителя. Возвращает то
 * же состояние, если менять нечего, и `null` — игру пора закрыть.
 */
export function tick(state: GameState, teacherHere: boolean, world: World, now: number): GameState | null {
  if (!teacherHere) {
    if (state.teacherAwayAt === null) return { ...pause(state, "teacher_away", now), teacherAwayAt: now };
    return now - state.teacherAwayAt >= TEACHER_AWAY_END_MS ? null : state;
  }
  if (state.teacherAwayAt !== null) {
    const back = state.pause === "teacher_away" ? resume(state, now) : state;
    return { ...back, teacherAwayAt: null };
  }
  if (state.pause) return state;

  if (state.phase === "turn" && state.currentId) {
    if (!world.connected(state.currentId)) {
      if (state.lostAt === null) return { ...state, lostAt: now };
      if (now - state.lostAt >= LOST_MS) {
        const player = state.players.find((p) => p.id === state.currentId)!;
        if (player.deferred || state.queue.length === 0) return finishTurn(state, world, now, false);
        return nextTurn(
          {
            ...state,
            players: state.players.map((p) => (p.id === player.id ? { ...p, deferred: true } : p)),
            queue: [...state.queue, player.id],
          },
          world,
          now,
        );
      }
      return state;
    }
    if (state.lostAt !== null) return { ...state, lostAt: null };
  }

  if (state.endsAt === null || now < state.endsAt) return state;
  switch (state.phase) {
    case "gathering":
      return startIntro(state, world, now);
    case "intro":
      return startChoosing(state, world, now);
    case "choosing":
      return startTurns(state, world, now);
    case "turn":
      return finishTurn(state, world, now, false);
    case "reveal":
      return nextTurn(state, world, now);
    default:
      return state;
  }
}

/** Картина для одного получателя. `viewer === null` — зритель без имени (запись урока). */
export function viewFor(
  state: GameState,
  viewer: Actor | null,
  connected: (id: string) => boolean,
  now: number,
): GuessView {
  const teacher = viewer?.teacher ?? false;
  const player = viewer ? state.players.find((p) => p.id === viewer.id) : undefined;
  const role = teacher ? "teacher" : player ? "player" : "spectator";
  const choosing = state.phase === "choosing";
  const me = viewer?.id ?? "";

  return {
    id: state.id,
    version: state.version,
    phase: state.phase,
    settings: state.settings,
    role,
    serverNow: now,
    endsAt: state.endsAt,
    pausedLeftMs: state.phase === "checking" ? state.answerLeftMs : state.pausedLeftMs,
    pause: state.pause,
    introStartedAt: state.introStartedAt,
    players: state.players.map((p) => {
      const word = state.words[p.id] ?? null;
      // Учитель видит всё; игрок — все слова, кроме своего неоткрытого;
      // зритель — только открытые (иначе второй вход под чужим именем подсказал бы).
      const visible = word !== null && !choosing && (teacher || p.done || (role === "player" && p.id !== me));
      return {
        id: p.id,
        name: p.name,
        score: p.score,
        word: visible ? word : null,
        hidden: word !== null && !choosing && !visible,
        done: p.done,
        solved: p.solved,
      };
    }),
    gathering:
      state.phase === "gathering"
        ? {
            ready: willPlay(state, { connected } as World).length,
            total: state.candidates.filter((p) => connected(p.id)).length,
            meReady: state.ready.includes(me),
          }
        : null,
    skip:
      state.phase === "intro"
        ? { votes: state.skipVotes.length, needed: skipNeeded(state, connected), mine: state.skipVotes.includes(me) }
        : null,
    options: choosing && player && !state.chosen.includes(me) ? (state.options[me] ?? null) : null,
    targetId: choosing && player ? (state.targets[me] ?? null) : null,
    chosen: choosing ? state.chosen : [],
    currentId: state.currentId,
    hinterId: hinterAt(state, now, connected),
    turn: state.turn,
    lostId: state.lostAt !== null ? state.currentId : null,
  };
}
