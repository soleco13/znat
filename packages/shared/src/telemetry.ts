import { z } from "zod";

/**
 * Клиентские события урока, которые сервер иначе не видит: подключение к
 * LiveKit, переподключения WebSocket, синхронизация доски, загрузка PDF.
 * Браузер шлёт их пачками в `POST /telemetry`, сервер пишет в общий лог
 * рядом со своими событиями — по сессии вкладки (`X-Client-Session`) и
 * participantId вся цепочка урока одного человека собирается одним фильтром.
 */
export const CLIENT_EVENT_NAMES = [
  "livekit_connection_started",
  "livekit_connected",
  "livekit_connection_failed",
  "livekit_reconnecting",
  "livekit_reconnected",
  "livekit_disconnected",
  /** Подключение к LiveKit висит дольше 15 с (ICE/DTLS не сошлись) — до ошибки или успеха. */
  "livekit_connect_slow",
  /** Выбранная пара ICE: host/srflx/relay, udp/tcp/tls — при подключении и при смене. */
  "media_path",
  /** Safari: медиа не на маршруте по умолчанию (Wi-Fi включился) — перезапуск пути и итог. */
  "media_route_switch",
  /** Раз в минуту: отправка своей камеры (fps/высота/ограничение) и заморозки приёма. */
  "media_quality",
  /**
   * Раз в минуту, рядом с `media_quality` (по образцу «Метрик здоровья» Толка):
   * потери вверх/вниз, длительность замираний, PLI, ключевые кадры, причины
   * ограничения кодировщика, уменьшение камеры, Compute Pressure.
   */
  "media_health",
  "media_recv",
  /**
   * Раз в минуту: свой микрофон — средний уровень (дБ от полной шкалы),
   * сколько ушло в сеть, заглушён ли, жива ли дорожка. Урок 2026-12-11:
   * собеседник «пропадал», сеть чистая, а что было с микрофоном — не видно.
   */
  "media_mic",
  /** Своя камера открылась/перезапустилась: размер, пропорции, режим масштабирования, название (MediaTelemetry.tsx). */
  "media_camera",
  /** Камера/микрофон отвалились (устройство пропало), LiveKit не смог перезапустить (local-device-recovery.ts). */
  "media_track_lost",
  /** Отвалившееся устройство вернули в урок автоматически (local-device-recovery.ts). */
  "media_track_recovered",
  /** Камера не открылась как просили: сработал другой способ / не сработал ни один (camera-open.ts). */
  "media_camera_rescued",
  "media_camera_rescue_failed",
  /** Урок забрал уже открытую камеру с экрана проверки, не открывая заново (camera-open.ts). */
  "media_camera_reused",
  /** Восстановление медиа LiveKit длилось дольше 30 с. */
  "livekit_restore_slow",
  /** Сеть вернулась, а попытка LiveKit висит — её сокет закрыт, чтобы началась новая (use-stuck-signal.ts). */
  "livekit_signal_stuck",
  /** Своё устройство не успевает: смена ступени камеры/демонстрации ради звука (cpu-governor.ts). */
  "media_cpu_adapt",
  /** Профиль устройства при входе: аппаратный кодек, слабый процессор (device-profile.ts). */
  "device_profile",
  /** Шумоподавление микрофона: какой режим включён и почему (noise-suppression.ts). */
  "noise_suppression",
  /** Раз в минуту при «сильном» шумоподавлении: сколько звука RNNoise не успел обработать (noise-suppression.ts). */
  "noise_suppression_stats",
  /** Звук собеседника «застрял» с задержкой после скачка сети — приём перезапущен (AudioLagGuard.tsx). */
  "audio_lag_reset",
  "websocket_disconnected",
  "websocket_reconnect",
  "whiteboard_sync_started",
  "whiteboard_synced",
  "whiteboard_sync_failed",
  "whiteboard_disconnected",
  "pdf_load_started",
  "pdf_loaded",
  "pdf_load_failed",
  "pdf_render_failed",
  "media_device_failed",
  "client_error",
  // Вход в урок со старой сборкой приложения (`app-freshness.ts`): `reload` — страница перезагружена.
  "app_stale",
  "device_hint",
] as const;
export type ClientEventName = (typeof CLIENT_EVENT_NAMES)[number];

/** Только плоские примитивы — ни объектов, ни длинных строк в лог из браузера. */
export const clientEventFieldValueSchema = z.union([z.string().max(300), z.number(), z.boolean(), z.null()]);
export type ClientEventFieldValue = z.infer<typeof clientEventFieldValueSchema>;

/** Потолок полей одного события. Больше — сервер отклоняет весь пакет (до 50 событий). */
export const CLIENT_EVENT_MAX_FIELDS = 20;

export const clientEventSchema = z.object({
  event: z.enum(CLIENT_EVENT_NAMES),
  /** Время события в браузере (ISO) — сервер пишет ещё и своё время приёма. */
  ts: z.string().datetime(),
  fields: z
    .record(z.string().max(40), clientEventFieldValueSchema)
    .refine((o) => Object.keys(o).length <= CLIENT_EVENT_MAX_FIELDS, "too many fields")
    .optional(),
});
export type ClientEvent = z.infer<typeof clientEventSchema>;

export const clientEventBatchSchema = z.object({
  /** Сессия вкладки — дублирует X-Client-Session для navigator.sendBeacon, который не умеет заголовки. */
  clientSessionId: z.string().max(64).optional(),
  events: z.array(clientEventSchema).min(1).max(50),
});
export type ClientEventBatch = z.infer<typeof clientEventBatchSchema>;
