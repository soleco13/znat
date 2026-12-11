import type { FastifyInstance } from "fastify";
import { feedbackAnswerRequestSchema, feedbackPromptResponseSchema } from "@school/shared";
import * as service from "./service.js";

/** Разовое окно «Как вам Матис?» в кабинете учителя (11.12.2026). */
export default async function feedbackRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/feedback-prompt", async (request, reply) => {
    const prompt = await service.getPendingPrompt(request.user);
    return reply.send(feedbackPromptResponseSchema.parse({ prompt }));
  });

  app.post("/feedback-prompt/answer", async (request, reply) => {
    const answer = feedbackAnswerRequestSchema.parse(request.body);
    await service.answerPrompt(request.user, answer);
    return reply.code(204).send();
  });
}
