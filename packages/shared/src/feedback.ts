import { z } from "zod";

/**
 * Разовое окно «Как вам Матис?» в кабинете учителя (11.12.2026). Кому и с каким
 * текстом его показать, заводит владелец (строка в `feedback_prompts`);
 * любой ответ — в том числе «пропустить» — последний показ.
 *
 * Вариант определяет текст (`apps/web/src/features/feedback/feedback-copy.ts`):
 * active — ведёт уроки; active_payment — ведёт и бросил оплату; payment —
 * бросил оплату; tried — заходил, уроков нет или был один; tried_gifted — то
 * же, но подарок уже включён и за ответ его продлевают; gift_recording — не
 * вопрос, а благодарность: «Репетитор» с записью уроков уже подарен, просим
 * рассказать о Матисе (12.12.2026). Тариф включить ДО показа окна.
 */
export const feedbackVariantSchema = z.enum(["active", "active_payment", "payment", "tried", "tried_gifted", "gift_recording"]);
export type FeedbackVariant = z.infer<typeof feedbackVariantSchema>;

export const feedbackPromptSchema = z.object({
  variant: feedbackVariantSchema,
  /** Обращение — как в письме: «Евгений», «Петр Александрович». */
  firstName: z.string().min(1).max(80),
  /** Сколько учеников было на уроках — для текста «провели уроки с N учениками». */
  students: z.number().int().min(0).optional(),
});
export type FeedbackPrompt = z.infer<typeof feedbackPromptSchema>;

/** `GET /feedback-prompt` — окно, которое нужно показать, или null. */
export const feedbackPromptResponseSchema = z.object({ prompt: feedbackPromptSchema.nullable() });
export type FeedbackPromptResponse = z.infer<typeof feedbackPromptResponseSchema>;

/** `POST /feedback-prompt/answer` — ответ; после него окно больше не показывается. */
export const feedbackAnswerRequestSchema = z.object({
  choice: z.enum(["review", "leaving", "skipped"]),
  chips: z.array(z.string().min(1).max(60)).max(12).default([]),
  comment: z.string().max(2000).default(""),
});
export type FeedbackAnswerRequest = z.infer<typeof feedbackAnswerRequestSchema>;
