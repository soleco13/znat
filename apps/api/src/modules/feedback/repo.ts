import { and, eq, isNull } from "drizzle-orm";
import { db } from "../../db/client.js";
import { feedbackPrompts } from "../../db/schema.js";

export interface PendingPromptRow {
  variant: string;
  firstName: string;
  students: number | null;
}

/** Окно, на которое ещё не ответили (любой ответ, включая «пропустить», закрывает его). */
export async function findPending(userId: string): Promise<PendingPromptRow | null> {
  const [row] = await db
    .select({ variant: feedbackPrompts.variant, firstName: feedbackPrompts.firstName, students: feedbackPrompts.students })
    .from(feedbackPrompts)
    .where(and(eq(feedbackPrompts.userId, userId), isNull(feedbackPrompts.answeredAt)))
    .limit(1);
  return row ?? null;
}

export async function markShown(userId: string): Promise<void> {
  await db
    .update(feedbackPrompts)
    .set({ shownAt: new Date() })
    .where(and(eq(feedbackPrompts.userId, userId), isNull(feedbackPrompts.shownAt)));
}

/** Записывает ответ один раз; вернёт false, если окна нет или ответ уже был. */
export async function saveAnswer(
  userId: string,
  answer: { choice: string; chips: string[]; comment: string },
): Promise<{ firstName: string; variant: string } | null> {
  const [row] = await db
    .update(feedbackPrompts)
    .set({ answeredAt: new Date(), choice: answer.choice, chips: answer.chips, comment: answer.comment })
    .where(and(eq(feedbackPrompts.userId, userId), isNull(feedbackPrompts.answeredAt)))
    .returning({ firstName: feedbackPrompts.firstName, variant: feedbackPrompts.variant });
  return row ?? null;
}
