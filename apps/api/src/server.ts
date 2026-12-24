import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import staticPlugin from "@fastify/static";
import websocket from "@fastify/websocket";
import { env } from "./plugins/env.js";
import { syncAssetsArchive } from "./plugins/web-assets-archive.js";
import errorsPlugin from "./plugins/errors.js";
import sameOriginPlugin from "./plugins/same-origin.js";
import authenticatePlugin from "./plugins/authenticate.js";
import rbacPlugin from "./plugins/rbac.js";
import lessonAccessPlugin from "./plugins/lesson-access.js";
import recorderAccessPlugin from "./plugins/recorder-access.js";
import metricsPlugin from "./plugins/metrics.js";
import { isStaticAppRequest, rateLimitKey, rateLimitMax } from "./plugins/rate-limit-key.js";
import { genRequestId, logEvent, logger, loggerOptions, setRootLogger } from "./plugins/logger.js";
import requestContextPlugin from "./plugins/request-context.js";
import { UPLOAD_LIMITS } from "./plugins/uploads.js";
import { checkHealth } from "./plugins/health.js";
import { resolveTrustProxy } from "./plugins/trust-proxy.js";
import { initErrorReporting } from "./plugins/sentry.js";
import authRoutes from "./modules/auth/routes.js";
import usersRoutes from "./modules/users/routes.js";
import lessonsRoutes from "./modules/lessons/routes.js";
import guestsRoutes from "./modules/guests/routes.js";
import roomsRoutes from "./modules/rooms/routes.js";
import roomsWsRoutes from "./modules/rooms/ws.js";
import livekitWebhookRoutes from "./modules/rooms/livekit-webhook.js";
import canvasWsRoutes from "./modules/canvas/ws.js";
import canvasRoutes from "./modules/canvas/routes.js";
import decksRoutes from "./modules/decks/routes.js";
import activitiesRoutes from "./modules/activities/routes.js";
import gamesRoutes from "./modules/games/routes.js";
import { startGameSweep, stopGameSweep } from "./modules/games/service.js";
import materialsRoutes, { materialAssetUrlRoutes } from "./modules/materials/routes.js";
import recordingsRoutes from "./modules/recordings/routes.js";
import schoolSettingsRoutes from "./modules/school-settings/routes.js";
import registrationRoutes from "./modules/registration/routes.js";
import invitesRoutes from "./modules/invites/routes.js";
import telemetryRoutes from "./modules/telemetry/routes.js";
import billingRoutes from "./modules/billing/routes.js";
import platformRoutes from "./modules/platform/routes.js";
import feedbackRoutes from "./modules/feedback/routes.js";
import { admitClientEvent } from "./modules/telemetry/service.js";
import {
  startRawRecordingBackground,
  startRecordingReconcileSweep,
  startRecordingAutoStopSweep,
  startRecordingRetentionSweep,
  stopRawRecordingBackground,
  stopRecordingRetentionSweep,
} from "./modules/recordings/service.js";
import rawRecordingsRoutes from "./modules/recordings/raw-routes.js";
import {
  buildConvertJobHandlers,
  startDeckReconcileSweep,
  stopDeckReconcileSweep,
} from "./modules/decks/service.js";
import { startConvertEvents, stopConvertEvents } from "./modules/jobs/service.js";
import { flushCanvasDocuments, startCanvasUnloadSweep, stopCanvasUnloadSweep } from "./modules/canvas/service.js";
import {
  startChatRetentionSweep,
  startPresenceSweep,
  stopChatRetentionSweep,
  stopPresenceSweep,
} from "./modules/rooms/service.js";
import { startRefreshTokenCleanup, stopRefreshTokenCleanup } from "./modules/auth/service.js";
import { startUnverifiedCleanup, stopUnverifiedCleanup } from "./modules/registration/service.js";
import { startMaterialArchiveCleanup, stopMaterialArchiveCleanup } from "./modules/materials/service.js";
import { filesRoutes } from "./modules/storage/routes.js";
import { pool } from "./db/client.js";
import { rateLimitRedis, redis } from "./db/redis.js";

const WS_MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;

export function buildServer() {
  initErrorReporting();

  const app = Fastify({
    logger: loggerOptions(),
    genReqId: genRequestId,
    requestIdLogLabel: "requestId",
    // Строку на запрос пишет plugins/request-context.ts (с длительностью и контекстом).
    disableRequestLogging: true,
    // G-11: X-Forwarded-* — только от Caddy (соседа по docker-сети), не от любого.
    trustProxy: resolveTrustProxy(env.TRUSTED_PROXIES),
  });
  setRootLogger(app.log);
  app.register(requestContextPlugin);

  app.register(cookie, { secret: env.COOKIE_SECRET });
  // Маршруты передают свой лимит (plugins/uploads.ts); здесь — самый строгий
  // на случай, если новый маршрут его забудет.
  app.register(multipart, {
    limits: { fileSize: UPLOAD_LIMITS.canvasImage, files: 1, fields: 10, parts: 20 },
  });
  // Счётчики в Redis: LRU в памяти процесса держит 5000 ключей, и при большем
  // числе активных людей вытесняет их — лимит перестаёт работать. Redis
  // недоступен → пропускаем запрос, а не роняем урок.
  app.register(rateLimit, {
    max: rateLimitMax,
    keyGenerator: rateLimitKey,
    allowList: isStaticAppRequest,
    timeWindow: "1 minute",
    redis: rateLimitRedis,
    nameSpace: "rl:",
    skipOnError: true,
  });
  // Без опций ws принимает сообщения до 100 МБ, и разбираются они до проверки
  // прав. Документ доски целиком — десятки КБ (картинки лежат ссылками), 5 МБ —
  // запас на первую синхронизацию большой доски.
  app.register(websocket, { options: { maxPayload: WS_MAX_PAYLOAD_BYTES } });

  app.register(errorsPlugin);
  app.register(sameOriginPlugin);
  app.register(authenticatePlugin);
  app.register(rbacPlugin);
  app.register(lessonAccessPlugin);
  app.register(recorderAccessPlugin);
  app.register(metricsPlugin);

  // Замер связи из урока (shared/link-quality.ts, раз в 2 с с каждого
  // участника): пустой ответ без базы и Redis, вне лимита запросов — иначе
  // учителя за общим школьным IP упирались бы в лимит анонимных запросов.
  // Без записи в лог: 50 участников дали бы тысячи строк в минуту.
  // `?link=poor|ok&who=<участник>` — клиент сообщает о смене режима связи
  // (редко, только при переключении): в логе видно каждое переключение,
  // независимо от доски (она сообщает свой режим, только пока открыта).
  // `?link=repath` — клиент перевыбирает сетевой путь медиа (PoorLinkMedia.tsx).
  // `&reason=<слово>` — какой признак включил экономный режим (2026-10-17).
  app.get<{ Querystring: { link?: string; who?: string; reason?: string } }>(
    "/ping",
    { config: { rateLimit: false }, logLevel: "silent" },
    async (request, reply) => {
      const { link, who, reason } = request.query;
      // Маршрут вне лимита запросов — запись в лог идёт из общего бюджета телеметрии (G-08).
      const validWho = !!who && /^[0-9a-f-]{36}$/.test(who);
      if ((link === "poor" || link === "ok") && validWho && admitClientEvent()) {
        const validReason = reason && /^[a-z_]{1,24}$/.test(reason) ? reason : undefined;
        logEvent("client_event", {
          clientEvent: "link_quality_changed",
          poorLink: link === "poor",
          participantId: who,
          ...(validReason ? { reason: validReason } : {}),
        });
      } else if (link === "repath" && validWho && admitClientEvent()) {
        logEvent("client_event", { clientEvent: "media_path_refresh", participantId: who });
      }
      return reply.header("Cache-Control", "no-store").status(204).send();
    },
  );

  app.get("/health", async (_request, reply) => {
    const health = await checkHealth({ db: () => pool.query("select 1"), redis: () => redis.ping() });
    return reply
      .status(health.ok ? 200 : 503)
      .send({ status: health.ok ? "ok" : "degraded", db: health.db, redis: health.redis });
  });

  app.register(filesRoutes);
  app.register(roomsWsRoutes);
  app.register(livekitWebhookRoutes);
  app.register(canvasWsRoutes);

  app.register(
    async (api) => {
      api.register(authRoutes);
      api.register(usersRoutes);
      api.register(lessonsRoutes);
      api.register(guestsRoutes);
      api.register(roomsRoutes);
      api.register(canvasRoutes);
      api.register(decksRoutes);
      api.register(activitiesRoutes);
      api.register(gamesRoutes);
      api.register(materialsRoutes);
      api.register(materialAssetUrlRoutes);
      api.register(recordingsRoutes);
      api.register(rawRecordingsRoutes);
      api.register(schoolSettingsRoutes);
      api.register(registrationRoutes);
      api.register(invitesRoutes);
      api.register(telemetryRoutes);
      api.register(billingRoutes);
      api.register(platformRoutes);
      api.register(feedbackRoutes);
    },
    { prefix: "/api/v1" },
  );

  const webDistDir = path.resolve(process.cwd(), env.WEB_DIST_DIR);
  if (existsSync(webDistDir)) {
    app.register(staticPlugin, {
      root: webDistDir,
      wildcard: false,
      // Vite кладёт в assets/ файлы с хешем содержимого в имени — их можно
      // кешировать навсегда, без перепроверки (раньше каждая загрузка
      // страницы давала ~30 запросов с ответом 304). index.html и прочее —
      // всегда перепроверять, иначе новый деплой не доедет до браузера.
      cacheControl: false,
      // Рядом с файлами сборки лежат brotli-копии (`*.br`, см. vite.config.ts) —
      // отдаём их браузерам с `Accept-Encoding: br`: на ~20% легче gzip.
      preCompressed: true,
      setHeaders(res, filePath) {
        const immutable = filePath.startsWith(path.join(webDistDir, "assets") + path.sep);
        // Шрифты Excalidraw (`public/fonts`) меняются только с версией
        // Excalidraw, но часть имён без хеша (Virgil-Regular.woff2) — поэтому
        // не immutable, а сутки: без перепроверки (304) каждого файла в каждом заходе.
        const font = filePath.startsWith(path.join(webDistDir, "fonts") + path.sep);
        res.setHeader(
          "Cache-Control",
          immutable ? "public, max-age=31536000, immutable" : font ? "public, max-age=86400" : "no-cache",
        );
        // Один адрес — разные тела (brotli / без сжатия): кэши должны это различать.
        res.setHeader("Vary", "Accept-Encoding");
      },
    });
    // Файлы прошлых сборок: страница, открытая до выкладки, подгружает куски
    // по своим старым именам (web-assets-archive.ts). Текущие файлы отдаёт
    // статика выше (точные маршруты), сюда попадает только то, чего в
    // текущей сборке нет.
    if (env.WEB_ASSETS_ARCHIVE_DIR) {
      const archiveDir = path.resolve(env.WEB_ASSETS_ARCHIVE_DIR);
      try {
        const { copied, removed } = syncAssetsArchive(path.join(webDistDir, "assets"), archiveDir);
        app.log.info({ archiveDir, copied, removed }, "web assets archive synced");
        app.register(staticPlugin, {
          root: archiveDir,
          prefix: "/assets/",
          decorateReply: false,
          index: false,
          preCompressed: true,
          cacheControl: false,
          setHeaders(res) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            res.setHeader("Vary", "Accept-Encoding");
          },
        });
      } catch (err) {
        app.log.warn({ err, archiveDir }, "web assets archive unavailable");
      }
    }
    app.setNotFoundHandler(async (request, reply) => {
      // Нет файла сборки — честный 404. Раньше отдавалась страница приложения
      // (200, text/html): браузер не мог выполнить её как код, и загрузка
      // куска молча падала.
      if (request.url.startsWith("/assets/")) {
        return reply.status(404).send({ error: "not_found", message: "Asset not found" });
      }
      if (request.url.startsWith("/api/") || request.url.startsWith("/files/")) {
        return reply.status(404).send({ error: "not_found", message: "Route not found" });
      }
      return reply.sendFile("index.html");
    });
  } else {
    app.log.warn({ webDistDir }, "SPA build not found, skipping static file serving");
  }

  return app;
}

async function main() {
  const app = buildServer();
  startPresenceSweep();
  startGameSweep();
  startChatRetentionSweep();
  startCanvasUnloadSweep();
  startConvertEvents(buildConvertJobHandlers());
  startDeckReconcileSweep();
  startRecordingRetentionSweep();
  startRecordingReconcileSweep();
  startRecordingAutoStopSweep();
  // Экспериментальная запись (docs/experimental-recording.md): журнал и
  // сверка — только если метод включён (RAW_RECORDER_SECRET), иначе no-op.
  startRawRecordingBackground();
  startRefreshTokenCleanup();
  startUnverifiedCleanup();
  startMaterialArchiveCleanup();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down");
    stopPresenceSweep();
    stopGameSweep();
    stopChatRetentionSweep();
    stopCanvasUnloadSweep();
    stopDeckReconcileSweep();
    stopRecordingRetentionSweep();
    await stopRawRecordingBackground().catch(() => undefined);
    stopRefreshTokenCleanup();
    stopUnverifiedCleanup();
    stopMaterialArchiveCleanup();
    await stopConvertEvents();
    // Сокеты доски закрываются в app.close() — после этого Hocuspocus
    // сохраняет опустевшие документы; дожидаемся записи до закрытия пула БД.
    await app.close();
    await flushCanvasDocuments();
    await pool.end();
    redis.disconnect();
    rateLimitRedis.disconnect();
    process.exit(0);
  };
  // Без этого необработанный reject ронял процесс (Node 22) со стеком в stderr
  // мимо JSON-лога — вместе со всеми идущими уроками и без следа причины.
  process.on("unhandledRejection", (reason) => {
    logEvent("process_unhandled_rejection", { err: reason }, "error");
  });
  process.on("uncaughtException", (err) => {
    logEvent("process_uncaught_exception", { err }, "fatal");
    process.exit(1);
  });
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    logger().fatal({ err }, "server failed to start");
    console.error(err);
    process.exit(1);
  });
}
