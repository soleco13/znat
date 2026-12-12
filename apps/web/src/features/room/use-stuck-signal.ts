import { useEffect } from "react";
import { ConnectionState, RoomEvent, type Room } from "livekit-client";

import { linkQuality } from "@/shared/link-quality";
import { track } from "@/shared/telemetry";

/**
 * Зависшая попытка LiveKit вернуться после обрыва (Бурая, 2026-12-12).
 *
 * Попытка, начатая без сети, ждёт до `websocketTimeout` (30 с): её SYN
 * потерян, а браузер повторяет его всё реже. Сеть уже вернулась, доска и
 * канал урока работают, а звук и видео молчат ещё 1–2 минуты: попытка
 * досиживает свой срок, иногда не одна. Событие `online` не помогает —
 * браузер всё это время считал себя в сети. Сам срок сокращать нельзя: на
 * плохой мобильной сети рукопожатие честно идёт 10–20 с.
 *
 * Поэтому: если сервер Матиса отвечает, а сигнальный сокет LiveKit при этом
 * так и не открылся, закрываем только этот сокет. Для LiveKit это обычная
 * неудача попытки — он начинает новую, комната и дорожки те же. Нарастающую
 * паузу между попытками (до 7 с) на это время укорачиваем.
 */
const TICK_MS = 1000;
const PROBE_INTERVAL_MS = 2000;
const PROBE_TIMEOUT_MS = 2500;
/** Сервер молчит дольше — сети снова нет, отсчёт сначала. */
const ALIVE_GAP_MS = 5000;
/**
 * Сколько ждать попытку при живой сети. Новой нужно TCP + TLS + вход —
 * 5–6 RTT, ответ на `/ping` занимает один; берём с двойным запасом, чтобы
 * на медленной сети не рвать попытку, которая вот-вот удастся.
 */
const GRACE_MIN_MS = 4000;
const GRACE_RTTS = 12;
const GRACE_MAX_MS = 30_000;

/** `SignalConnectionState` наружу не экспортируется (livekit-client 2.23.0, `api/SignalClient.ts`). */
const SIGNAL_CONNECTING = 0;
const SIGNAL_RECONNECTING = 2;

/**
 * Столько после возврата сети пробуем часто. Дальше — обычные паузы: если
 * лежит сам LiveKit, весь класс не должен долбить его раз в секунду.
 */
const FAST_RETRY_MS = 15_000;
const FAST_RETRY_DELAY_MS = 1000;

let fastRetryUntil = 0;

/** Потолок паузы перед следующей попыткой LiveKit (`MEDIA_RECONNECT_POLICY`). */
export function reconnectDelayCap(maxMs: number, now = Date.now()): number {
  return now < fastRetryUntil ? FAST_RETRY_DELAY_MS : maxMs;
}

/** Сколько терпеть попытку: растёт с RTT и удваивается после каждого сброса в этом обрыве. */
export function stuckGraceMs(rttMs: number, kicks: number): number {
  return Math.min(Math.max(GRACE_MIN_MS, GRACE_RTTS * rttMs) * 2 ** kicks, GRACE_MAX_MS);
}

export function useStuckSignal(room: Room, lessonId: string): void {
  useEffect(() => {
    let probing = false;
    let lastProbeAt = 0;
    let rttMs = 0;
    let aliveSince = 0;
    let stuckSince = 0;
    let kicks = 0;

    // Своя проверка: общая (`useLinkProbe`) в фоновой вкладке молчит, а урок
    // во время обрыва часто именно там.
    const probe = async () => {
      probing = true;
      lastProbeAt = Date.now();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
      try {
        await fetch("/ping", { cache: "no-store", signal: controller.signal });
        rttMs = Date.now() - lastProbeAt;
        linkQuality.reportAlive();
      } catch {
        // Сети нет — ждём дальше.
      } finally {
        clearTimeout(timeout);
        probing = false;
      }
    };

    const tick = () => {
      const reconnecting =
        room.state === ConnectionState.Reconnecting || room.state === ConnectionState.SignalReconnecting;
      if (!reconnecting) {
        aliveSince = 0;
        stuckSince = 0;
        return;
      }
      const now = Date.now();
      // Между попытками ждать нечего; сокет открыт — дальше ICE, он
      // подхватит вернувшуюся сеть сам.
      const signal = room.engine?.client.currentState;
      if (signal !== SIGNAL_CONNECTING && signal !== SIGNAL_RECONNECTING) stuckSince = 0;
      else if (!stuckSince) stuckSince = now;

      if (!probing && now - lastProbeAt >= PROBE_INTERVAL_MS) void probe();
      if (now - linkQuality.aliveAt > ALIVE_GAP_MS) {
        aliveSince = 0;
        return;
      }
      if (!aliveSince) {
        aliveSince = now;
        fastRetryUntil = now + FAST_RETRY_MS;
      }
      if (!stuckSince) return;
      const waitedSince = Math.max(stuckSince, aliveSince);
      const graceMs = stuckGraceMs(rttMs, kicks);
      if (now - waitedSince < graceMs) return;
      // В начале обрыва последний ответ ещё свежий, хотя сети уже нет, —
      // нужен ответ, пришедший, пока попытка висела.
      if (linkQuality.aliveAt < waitedSince + graceMs / 2) return;
      stuckSince = 0;
      kicks += 1;
      track("livekit_signal_stuck", { lessonId, waitedMs: now - waitedSince, rttMs, attempt: kicks });
      // `false` — состояние клиента не трогаем, закрываем только сокет.
      void room.engine.client.close(false, "stuck while network is up").catch(() => undefined);
    };

    const reset = () => {
      kicks = 0;
      fastRetryUntil = 0;
    };
    room.on(RoomEvent.Reconnected, reset);
    room.on(RoomEvent.Disconnected, reset);
    const interval = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(interval);
      room.off(RoomEvent.Reconnected, reset);
      room.off(RoomEvent.Disconnected, reset);
    };
  }, [room, lessonId]);
}
