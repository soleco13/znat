import { describe, expect, it } from "vitest";
import { GUESS_DEFAULT_SETTINGS, type GuessAction } from "@school/shared";
import { LOST_MS, TEACHER_AWAY_END_MS, act, createGame, hinterAt, tick, viewFor, type GameState, type World } from "./engine.js";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-00000000000${i}`);
const [T, A, B, C, D] = ids(5) as [string, string, string, string, string];
const teacher = { id: T, teacher: true };
const student = (id: string) => ({ id, teacher: false });

function world(offline = new Set<string>()): World {
  return {
    connected: (id) => !offline.has(id),
    deal: (choosers) => Object.fromEntries(choosers.map((c, i) => [c, [0, 1, 2, 3, 4].map((k) => `слово-${i}-${k}`)])),
    random: () => 0.42,
  };
}

const people = (list: string[]) => list.map((id, i) => ({ id, name: `Ученик ${i + 1}` }));
const newGame = (list = [A, B, C]) => createGame("g1", GUESS_DEFAULT_SETTINGS, people(list), 0);
const run = (s: GameState, who: { id: string; teacher: boolean }, a: GuessAction, w = world(), now = 1000) => act(s, who, a, w, now)!;

/** До первого хода: все загрузились, инструктаж пропущен, слова выбраны. */
function toTurn(w = world()): GameState {
  let s = newGame();
  for (const id of [A, B, C]) s = run(s, student(id), { type: "ready" }, w);
  s = run(s, teacher, { type: "skip_intro" }, w);
  for (const id of [A, B, C]) s = run(s, student(id), { type: "choose", index: 1 }, w);
  return s;
}

describe("сбор и инструктаж", () => {
  it("начинается сам, когда загрузились все на связи", () => {
    let s = newGame();
    s = run(s, student(A), { type: "ready" });
    s = run(s, student(B), { type: "ready" });
    expect(s.phase).toBe("gathering");
    s = run(s, student(C), { type: "ready" });
    expect(s.phase).toBe("intro");
    expect(s.players).toHaveLength(3);
  });

  it("по сроку берёт только загрузившихся; меньше трёх — ждёт дальше", () => {
    let s = newGame([A, B, C, D]);
    s = run(s, student(A), { type: "ready" });
    s = run(s, student(B), { type: "ready" });
    const waiting = tick(s, true, world(), 25_000)!;
    expect(waiting.phase).toBe("gathering");
    expect(waiting.endsAt).toBeNull();
    s = run(waiting, student(C), { type: "ready" });
    s = run(s, teacher, { type: "begin" });
    expect(s.players.map((p) => p.id)).toEqual([A, B, C]);
  });

  it("половина голосов пропускает инструктаж, учитель — сразу", () => {
    let s = newGame();
    for (const id of [A, B, C]) s = run(s, student(id), { type: "ready" });
    s = run(s, student(A), { type: "vote_skip" });
    expect(s.phase).toBe("intro");
    expect(run(s, student(A), { type: "skip_intro" })).toBe(s);
    s = run(s, student(B), { type: "vote_skip" });
    expect(s.phase).toBe("choosing");
  });
});

describe("выбор слова", () => {
  it("каждый выбирает другому; свой выбор и своё слово не видны", () => {
    let s = newGame();
    for (const id of [A, B, C]) s = run(s, student(id), { type: "ready" });
    s = run(s, teacher, { type: "skip_intro" });
    expect(Object.keys(s.targets).sort()).toEqual([A, B, C]);
    for (const [from, to] of Object.entries(s.targets)) expect(from).not.toBe(to);
    const mine = viewFor(s, student(A), world().connected, 1000);
    expect(mine.options).toHaveLength(5);
    s = run(s, student(A), { type: "choose", index: 0 });
    // повторный выбор не меняет слово
    expect(run(s, student(A), { type: "choose", index: 4 })).toBe(s);
    expect(viewFor(s, student(A), world().connected, 1000).players.every((p) => p.word === null)).toBe(true);
  });

  it("за опоздавших выбирает сервер", () => {
    let s = newGame();
    for (const id of [A, B, C]) s = run(s, student(id), { type: "ready" });
    s = run(s, teacher, { type: "skip_intro" });
    s = tick(s, true, world(), 1_000_000)!;
    expect(s.phase).toBe("turn");
    expect(Object.keys(s.words).sort()).toEqual([A, B, C]);
  });
});

describe("кто какие слова видит", () => {
  it("игрок — все кроме своего, учитель — все, зритель и запись — никакие", () => {
    const s = toTurn();
    const me = s.currentId!;
    const own = viewFor(s, student(me), world().connected, 1000);
    const mine = own.players.find((p) => p.id === me)!;
    expect(mine).toMatchObject({ word: null, hidden: true });
    expect(own.players.filter((p) => p.word !== null)).toHaveLength(2);
    expect(JSON.stringify(own)).not.toContain(s.words[me]);
    expect(viewFor(s, teacher, world().connected, 1000).players.every((p) => p.word !== null)).toBe(true);
    for (const viewer of [student(D), null]) {
      const view = viewFor(s, viewer, world().connected, 1000);
      expect(view.role).toBe("spectator");
      expect(view.players.every((p) => p.word === null)).toBe(true);
    }
  });

  it("открытое слово видят все", () => {
    let s = toTurn();
    const me = s.currentId!;
    s = run(s, teacher, { type: "judge", turn: s.turn, correct: true });
    expect(viewFor(s, null, world().connected, 1000).players.find((p) => p.id === me)!.word).toBe(s.words[me]);
  });
});

describe("ход", () => {
  it("«Я знаю ответ» останавливает таймер; «Неверно» возвращает остаток", () => {
    let s = toTurn();
    const me = s.currentId!;
    s = run(s, student(me), { type: "answer", turn: s.turn }, world(), 11_000);
    expect(s.phase).toBe("checking");
    expect(s.answerLeftMs).toBe(35_000);
    expect(tick(s, true, world(), 500_000)).toBe(s);
    s = run(s, teacher, { type: "judge", turn: s.turn, correct: false }, world(), 60_000);
    expect(s).toMatchObject({ phase: "turn", endsAt: 95_000 });
  });

  it("отвечает только отгадывающий и только в свой ход", () => {
    const s = toTurn();
    const other = [A, B, C].find((id) => id !== s.currentId)!;
    expect(run(s, student(other), { type: "answer", turn: s.turn })).toBe(s);
    expect(run(s, student(s.currentId!), { type: "answer", turn: s.turn - 1 })).toBe(s);
    expect(run(s, student(s.currentId!), { type: "judge", turn: s.turn, correct: true })).toBe(s);
  });

  it("верный ответ даёт балл отгадавшему и подсказывающему, повторное «Верно» — нет", () => {
    let s = toTurn();
    const me = s.currentId!;
    const hinter = hinterAt(s, 2000, world().connected)!;
    s = run(s, teacher, { type: "judge", turn: s.turn, correct: true }, world(), 2000);
    expect(s.players.find((p) => p.id === me)).toMatchObject({ score: 1, solved: true });
    expect(s.players.find((p) => p.id === hinter)!.score).toBe(1);
    expect(run(s, teacher, { type: "judge", turn: s.turn, correct: true })).toBe(s);
  });

  it("подсказывающие меняются каждые 10 секунд", () => {
    const s = toTurn();
    const c = world().connected;
    expect(hinterAt(s, 1000, c)).not.toBe(hinterAt(s, 12_000, c));
    expect(hinterAt(s, 1000, c)).toBe(hinterAt(s, 22_000, c));
  });

  it("все ходы подряд ведут к итогам", () => {
    let s = toTurn();
    let now = 1000;
    for (let i = 0; i < 3; i++) {
      expect(s.phase).toBe("turn");
      now += 100_000;
      s = tick(s, true, world(), now)!;
      expect(s.phase).toBe("reveal");
      now += 100_000;
      s = tick(s, true, world(), now)!;
    }
    expect(s.phase).toBe("results");
    expect(run(s, teacher, { type: "again" }).phase).toBe("choosing");
  });
});

describe("пауза и обрывы", () => {
  it("пауза замораживает таймер, действия игроков не проходят", () => {
    let s = toTurn();
    s = run(s, teacher, { type: "pause" }, world(), 11_000);
    expect(s).toMatchObject({ pause: "manual", endsAt: null, pausedLeftMs: 35_000 });
    expect(run(s, student(s.currentId!), { type: "answer", turn: s.turn })).toBe(s);
    s = run(s, teacher, { type: "resume" }, world(), 100_000);
    expect(s.endsAt).toBe(135_000);
  });

  it("отгадывающий пропал — 15 секунд ждём, потом он уходит в конец очереди", () => {
    let s = toTurn();
    const me = s.currentId!;
    const away = world(new Set([me]));
    s = tick(s, true, away, 2000)!;
    expect(s.lostAt).toBe(2000);
    s = tick(s, true, away, 2000 + LOST_MS)!;
    expect(s.currentId).not.toBe(me);
    expect(s.queue.at(-1)).toBe(me);
  });

  it("вернулся вовремя — ход продолжается", () => {
    let s = toTurn();
    const me = s.currentId!;
    s = tick(s, true, world(new Set([me])), 2000)!;
    s = tick(s, true, world(), 5000)!;
    expect(s).toMatchObject({ lostAt: null, currentId: me, phase: "turn" });
  });

  it("учитель пропал — пауза, через 10 минут игра закрывается", () => {
    let s = toTurn();
    s = tick(s, false, world(), 5000)!;
    expect(s.pause).toBe("teacher_away");
    expect(tick(s, true, world(), 9000)!.pause).toBeNull();
    expect(tick(s, false, world(), 5000 + TEACHER_AWAY_END_MS)).toBeNull();
  });

  it("закончить игру может только учитель", () => {
    const s = toTurn();
    expect(act(s, student(A), { type: "end" }, world(), 1000)).toBe(s);
    expect(act(s, teacher, { type: "end" }, world(), 1000)).toBeNull();
  });
});
