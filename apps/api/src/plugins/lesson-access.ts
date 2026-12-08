import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Role } from "@school/shared";
import { verifyAccessToken } from "../modules/auth/service.js";
import {
  GUEST_COOKIE_NAME,
  resolveGuestSession,
  type LessonActor,
} from "../modules/guests/service.js";
import * as roomsService from "../modules/rooms/service.js";
import * as usersService from "../modules/users/service.js";
import { findUserById as findAnyUserById } from "../modules/auth/repo.js";
import { AppError } from "./errors.js";
import { setLogContext } from "./logger.js";

declare module "fastify" {
  interface FastifyInstance {
    requireLessonAccess: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /**
     * Э12.5 — как `requireLessonAccess`, но без привязки к `:id` в пути:
     * для эндпоинтов, где урок не в URL (`/activities/:id/*`). Резолвит
     * actor из Bearer (staff) или гостевой куки; конкретный урок сверяет
     * уже сервис по загруженной активности.
     */
    resolveLessonActor: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /** Нормализованный участник урока — заполняется `requireLessonAccess`/`resolveLessonActor` (Э12.4/12.5). */
    lessonActor: LessonActor;
  }
}

/** Bearer → staff-actor (с подгрузкой имени). Общий кусок обоих guard'ов. */
async function resolveStaffActor(request: FastifyRequest, lessonId: string): Promise<LessonActor> {
  const header = request.headers.authorization!;
  let user;
  try {
    user = await verifyAccessToken(header.slice("Bearer ".length));
  } catch {
    throw new AppError(401, "invalid_token", "Недействительный или просроченный access-токен");
  }
  request.user = user;
  // Супер-админ в чужом пространстве в нём не состоит — имя берём из его аккаунта.
  const profile =
    (await usersService.getUserForAuth(user.schoolId, user.sub)) ??
    (user.superAdmin ? await findAnyUserById(user.sub) : null);
  return {
    kind: "staff",
    participantId: user.sub,
    schoolId: user.schoolId,
    role: user.role as Role,
    lessonId,
    displayName: profile?.fullName ?? "Без имени",
  };
}

/**
 * Э12.4 (§1.6 план-ТЗ) — единый guard для эндпоинтов, доступных и персоналу,
 * и гостю-ученику одного урока. Читать построчно (CLAUDE.md «не делегировать
 * вслепую»): различает два периметра токенов и обязан не перепутать их.
 *
 *  - `Authorization: Bearer <access>` → персонал (`request.user` + `staff`-actor);
 *  - кука `guest_session` → гость (`resolveGuestSession` сверяет подпись,
 *    срок и актуальность ссылки урока), при этом `lessonId` из токена обязан
 *    совпасть с `:id` в пути — гостевая сессия строго одного урока.
 *
 * Авторизацию (admin любой урок / teacher только свой / methodist не в урок)
 * по-прежнему делает сервис `rooms`/`canvas` — здесь только аутентификация и
 * привязка actor к уроку из пути.
 */
/** Урок и участник (он же LiveKit identity) — во все строки лога этого запроса. */
function withLogContext<T extends LessonActor>(actor: T): T {
  setLogContext({
    participantId: actor.participantId,
    schoolId: actor.schoolId,
    ...(actor.lessonId ? { lessonId: actor.lessonId } : {}),
    ...(actor.kind === "staff" ? { userId: actor.participantId } : {}),
  });
  return actor;
}

export default fp(async function lessonAccessPlugin(app: FastifyInstance) {
  app.decorate("requireLessonAccess", async (request: FastifyRequest) => {
    const lessonId = (request.params as { id?: string }).id;
    if (!lessonId) {
      throw new AppError(400, "missing_lesson_id", "Не указан урок");
    }

    const header = request.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      request.lessonActor = withLogContext(await resolveStaffActor(request, lessonId));
      return;
    }

    const cookie = request.cookies?.[GUEST_COOKIE_NAME];
    if (cookie) {
      const actor = await resolveGuestSession(cookie);
      if (actor.lessonId !== lessonId) {
        throw new AppError(403, "guest_wrong_lesson", "Гостевая сессия относится к другому уроку");
      }
      await roomsService.assertGuestNotLockedOut(actor.lessonId, actor.participantId);
      request.lessonActor = withLogContext(actor);
      return;
    }

    throw new AppError(401, "missing_token", "Требуется вход в урок");
  });

  app.decorate("resolveLessonActor", async (request: FastifyRequest) => {
    const header = request.headers.authorization;
    if (header?.startsWith("Bearer ")) {
      // `lessonId` неизвестен из пути — сервис проставит проверку урока по
      // загруженной активности; для staff-actor поле здесь не используется.
      request.lessonActor = withLogContext(await resolveStaffActor(request, ""));
      return;
    }

    const cookie = request.cookies?.[GUEST_COOKIE_NAME];
    if (cookie) {
      // Гостевой actor несёт свой `lessonId` (из подписанного JWT) — сервис
      // сверит его с `activity.lessonId`.
      const actor = await resolveGuestSession(cookie);
      await roomsService.assertGuestNotLockedOut(actor.lessonId, actor.participantId);
      request.lessonActor = withLogContext(actor);
      return;
    }

    throw new AppError(401, "missing_token", "Требуется вход в урок");
  });
});
