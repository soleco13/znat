import type { FastifyInstance } from "fastify";
import { guessActionSchema, startGuessRequestSchema, type GuessStateResponse } from "@school/shared";
import * as gamesService from "./service.js";

/** Игра внутри урока: учитель и ученики этого урока. Права проверяет сервис. */
export default async function gamesRoutes(app: FastifyInstance) {
  const lessonAccess = { preHandler: app.requireLessonAccess };

  app.get<{ Params: { id: string } }>("/lessons/:id/game", lessonAccess, async (request): Promise<GuessStateResponse> => {
    return { game: await gamesService.getView(request.params.id, request.lessonActor.participantId) };
  });

  app.post<{ Params: { id: string } }>("/lessons/:id/game", lessonAccess, async (request): Promise<GuessStateResponse> => {
    const { settings } = startGuessRequestSchema.parse(request.body);
    return { game: await gamesService.start(request.params.id, request.lessonActor.participantId, settings) };
  });

  app.post<{ Params: { id: string } }>(
    "/lessons/:id/game/actions",
    lessonAccess,
    async (request): Promise<GuessStateResponse> => {
      const action = guessActionSchema.parse(request.body);
      return { game: await gamesService.doAction(request.params.id, request.lessonActor.participantId, action) };
    },
  );
}
