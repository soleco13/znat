import { describe, expect, it } from "vitest";
import { lessonPeopleSchema, type ParticipantSnapshot } from "@school/shared";
import { toLessonPeople } from "./lesson-people.js";

const LESSON = "3f0c1b9e-0000-4000-8000-000000000001";
const person = (over: Partial<ParticipantSnapshot>): ParticipantSnapshot => ({
  userId: "u",
  fullName: "Имя",
  kind: "guest",
  role: null,
  connected: true,
  handRaised: false,
  handRaisedAt: null,
  pinned: false,
  permissions: { canDraw: false, canSpeak: false, canShareScreen: false, canPublishVideo: false },
  cohost: false,
  joinedAt: "2026-12-25T10:00:00.000Z",
  ...over,
});
const pupils = (count: number) => Array.from({ length: count }, (_, i) => person({ userId: `g${i}`, fullName: `Ученик ${i + 1}`, joinedAt: `2026-12-25T10:${String(i).padStart(2, "0")}:00.000Z` }));

describe("кто уже на уроке — экран входа", () => {
  it("пустой урок", () => {
    expect(toLessonPeople([], LESSON)).toEqual({ n: 0, p: [] });
  });

  it("не больше десяти картинок, число — всех; ответ по схеме", () => {
    const res = toLessonPeople(pupils(15), LESSON);
    expect(res.n).toBe(15);
    expect(res.p).toHaveLength(10);
    expect(() => lessonPeopleSchema.parse(res)).not.toThrow();
  });

  it("сотрудники первыми, роль видна по картинке", () => {
    const res = toLessonPeople(
      [...pupils(1), person({ userId: "t1", kind: "staff", role: "teacher", joinedAt: "2026-12-25T11:00:00.000Z" }), person({ userId: "a1", kind: "staff", role: "admin", joinedAt: "2026-12-25T12:00:00.000Z" })],
      LESSON,
    );
    expect(res.p.map((x) => x[0]).join("")).toBe("tas");
  });

  it("ни имён, ни id в ответе нет", () => {
    const text = JSON.stringify(toLessonPeople([person({ userId: "secret-id", fullName: "Мария Петрова" })], LESSON));
    expect(text).not.toMatch(/secret-id|Мария|Петрова/);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(["n", "p"]);
  });

  it("невидимку и отключившегося не считаем", () => {
    expect(toLessonPeople([person({ hidden: true }), person({ connected: false })], LESSON)).toEqual({ n: 0, p: [] });
  });

  it("до восьми учеников — все разного цвета", () => {
    expect(new Set(toLessonPeople(pupils(8), LESSON).p).size).toBe(8);
  });
});
