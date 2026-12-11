import { beforeEach, describe, expect, it, vi } from "vitest";

const { repoMock, mailMock, usersMock } = vi.hoisted(() => ({
  repoMock: { findPending: vi.fn(), markShown: vi.fn(), saveAnswer: vi.fn() },
  mailMock: { sendMail: vi.fn() },
  usersMock: { emailsByIds: vi.fn() },
}));
vi.mock("./repo.js", () => repoMock);
vi.mock("../mail/service.js", () => mailMock);
vi.mock("../users/service.js", () => usersMock);
vi.mock("../../plugins/env.js", () => ({ env: { SUPPORT_EMAIL: "support@matis-edu.ru" } }));
vi.mock("../../plugins/logger.js", () => ({ logEvent: vi.fn(), logTaskFailure: vi.fn() }));

const { getPendingPrompt, answerPrompt } = await import("./service.js");
const teacher = { sub: "11111111-1111-4111-8111-111111111111", schoolId: "22222222-2222-4222-8222-222222222222", role: "teacher" as const };

beforeEach(() => {
  vi.clearAllMocks();
  usersMock.emailsByIds.mockResolvedValue(new Map([[teacher.sub, "t@example.com"]]));
  mailMock.sendMail.mockResolvedValue(undefined);
});

describe("окно отзыва", () => {
  it("отдаёт окно учителю и отмечает показ", async () => {
    repoMock.findPending.mockResolvedValue({ variant: "active", firstName: "Евгений", students: 7 });
    expect(await getPendingPrompt(teacher)).toEqual({ variant: "active", firstName: "Евгений", students: 7 });
    expect(repoMock.markShown).toHaveBeenCalledWith(teacher.sub);
  });

  it("гостю урока и администратору окно не показывается", async () => {
    expect(await getPendingPrompt({ ...teacher, lessonScope: "33333333-3333-4333-8333-333333333333" })).toBeNull();
    expect(await getPendingPrompt({ ...teacher, role: "admin" })).toBeNull();
    expect(repoMock.findPending).not.toHaveBeenCalled();
  });

  it("неизвестный вариант в базе — окна нет", async () => {
    repoMock.findPending.mockResolvedValue({ variant: "???", firstName: "X", students: null });
    expect(await getPendingPrompt(teacher)).toBeNull();
  });

  it("отзыв уходит письмом в поддержку", async () => {
    repoMock.saveAnswer.mockResolvedValue({ firstName: "Евгений", variant: "active" });
    await answerPrompt(teacher, { choice: "review", chips: ["Доска"], comment: "<b>норм</b>" });
    await vi.waitFor(() => expect(mailMock.sendMail).toHaveBeenCalled());
    const mail = mailMock.sendMail.mock.calls[0]![0];
    expect(mail.to).toBe("support@matis-edu.ru");
    expect(mail.text).toContain("Доска");
    expect(mail.html).not.toContain("<b>");
  });

  it("«пропустить» закрывает окно без письма", async () => {
    repoMock.saveAnswer.mockResolvedValue({ firstName: "Евгений", variant: "active" });
    await answerPrompt(teacher, { choice: "skipped", chips: [], comment: "" });
    expect(repoMock.saveAnswer).toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 10));
    expect(mailMock.sendMail).not.toHaveBeenCalled();
  });

  it("повторный ответ не шлёт второе письмо", async () => {
    repoMock.saveAnswer.mockResolvedValue(null);
    await answerPrompt(teacher, { choice: "review", chips: [], comment: "ещё" });
    await new Promise((r) => setTimeout(r, 10));
    expect(mailMock.sendMail).not.toHaveBeenCalled();
  });
});
