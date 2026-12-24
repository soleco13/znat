import { describe, expect, it } from "vitest";
import { GUESS_MAX_PLAYERS, GUESS_OPTIONS, guessSubjectSchema } from "@school/shared";
import { dealWords, wordPool } from "./words.js";

describe("банк слов", () => {
  it("по любому предмету и классу хватает на десятерых без повторов", () => {
    for (const subject of guessSubjectSchema.options) {
      for (let grade = 5; grade <= 9; grade++) {
        const choosers = Array.from({ length: GUESS_MAX_PLAYERS }, (_, i) => `p${i}`);
        const words = Object.values(dealWords(wordPool(subject, grade), choosers, GUESS_OPTIONS, Math.random)).flat();
        expect(words.every((w) => typeof w === "string" && w.length > 0)).toBe(true);
        expect(new Set(words).size).toBe(GUESS_MAX_PLAYERS * GUESS_OPTIONS);
      }
    }
  });

  it("слова старших классов не подмешиваются, пока хватает своих", () => {
    expect(wordPool("any", 5)).not.toContain("Парабола");
    expect(wordPool("math", 9)).toContain("Парабола");
  });

  it("слова короткие — влезают в рамку на камере", () => {
    expect(wordPool("any", 9).filter((w) => w.length > 32)).toEqual([]);
  });
});
