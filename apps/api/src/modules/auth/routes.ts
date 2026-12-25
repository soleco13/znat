import type { FastifyInstance } from "fastify";
import {
  changePasswordRequestSchema,
  forgotPasswordRequestSchema,
  loginRequestSchema,
  meResponseSchema,
  resetPasswordRequestSchema,
  spaceSchema,
  switchSpaceRequestSchema,
} from "@school/shared";
import { z } from "zod";
import * as authService from "./service.js";
import { AppError } from "../../plugins/errors.js";
import { env } from "../../plugins/env.js";
import { hashForLog, logEvent, setLogContext } from "../../plugins/logger.js";

const REFRESH_COOKIE = "refresh_token";
const REFRESH_COOKIE_PATH = "/api/v1/auth";

function setRefreshCookie(reply: import("fastify").FastifyReply, token: string, expiresAt: Date) {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: REFRESH_COOKIE_PATH,
    expires: expiresAt,
    signed: true,
  });
}

function failureReason(err: unknown): string {
  return err instanceof AppError ? err.code : "internal_error";
}

function toMeResponse(user: { id: string; schoolId: string; email: string; fullName: string; role: string; roles?: string[] }) {
  return meResponseSchema.parse({
    id: user.id,
    schoolId: user.schoolId,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    roles: user.roles ?? [user.role],
  });
}

function presentedRefresh(request: import("fastify").FastifyRequest): string {
  const presented = request.cookies[REFRESH_COOKIE];
  const unsigned = presented ? request.unsignCookie(presented) : null;
  if (!unsigned?.valid || !unsigned.value) {
    throw new AppError(401, "invalid_refresh_token", "Сессия истекла — войдите заново");
  }
  return unsigned.value;
}

export default async function authRoutes(app: FastifyInstance) {
  app.post("/auth/login", async (request, reply) => {
    const body = loginRequestSchema.parse(request.body);
    let result;
    try {
      result = await authService.login(body.email, body.password);
    } catch (err) {
      logEvent("auth_failure", { method: "password", reason: failureReason(err), emailHash: hashForLog(body.email) }, "warn", request.log);
      throw err;
    }
    setLogContext({ userId: result.user.id, schoolId: result.user.schoolId });
    logEvent("auth_success", { method: "password", role: result.user.role }, "info", request.log);
    setRefreshCookie(reply, result.refreshToken, result.refreshExpiresAt);
    return reply.send({ accessToken: result.accessToken, user: toMeResponse(result.user) });
  });

  app.post("/auth/refresh", async (request, reply) => {
    const presented = request.cookies[REFRESH_COOKIE];
    if (!presented) {
      throw new AppError(401, "missing_refresh_token", "Отсутствует refresh-токен");
    }
    const unsigned = request.unsignCookie(presented);
    if (!unsigned.valid || !unsigned.value) {
      throw new AppError(401, "invalid_refresh_token", "Недействительный refresh-токен");
    }
    let result;
    try {
      result = await authService.refresh(unsigned.value);
    } catch (err) {
      // Протухшая сессия — обычное дело; повторное предъявление токена — признак кражи.
      const reason = failureReason(err);
      logEvent("auth_failure", { method: "refresh", reason }, reason === "refresh_token_reused" ? "warn" : "info", request.log);
      throw err;
    }
    setLogContext({ userId: result.user.id, schoolId: result.user.schoolId });
    logEvent("auth_success", { method: "refresh", role: result.user.role }, "debug", request.log);
    setRefreshCookie(reply, result.refreshToken, result.refreshExpiresAt);
    return reply.send({ accessToken: result.accessToken, user: toMeResponse(result.user) });
  });

  app.post("/auth/logout", async (request, reply) => {
    const presented = request.cookies[REFRESH_COOKIE];
    if (presented) {
      const unsigned = request.unsignCookie(presented);
      if (unsigned.valid && unsigned.value) {
        await authService.logout(unsigned.value);
      }
    }
    reply.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
    return reply.send({ ok: true });
  });

  const passwordLimited = { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } };

  app.post("/auth/password/forgot", passwordLimited, async (request, reply) => {
    const body = forgotPasswordRequestSchema.parse(request.body);
    await authService.requestPasswordReset(body.email);
    return reply.status(202).send({ ok: true });
  });

  app.post("/auth/password/reset", passwordLimited, async (request, reply) => {
    const body = resetPasswordRequestSchema.parse(request.body);
    await authService.resetPassword(body.token, body.password);
    return reply.send({ ok: true });
  });

  app.post(
    "/auth/password/change",
    { preHandler: app.authenticate, ...passwordLimited },
    async (request, reply) => {
      const body = changePasswordRequestSchema.parse(request.body);
      const result = await authService.changePassword(request.user.sub, body.currentPassword, body.newPassword, request.user.schoolId);
      setRefreshCookie(reply, result.refreshToken, result.refreshExpiresAt);
      return reply.send({ accessToken: result.accessToken, user: toMeResponse(result.user) });
    },
  );

  // Открытая вкладка подтверждает «я здесь»: отметку ставит `authenticate`.
  app.get("/auth/ping", { preHandler: app.authenticate }, async () => ({ ok: true }));

  app.get("/auth/me", { preHandler: app.authenticate }, async (request, reply) => {
    const user = await authService.getUserOrThrow(request.user.sub);
    // Э15.1: школа и роли — выбранного пространства (из токена), не домашние.
    return reply.send(
      toMeResponse({ ...user, schoolId: request.user.schoolId, role: request.user.role, roles: request.user.roles }),
    );
  });

  /** Э15.1 — пространства пользователя (переключатель в шапке). */
  app.get("/auth/spaces", { preHandler: app.authenticate }, async (request, reply) => {
    if (request.user.lessonScope) throw new AppError(403, "forbidden", "Недоступно в гостевой сессии");
    const spaces = await authService.listSpaces(request.user.sub, request.user.schoolId, request.user.superAdmin === true);
    return reply.send(z.array(spaceSchema).parse(spaces));
  });

  /** Э15.1 — переключение пространства: новая пара прав для выбранного членства. */
  app.post("/auth/switch", { preHandler: app.authenticate }, async (request, reply) => {
    if (request.user.lessonScope) throw new AppError(403, "forbidden", "Недоступно в гостевой сессии");
    const body = switchSpaceRequestSchema.parse(request.body);
    const result = await authService.switchSpace(presentedRefresh(request), request.user.sub, body.schoolId);
    setLogContext({ userId: result.user.id, schoolId: result.user.schoolId });
    return reply.send({ accessToken: result.accessToken, user: toMeResponse(result.user) });
  });
}
