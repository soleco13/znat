import { z } from "zod";

/** Игра «Матис: Угадай!» внутри урока (docs/game-guess-architecture.md). */

export const GUESS_MIN_PLAYERS = 3;
export const GUESS_MAX_PLAYERS = 10;
export const GUESS_OPTIONS = 5;
/** Длина одной очереди подсказки, мс. */
export const GUESS_HINT_MS = 10_000;

export const guessSubjectSchema = z.enum(["any", "russian", "math", "biology", "geography", "physics", "history"]);
export type GuessSubject = z.infer<typeof guessSubjectSchema>;

export const guessSettingsSchema = z.object({
  subject: guessSubjectSchema,
  grade: z.number().int().min(5).max(9),
  chooseSec: z.union([z.literal(15), z.literal(30), z.literal(45), z.literal(60)]),
  answerSec: z.union([z.literal(30), z.literal(45), z.literal(60), z.literal(90)]),
  hints: z.enum(["queue", "free"]),
  scores: z.boolean(),
});
export type GuessSettings = z.infer<typeof guessSettingsSchema>;

export const GUESS_DEFAULT_SETTINGS: GuessSettings = {
  subject: "any",
  grade: 7,
  chooseSec: 30,
  answerSec: 45,
  hints: "queue",
  scores: true,
};

export const guessPhaseSchema = z.enum(["gathering", "intro", "choosing", "turn", "checking", "reveal", "results"]);
export type GuessPhase = z.infer<typeof guessPhaseSchema>;

export const guessPlayerSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  score: z.number().int(),
  /** `null` — слова ещё нет или этому получателю его знать нельзя. */
  word: z.string().nullable(),
  /** Слово есть, но этому получателю не показано (своё, ещё не открытое). */
  hidden: z.boolean(),
  /** Ход этого игрока закончен; `solved` — отгадал. */
  done: z.boolean(),
  solved: z.boolean(),
});
export type GuessPlayer = z.infer<typeof guessPlayerSchema>;

/** Картина игры для одного получателя: всё, что ему можно знать, и ничего сверх. */
export const guessViewSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  phase: guessPhaseSchema,
  settings: guessSettingsSchema,
  role: z.enum(["teacher", "player", "spectator"]),
  /** Время сервера при отправке — клиент сверяет по нему свои часы. */
  serverNow: z.number(),
  /** Конец текущего этапа по часам сервера; `null` — без срока или на паузе. */
  endsAt: z.number().nullable(),
  /** Сколько оставалось, когда встала пауза. */
  pausedLeftMs: z.number().nullable(),
  pause: z.enum(["manual", "teacher_away"]).nullable(),
  introStartedAt: z.number().nullable(),
  players: z.array(guessPlayerSchema),
  /** Сбор: кто может играть и кто уже загрузился. */
  gathering: z.object({ ready: z.number().int(), total: z.number().int(), meReady: z.boolean() }).nullable(),
  skip: z.object({ votes: z.number().int(), needed: z.number().int(), mine: z.boolean() }).nullable(),
  /** Выбор: мои пять слов и для кого; `chosen` — кто уже выбрал. */
  options: z.array(z.string()).nullable(),
  targetId: z.string().uuid().nullable(),
  chosen: z.array(z.string().uuid()),
  currentId: z.string().uuid().nullable(),
  hinterId: z.string().uuid().nullable(),
  /** Номер хода — действия с чужим номером не принимаются. */
  turn: z.number().int(),
  /** Кого ждём после обрыва связи. */
  lostId: z.string().uuid().nullable(),
});
export type GuessView = z.infer<typeof guessViewSchema>;

export const guessActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("begin") }),
  z.object({ type: z.literal("vote_skip") }),
  z.object({ type: z.literal("skip_intro") }),
  z.object({ type: z.literal("choose"), index: z.number().int().min(0).max(GUESS_OPTIONS - 1) }),
  z.object({ type: z.literal("close_choosing") }),
  z.object({ type: z.literal("answer"), turn: z.number().int() }),
  z.object({ type: z.literal("judge"), turn: z.number().int(), correct: z.boolean() }),
  z.object({ type: z.literal("skip_turn"), turn: z.number().int() }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("resume") }),
  z.object({ type: z.literal("again") }),
  z.object({ type: z.literal("end") }),
]);
export type GuessAction = z.infer<typeof guessActionSchema>;

export const startGuessRequestSchema = z.object({ settings: guessSettingsSchema });
export type StartGuessRequest = z.infer<typeof startGuessRequestSchema>;

export const guessStateResponseSchema = z.object({ game: guessViewSchema.nullable() });
export type GuessStateResponse = z.infer<typeof guessStateResponseSchema>;
