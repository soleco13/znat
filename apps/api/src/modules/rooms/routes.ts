import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  handRaiseRequestSchema,
  liveLessonsResponseSchema,
  lowerHandsRequestSchema,
  listChatQuerySchema,
  pinParticipantRequestSchema,
  sendChatMessageRequestSchema,
  setDrawForAllRequestSchema,
  setChatFilesLockedRequestSchema,
  setChatLockedRequestSchema,
  setCohostRequestSchema,
  setEntryLockedRequestSchema,
  setLessonModeRequestSchema,
  setLessonStageRequestSchema,
  updateParticipantPermissionsRequestSchema,
  joinLessonRequestSchema,
  leaveLessonRequestSchema,
  type LessonKnocksResponse,
} from "@school/shared";
import * as roomsService from "./service.js";
import { AppError } from "../../plugins/errors.js";
import { logEvent } from "../../plugins/logger.js";
import { UPLOAD_LIMITS, openStreamedUpload } from "../../plugins/uploads.js";

const chatFilePageParamsSchema = z.object({ fileId: z.string().uuid(), page: z.coerce.number().int().min(1) });

/**
 * Э12.4: эндпоинты урока делятся на два периметра.
 *  - Доступны и персоналу, и гостю-ученику одного урока (`requireLessonAccess`
 *    → `request.lessonActor`): вход/выход, поднять руку, чат.
 *  - Только персонал (`app.authenticate` + проверка роли в сервисе): режим
 *    урока, права участников, мьют, закрепление, модерация чата.
 */
export default async function roomsRoutes(app: FastifyInstance) {
  // ─── Периметр «персонал ∪ гость этого урока» ───────────────────────────────
  const lessonAccess = { preHandler: app.requireLessonAccess };

  app.post<{ Params: { id: string } }>("/lessons/:id/join", lessonAccess, async (request, reply) => {
    const actor = request.lessonActor;
    const started = performance.now();
    logEvent("lesson_join_started", { kind: actor.kind }, "info", request.log);
    let result;
    try {
      const body = joinLessonRequestSchema.parse(request.body ?? {});
      result = await roomsService.join(actor, request.params.id, { invisible: body.invisible, tabId: body.tabId });
    } catch (err) {
      const reason = err instanceof AppError ? err.code : "internal_error";
      logEvent(
        "lesson_join_failed",
        { kind: actor.kind, reason, durationMs: Math.round(performance.now() - started) },
        reason === "internal_error" ? "error" : "warn",
        request.log,
      );
      throw err;
    }
    logEvent(
      "lesson_join_success",
      {
        kind: actor.kind,
        durationMs: Math.round(performance.now() - started),
        participants: result.participants.length,
        lessonMode: result.lessonMode,
        entryLocked: result.entryLocked,
      },
      "info",
      request.log,
    );
    return reply.send(result);
  });

  /** Кружки «кто уже на уроке» на экране входа (2026-12-25). */
  app.get<{ Params: { id: string } }>("/lessons/:id/people", lessonAccess, async (request, reply) => {
    reply.header("cache-control", "no-store");
    return reply.send(await roomsService.lessonPeopleFor(request.lessonActor, request.params.id));
  });

  app.post<{ Params: { id: string } }>("/lessons/:id/leave", lessonAccess, async (request, reply) => {
    const body = leaveLessonRequestSchema.parse(request.body ?? {});
    await roomsService.leave(request.lessonActor, request.params.id, body.tabId);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>(
    "/lessons/:id/hand-raise",
    lessonAccess,
    async (request, reply) => {
      const body = handRaiseRequestSchema.parse(request.body);
      await roomsService.setHandRaised(request.lessonActor, request.params.id, body.raised);
      return reply.status(204).send();
    },
  );

  app.get<{ Params: { id: string } }>("/lessons/:id/chat", lessonAccess, async (request, reply) => {
    const query = listChatQuerySchema.parse(request.query);
    const messages = await roomsService.listChatHistory(request.lessonActor, request.params.id, query);
    return reply.send({ items: messages });
  });

  // Пользовательский баг (2026-09-14): «2 демонстрации разом ломают сетку»
  // — клиент теперь СНАЧАЛА спрашивает разрешение здесь, публикует трек
  // только при `granted: true` (см. докстринг `roomsService.claimScreenShare`).
  app.post<{ Params: { id: string } }>(
    "/lessons/:id/screen-share/claim",
    lessonAccess,
    async (request, reply) => {
      const result = await roomsService.claimScreenShare(request.lessonActor, request.params.id);
      return reply.send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    "/lessons/:id/screen-share/release",
    lessonAccess,
    async (request, reply) => {
      await roomsService.releaseScreenShareClaim(request.lessonActor, request.params.id);
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { id: string } }>("/lessons/:id/chat", lessonAccess, async (request, reply) => {
    const body = sendChatMessageRequestSchema.parse(request.body);
    const message = await roomsService.sendChatMessage(
      request.lessonActor,
      request.params.id,
      body.body,
      body.clientMessageId,
      body.fileId,
    );
    return reply.status(201).send(message);
  });

  app.post<{ Params: { id: string } }>("/lessons/:id/chat-files", lessonAccess, async (request, reply) => {
    await roomsService.assertCanUploadChatFile(request.lessonActor, request.params.id);
    const upload = await openStreamedUpload(request, UPLOAD_LIMITS.chatFile);
    const file = await roomsService.uploadChatFile(request.lessonActor, request.params.id, upload);
    return reply.status(201).send(file);
  });

  app.get<{ Params: { id: string; fileId: string; page: string } }>(
    "/lessons/:id/chat-files/:fileId/pages/:page",
    lessonAccess,
    async (request, reply) => {
      const params = chatFilePageParamsSchema.parse(request.params);
      return reply.send(await roomsService.getChatFilePage(request.lessonActor, request.params.id, params.fileId, params.page));
    },
  );

  // ─── Периметр «только персонал» ────────────────────────────────────────────
  const staff = { preHandler: app.authenticate };

  // Э12 полировка — «сколько человек в уроке сейчас» для списка уроков
  // (LessonsListPage). Статический путь, Fastify не спутает его с
  // «/lessons/:id/...» ниже.
  app.get<{ Querystring: { ids?: string } }>(
    "/lessons/presence-counts",
    staff,
    async (request, reply) => {
      const ids = (request.query.ids ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const counts = await roomsService.getPresenceCounts(request.user.schoolId, ids);
      return reply.send({ counts });
    },
  );

  // «Сейчас идёт»: один запрос на всю школу, без списка id в адресе.
  app.get("/lessons/live", { preHandler: [app.authenticate, app.requireRole("admin", "teacher")] }, async (request, reply) => {
    return reply.send(liveLessonsResponseSchema.parse({ counts: await roomsService.getLiveLessons(request.user) }));
  });

  app.patch<{ Params: { id: string; userId: string } }>(
    "/lessons/:id/participants/:userId/permissions",
    staff,
    async (request, reply) => {
      const body = updateParticipantPermissionsRequestSchema.parse(request.body);
      await roomsService.updatePermissions(
        request.user.schoolId,
        request.params.id,
        request.user,
        request.params.userId,
        body,
      );
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { id: string; userId: string } }>(
    "/lessons/:id/participants/:userId/mute",
    staff,
    async (request, reply) => {
      await roomsService.muteParticipantNow(
        request.user.schoolId,
        request.params.id,
        request.user,
        request.params.userId,
      );
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { id: string; userId: string } }>(
    "/lessons/:id/participants/:userId/remove",
    staff,
    async (request, reply) => {
      await roomsService.removeParticipant(
        request.user.schoolId,
        request.params.id,
        request.user,
        request.params.userId,
      );
      return reply.status(204).send();
    },
  );

  app.patch<{ Params: { id: string } }>("/lessons/:id/entry", staff, async (request, reply) => {
    const body = setEntryLockedRequestSchema.parse(request.body);
    await roomsService.setEntryLocked(request.user.schoolId, request.params.id, request.user, body.locked);
    return reply.status(204).send();
  });

  // Комната ожидания (2026-10-17): кто просит войти при закрытом входе, впустить/отклонить.
  app.get<{ Params: { id: string } }>("/lessons/:id/knocks", staff, async (request, reply) => {
    const knocks = await roomsService.listKnocks(request.user.schoolId, request.params.id, request.user);
    const response: LessonKnocksResponse = { knocks };
    return reply.send(response);
  });

  app.post<{ Params: { id: string; knockId: string } }>("/lessons/:id/knocks/:knockId/admit", staff, async (request, reply) => {
    await roomsService.decideKnock(request.user.schoolId, request.params.id, request.user, request.params.knockId, true);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string; knockId: string } }>("/lessons/:id/knocks/:knockId/deny", staff, async (request, reply) => {
    await roomsService.decideKnock(request.user.schoolId, request.params.id, request.user, request.params.knockId, false);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/lessons/:id/knocks/admit-all", staff, async (request, reply) => {
    await roomsService.decideKnock(request.user.schoolId, request.params.id, request.user, null, true);
    return reply.status(204).send();
  });

  app.patch<{ Params: { id: string } }>("/lessons/:id/chat-lock", staff, async (request, reply) => {
    const body = setChatLockedRequestSchema.parse(request.body);
    await roomsService.setChatLocked(request.user.schoolId, request.params.id, request.user, body.locked);
    return reply.status(204).send();
  });

  app.patch<{ Params: { id: string } }>("/lessons/:id/chat-files-lock", staff, async (request, reply) => {
    const body = setChatFilesLockedRequestSchema.parse(request.body);
    await roomsService.setChatFilesLocked(request.user.schoolId, request.params.id, request.user, body.locked);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string; messageId: string } }>("/lessons/:id/chat/:messageId/restore", staff, async (request, reply) => {
    await roomsService.restoreChatMessage(request.user.schoolId, request.params.id, request.user, request.params.messageId);
    return reply.status(204).send();
  });

  // Права учителя внешнему участнику — только администратор (см. `setCohost`).
  app.patch<{ Params: { id: string; userId: string } }>(
    "/lessons/:id/participants/:userId/cohost",
    staff,
    async (request, reply) => {
      const body = setCohostRequestSchema.parse(request.body);
      await roomsService.setCohost(
        request.user.schoolId,
        request.params.id,
        request.user,
        request.params.userId,
        body.cohost,
      );
      return reply.status(204).send();
    },
  );

  app.post<{ Params: { id: string } }>("/lessons/:id/hands/lower", staff, async (request, reply) => {
    const body = lowerHandsRequestSchema.parse(request.body ?? {});
    await roomsService.lowerHands(request.user.schoolId, request.params.id, request.user, body.userId);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/lessons/:id/mute-all", staff, async (request, reply) => {
    await roomsService.muteAllNow(request.user.schoolId, request.params.id, request.user);
    return reply.status(204).send();
  });

  app.patch<{ Params: { id: string; userId: string } }>(
    "/lessons/:id/participants/:userId/pin",
    staff,
    async (request, reply) => {
      const body = pinParticipantRequestSchema.parse(request.body);
      await roomsService.setPinned(
        request.user.schoolId,
        request.params.id,
        request.user,
        request.params.userId,
        body.pinned,
      );
      return reply.status(204).send();
    },
  );

  app.patch<{ Params: { id: string } }>("/lessons/:id/mode", staff, async (request, reply) => {
    const body = setLessonModeRequestSchema.parse(request.body);
    await roomsService.setLessonMode(request.user.schoolId, request.params.id, request.user, body.mode);
    return reply.status(204).send();
  });

  app.patch<{ Params: { id: string } }>("/lessons/:id/stage", staff, async (request, reply) => {
    const body = setLessonStageRequestSchema.parse(request.body);
    await roomsService.setLessonStage(request.user.schoolId, request.params.id, request.user, body.stage);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string } }>("/lessons/:id/draw-all", staff, async (request, reply) => {
    const body = setDrawForAllRequestSchema.parse(request.body);
    await roomsService.setDrawForAllStudents(
      request.user.schoolId,
      request.params.id,
      request.user,
      body.canDraw,
    );
    return reply.status(204).send();
  });

  app.delete<{ Params: { id: string; messageId: string } }>(
    "/lessons/:id/chat/:messageId",
    staff,
    async (request, reply) => {
      await roomsService.deleteChatMessage(
        request.user.schoolId,
        request.params.id,
        request.user,
        request.params.messageId,
      );
      return reply.status(204).send();
    },
  );
}
