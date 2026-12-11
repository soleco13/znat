import {
  feedbackPromptSchema,
  type AccessTokenPayload,
  type FeedbackAnswerRequest,
  type FeedbackPrompt,
} from "@school/shared";
import { env } from "../../plugins/env.js";
import { logEvent, logTaskFailure } from "../../plugins/logger.js";
import { sendMail } from "../mail/service.js";
import { emailsByIds } from "../users/service.js";
import * as repo from "./repo.js";

/**
 * Разовое окно «Как вам Матис?» (11.12.2026). Строку в `feedback_prompts`
 * заводит владелец вручную — для адресатов писем и потом для новых учителей,
 * начавших вести уроки. Показ только самому учителю (гость урока с правами
 * учителя окна не видит), один раз: любой ответ его закрывает навсегда.
 */
export async function getPendingPrompt(user: AccessTokenPayload): Promise<FeedbackPrompt | null> {
  if (user.lessonScope || user.role !== "teacher") return null;
  const row = await repo.findPending(user.sub);
  if (!row) return null;
  const parsed = feedbackPromptSchema.safeParse({
    variant: row.variant,
    firstName: row.firstName,
    students: row.students ?? undefined,
  });
  if (!parsed.success) return null;
  await repo.markShown(user.sub);
  return parsed.data;
}

const CHOICE_LABEL: Record<FeedbackAnswerRequest["choice"], string> = {
  review: "Оставил отзыв",
  leaving: "Больше не пользуется Матисом",
  skipped: "Закрыл окно без ответа",
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function answerPrompt(user: AccessTokenPayload, answer: FeedbackAnswerRequest): Promise<void> {
  if (user.lessonScope) return;
  const saved = await repo.saveAnswer(user.sub, answer);
  if (!saved) return;
  logEvent("feedback_answered", { userId: user.sub, choice: answer.choice, chips: answer.chips.length, hasComment: answer.comment.length > 0 });
  if (answer.choice === "skipped") return;

  // Письмо владельцу — не на критическом пути: сбой SMTP не ломает ответ.
  void (async () => {
    const email = (await emailsByIds([user.sub])).get(user.sub) ?? user.sub;
    const lines = [
      `${saved.firstName} (${email}), вариант «${saved.variant}»`,
      `Ответ: ${CHOICE_LABEL[answer.choice]}`,
      `Выбрано: ${answer.chips.length ? answer.chips.join(", ") : "—"}`,
      `Комментарий: ${answer.comment.trim() || "—"}`,
    ];
    if (answer.choice === "review") lines.push("", "Обещан подарок: месяц «Репетитора» — включить в «Платформе».");
    await sendMail({
      to: env.SUPPORT_EMAIL,
      subject: `Отзыв в кабинете: ${saved.firstName}`,
      text: lines.join("\n"),
      html: lines.map((l) => `<p>${escapeHtml(l) || "&nbsp;"}</p>`).join(""),
    });
  })().catch((err: unknown) => logTaskFailure("feedback_mail", err, { userId: user.sub }));
}
