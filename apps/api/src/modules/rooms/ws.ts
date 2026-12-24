import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { clientRoomMessageSchema, type ServerRoomMessage } from "@school/shared";
import { verifyAccessToken } from "../auth/service.js";
import { GUEST_COOKIE_NAME, resolveGuestSession } from "../guests/service.js";
import { verifyRecorderToken } from "../recorder-auth/service.js";
import * as recordingsService from "../recordings/service.js";
import { roomEvents, statsRelay } from "./events.js";
import { SUPERSEDED_CLOSE_CODE, registerSocket, unregisterSocket } from "./socket-registry.js";
import * as roomsService from "./service.js";
import { AppError } from "../../plugins/errors.js";
import { logEvent, safeClientId } from "../../plugins/logger.js";

const PING_INTERVAL_MS = 20_000;
/** Сообщения браузера (окно связи): размер и частота на одно соединение. */
const CLIENT_MESSAGE_MAX_BYTES = 2048;
const CLIENT_MESSAGES_PER_SECOND = 5;
const CLIENT_MESSAGES_BURST = 10;

const querySchema = z.object({
  // Э12.4: персонал передаёт access-токен в query; гость-ученик его не
  // имеет (httpOnly-кука) — тогда токен опускается и берётся кука.
  token: z.string().min(1).optional(),
  // Э10.6: recorder шаблона записи — отдельный параметр, не смешивается с
  // `token` (тот разбирается как staff access-токен, recorder подписан
  // другим секретом и не участник урока — см. handleRecorderConnection).
  recorderToken: z.string().min(1).optional(),
  lessonId: z.string().uuid(),
  // Корреляция с клиентом: сессия вкладки и номер попытки подключения
  // (0 — первое, дальше — переподключения useRoomSocket).
  cs: z.string().optional(),
  attempt: z.coerce.number().int().min(0).max(100000).optional(),
});

/**
 * Э12.4: presence-ключ (= LiveKit-identity) для WS-канала урока. Персонал —
 * `sub` из access-токена; гость — `guestId` из гостевого JWT в куке, при
 * условии что урок в токене совпадает с запрошенным. Гостевая сессия
 * проверяется полностью, включая актуальность ссылки: после перевыпуска
 * ссылки старая кука не должна снова подключить WS.
 */
async function resolveParticipantId(
  query: z.infer<typeof querySchema>,
  cookieToken: string | undefined,
): Promise<{ participantId: string } | { reason: string }> {
  if (query.token) {
    try {
      const payload = await verifyAccessToken(query.token);
      return { participantId: payload.sub };
    } catch {
      return { reason: "invalid_token" };
    }
  }
  if (cookieToken) {
    // Полная проверка (подпись, срок, отзыв, актуальность ссылки урока):
    // после перевыпуска ссылки старая кука не должна снова подключить WS.
    try {
      const actor = await resolveGuestSession(cookieToken);
      if (actor.lessonId !== query.lessonId) return { reason: "guest_wrong_lesson" };
      await roomsService.assertGuestNotLockedOut(actor.lessonId, actor.participantId);
      return { participantId: actor.participantId };
    } catch (err) {
      return { reason: err instanceof AppError ? err.code : "invalid_guest_session" };
    }
  }
  return { reason: "missing_credentials" };
}

export default async function roomsWsRoutes(app: FastifyInstance) {
  app.get("/ws", { websocket: true }, async (socket, request) => {
    const parsedQuery = querySchema.safeParse(request.query);
    if (!parsedQuery.success) {
      socket.close(4000, "invalid_query");
      return;
    }
    const { lessonId, recorderToken, cs, attempt = 0 } = parsedQuery.data;
    const connectedAt = Date.now();
    const clientSessionId = safeClientId(cs);
    let wsLog = request.log.child({
      connId: randomUUID(),
      channel: recorderToken ? "recorder" : "room",
      lessonId,
      ...(clientSessionId ? { clientSessionId } : {}),
    });
    const logClose = (code: number, reason: Buffer) => {
      logEvent(
        "websocket_disconnected",
        { closeCode: code, closeReason: reason.toString().slice(0, 100) || null, durationMs: Date.now() - connectedAt },
        "info",
        wsLog,
      );
    };

    // До первого await: ошибка сокета без слушателя — необработанное
    // событие 'error' и падение процесса вместе со всеми уроками.
    socket.on("error", (err: Error) => {
      wsLog.warn({ err }, "room ws error");
    });

    // Э10.6 — recorder шаблона записи: read-only слушатель `roomEvents`
    // (стейдж/задания), НЕ участник урока. Сознательно в обход
    // `attachSocket`/presence ниже — recorder не должен попасть в список
    // участников, посещаемость или лимиты «кто на связи» (§1.2 ТЗ: сбой
    // записи не должен влиять на сам урок, и наоборот — учёт присутствия не
    // должен путать recorder с живым человеком).
    if (recorderToken) {
      const payload = await verifyRecorderToken(recorderToken);
      if (!payload || payload.lessonId !== lessonId) {
        logEvent("websocket_rejected", { reason: "invalid_recorder_token", closeCode: 4001 }, "warn", wsLog);
        socket.close(4001, "invalid_token");
        return;
      }
      logEvent("websocket_connected", { attempt }, "info", wsLog);

      const send = (message: ServerRoomMessage) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
      };

      // Подписка и уборка — до await (см. комментарий у участника ниже).
      const onEvent = (message: ServerRoomMessage) => send(message);
      roomEvents.on(lessonId, onEvent);
      // `ping` браузеру не виден: без `heartbeat` страница записи считала сокет
      // мёртвым и переподключалась каждые 55 с (уроки 21–23.12.2026).
      const pingTimer = setInterval(() => {
        if (socket.readyState !== socket.OPEN) return;
        socket.ping();
        send({ type: "heartbeat" });
      }, PING_INTERVAL_MS);
      const cleanup = () => {
        clearInterval(pingTimer);
        roomEvents.off(lessonId, onEvent);
      };
      socket.on("close", (code: number, reason: Buffer) => {
        cleanup();
        logClose(code, reason);
      });
      if (socket.readyState === socket.CLOSED) {
        cleanup();
        return;
      }

      try {
        // Стейдж и текущее задание сразу при подключении — если запись
        // стартовала при уже открытой доске или идущем задании, recorder не
        // должен ждать следующего события (раньше задание в такую запись не
        // попадало — UX-аудит 2026-10-13).
        const state = await roomsService.getLessonStateSnapshot(lessonId);
        send({ type: "stage_changed", stage: state.stage });
        if (state.currentActivityId) send({ type: "activity_current", activityId: state.currentActivityId });
        // Presence сразу при подключении — recorder должен видеть уже
        // сидящих в уроке участников (лента камер в EgressPage.tsx), а не
        // ждать их participant_joined (тот шлётся только НОВЫМ входам). Тот
        // же снимок, что получает живой участник сразу после attachSocket
        // ниже.
        send({ type: "presence", participants: await roomsService.listParticipantsSnapshot(lessonId) });
      } catch (err) {
        wsLog.error({ err }, "recorder initial snapshot failed");
        socket.close(1011, "snapshot_failed");
      }
      return;
    }

    const resolved = await resolveParticipantId(
      parsedQuery.data,
      request.cookies?.[GUEST_COOKIE_NAME],
    );
    if ("reason" in resolved) {
      logEvent("websocket_rejected", { reason: resolved.reason, closeCode: 4001, attempt }, "warn", wsLog);
      socket.close(4001, "invalid_token");
      return;
    }
    const userId = resolved.participantId;
    wsLog = wsLog.child({ participantId: userId });

    const self = await roomsService.attachSocket(lessonId, userId);
    if (!self) {
      // Нет в presence: join не делался или участника уже вывели по таймауту.
      logEvent("websocket_rejected", { reason: "not_joined", closeCode: 4003, attempt }, "warn", wsLog);
      socket.close(4003, "not_joined");
      return;
    }
    logEvent("websocket_connected", { attempt }, "info", wsLog);
    if (attempt > 0) logEvent("websocket_reconnect", { attempt }, "info", wsLog);

    const send = (message: ServerRoomMessage) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };

    const onEvent = (message: ServerRoomMessage) => {
      send(message);
      if (message.type === "participant_removed" && message.userId === userId) {
        socket.close(4005, "removed_from_lesson");
      }
    };

    // Подписки и уборка — сразу после attachSocket, до любого await: клиент
    // на плохой сети мог закрыть сокет, пока грузился снимок, — тогда close
    // уже прошёл, слушатель roomEvents и таймер пинга оставались навсегда,
    // а участник числился «на связи» до зачистки.
    roomEvents.on(lessonId, onEvent);
    // Окно связи (2026-10-24): адресная пересылка запросов и ответов между
    // участниками этого урока. Ничего не хранится и не пишется в журнал.
    const relayKey = `${lessonId}:${userId}`;
    statsRelay.on(relayKey, send);
    let budget = CLIENT_MESSAGES_BURST;
    let budgetAt = Date.now();
    socket.on("message", (data: Buffer) => {
      if (data.length > CLIENT_MESSAGE_MAX_BYTES) return;
      const now = Date.now();
      budget = Math.min(CLIENT_MESSAGES_BURST, budget + ((now - budgetAt) / 1000) * CLIENT_MESSAGES_PER_SECOND);
      budgetAt = now;
      if (budget < 1) return;
      budget -= 1;
      let raw: unknown;
      try {
        raw = JSON.parse(data.toString("utf8"));
      } catch {
        return;
      }
      const parsed = clientRoomMessageSchema.safeParse(raw);
      if (!parsed.success) return;
      const message = parsed.data;
      const { to } = message;
      // Неполадка с устройством и «Помочь» (2026-12-24): так же, только адресату.
      // Отправителя ставит сервер; от кого принимать «Помочь», решает адресат —
      // роли участников он получает от сервера (`presence`).
      if (message.type === "device_state" || message.type === "device_help") {
        if (to === userId) return;
        statsRelay.emit(
          `${lessonId}:${to}`,
          message.type === "device_state"
            ? { type: "device_state", from: userId, issue: message.issue }
            : { type: "device_help", from: userId },
        );
        return;
      }
      const { toSlot, fromSlot } = message;
      // Себе — только со второго устройства того же аккаунта на первое и
      // наоборот; сообщение получат все его вкладки, нужная узнает себя по номеру.
      if (to === userId && (toSlot ?? 1) === (fromSlot ?? 1)) return;
      const target = `${lessonId}:${to}`;
      if (message.type === "stats_request") statsRelay.emit(target, { type: "stats_request", from: userId, toSlot, fromSlot });
      else statsRelay.emit(target, { type: "stats_report", from: userId, stats: message.stats, toSlot, fromSlot });
    });
    // G-04: не больше MAX_SOCKETS_PER_PARTICIPANT каналов на участника —
    // лишние старые закрываются (см. socket-registry.ts).
    for (const evicted of registerSocket(lessonId, userId, socket)) {
      evicted.close(SUPERSEDED_CLOSE_CODE, "superseded");
    }
    const pingTimer = setInterval(() => {
      if (socket.readyState !== socket.OPEN) return;
      socket.ping();
      send({ type: "heartbeat" });
    }, PING_INTERVAL_MS);
    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      clearInterval(pingTimer);
      roomEvents.off(lessonId, onEvent);
      statsRelay.off(relayKey, send);
      // Живо другое подключение того же участника — он на связи.
      if (!unregisterSocket(lessonId, userId, socket)) return;
      roomsService
        .markDisconnected(lessonId, userId)
        .catch((err: unknown) => wsLog.warn({ err }, "room mark disconnected failed"));
    };

    socket.on("close", (code: number, reason: Buffer) => {
      logClose(code, reason);
      cleanup();
    });
    // Закрылся, пока шёл attachSocket, — событие close уже было без нас.
    if (socket.readyState === socket.CLOSED) {
      cleanup();
      return;
    }

    socket.on("pong", () => {
      roomsService
        .touchHeartbeat(lessonId, userId)
        .then((present) => {
          if (!present) {
            logEvent("websocket_rejected", { reason: "presence_lost", closeCode: 4003 }, "warn", wsLog);
            socket.close(4003, "not_joined");
          }
        })
        .catch((err: unknown) => wsLog.warn({ err }, "room heartbeat failed"));
    });

    try {
      const participants = await roomsService.listParticipantsSnapshot(lessonId);
      // Невидимка (2026-10-17) в общем списке отсутствует — себя он видит.
      send({ type: "presence", participants: self.hidden ? [...participants, self] : participants });
      const state = await roomsService.getLessonStateSnapshot(lessonId);
      send({
        type: "stage_changed",
        stage: state.stage,
        snapshot: { activityId: state.currentActivityId, overShare: state.activityOverShare },
      });
      send({ type: "lesson_mode", mode: state.mode });
      send({ type: "entry_locked", locked: state.entryLocked });
      send({ type: "chat_locked", locked: state.chatLocked });
      send({ type: "chat_files_locked", locked: state.chatFilesLocked });
      if (state.currentActivityId) send({ type: "activity_current", activityId: state.currentActivityId });

      // Э10.3, 152-ФЗ: зашли в уже идущий урок, где запись уже стартовала —
      // сразу показать баннер согласия, не дожидаясь следующего старта/стопа.
      if (await recordingsService.isLessonRecordingActive(lessonId)) {
        send({ type: "recording_status", active: true });
      }
    } catch (err) {
      // Без снимка участник видел бы пустой список — переподключится заново.
      wsLog.error({ err }, "room initial snapshot failed");
      cleanup();
      socket.close(1011, "snapshot_failed");
      return;
    }

  });
}
