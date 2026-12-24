import { useEffect, useRef } from "react";
import { useRoomContext } from "@livekit/components-react";
import {
  ParticipantEvent,
  RoomEvent,
  Track,
  TrackEvent,
  type LocalParticipant,
  type LocalTrack,
  type LocalTrackPublication,
} from "livekit-client";

import { track } from "@/shared/telemetry";
import { cameraAttemptsExhausted } from "./camera-open.js";
import { clearTrouble, raiseTrouble, useDeviceHelp } from "./device-help/store.js";

/**
 * Камера или микрофон отвалились посреди урока (урок 2026-12-11, Windows:
 * USB-камера со встроенным микрофоном то пропадала из системы, то
 * возвращалась). LiveKit на `ended` один раз перезапускает дорожку; если
 * устройства в этот момент нет — молча глушит её, и человек остаётся без
 * камеры/звука, пока сам не нажмёт кнопку. Здесь: помечаем такую дорожку
 * «потерянной» и, когда устройство появляется снова (`devicechange`) или
 * просто через паузу, возвращаем её сами — по правилу «адаптация без участия
 * пользователя». Своё нажатие человека на кнопку отменяет возврат.
 */

type Kind = "camera" | "microphone";

const lost = new Set<Kind>();

/** Столько после неудачного включения ждём, что камеру переподключат. */
const FAILED_START_MS = 120_000;
let failedCameraUntil = 0;

/**
 * Камеру включали, а она не ответила. Переподключили в ближайшие две минуты
 * (`devicechange`) — включаем сами; позже не трогаем: внезапно включившаяся
 * камера хуже выключенной.
 */
export function cameraStartFailed(): void {
  if (silentCameraRetry) return;
  failedCameraUntil = Date.now() + FAILED_START_MS;
  if (Date.now() < retrySeriesUntil) return; // серия уже идёт
  retrySeriesUntil = failedCameraUntil;
  for (const listener of startFailedListeners) listener();
}

/**
 * Камера «занята» (NotReadableError) — часто её держит секунды другая
 * программа или сам драйвер (урок 2026-12-21: ученик дважды нажимал кнопку,
 * оба раза отказ через 1,5 с, а после F5 камера открылась через 8 с). Не
 * ждём только `devicechange` — тихо пробуем ещё несколько раз в пределах
 * тех же двух минут.
 */
const START_FAILED_RETRY_MS = [3_000, 8_000, 15_000, 30_000, 60_000, 100_000];
const startFailedListeners = new Set<() => void>();
/** Идёт тихий повтор: его отказ — не повод для плашки и новой серии повторов. */
let silentCameraRetry = false;
let retrySeriesUntil = 0;

export function isSilentCameraRetry(): boolean {
  return silentCameraRetry;
}

/** Человек сам нажал кнопку камеры/микрофона — его решение важнее автоматики. */
export function clearLostDevice(kind: Kind): void {
  lost.delete(kind);
  clearTrouble(kind === "camera" ? "cam" : "mic");
  if (kind === "camera") {
    failedCameraUntil = 0;
    retrySeriesUntil = 0;
  }
}

/** Через сколько после `ended` смотреть, справился ли сам LiveKit. */
const SETTLE_MS = 3_000;
/** Повторные попытки, если устройство не объявилось через `devicechange`. */
const RETRY_MS = [4_000, 10_000, 30_000];

const BUSY = new Set(["NotReadableError", "AbortError"]);

/** Занято или не ответило вовремя — один повтор через паузу, потом ошибка как есть. */
export async function withBusyRetry<T>(fn: () => Promise<T>, delayMs = 1_500): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof Error) || !BUSY.has(err.name) || cameraAttemptsExhausted(err)) throw err;
    await new Promise((r) => setTimeout(r, delayMs));
    return fn();
  }
}

function kindOf(source: Track.Source): Kind | null {
  if (source === Track.Source.Camera) return "camera";
  if (source === Track.Source.Microphone) return "microphone";
  return null;
}

export function LocalDeviceRecovery({
  restoreCamera,
  restoreMicrophone,
}: {
  restoreCamera: (participant: LocalParticipant) => Promise<unknown>;
  restoreMicrophone: (participant: LocalParticipant) => Promise<unknown>;
}): null {
  const room = useRoomContext();
  // Колбэки RoomPage пересоздаются на каждый рендер — держим последние в ref,
  // иначе эффект перезапускался бы и забывал потерянные устройства.
  const restoreRef = useRef({ camera: restoreCamera, microphone: restoreMicrophone });
  restoreRef.current = { camera: restoreCamera, microphone: restoreMicrophone };
  useEffect(() => {
    const local = room.localParticipant;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const watched = new Map<LocalTrack, () => void>();
    let busy = false;
    let disposed = false;

    const later = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.delete(t);
        if (!disposed) fn();
      }, ms);
      timers.add(t);
    };

    const pubOf = (kind: Kind): LocalTrackPublication | undefined =>
      local.getTrackPublication(kind === "camera" ? Track.Source.Camera : Track.Source.Microphone);

    const isBroken = (kind: Kind): boolean => {
      const pub = pubOf(kind);
      const t = pub?.track;
      return !t || pub.isMuted || t.mediaStreamTrack?.readyState !== "live";
    };

    /** Сначала тем же устройством; не вышло — системным по умолчанию. */
    const restore = async (kind: Kind) => {
      const again = restoreRef.current[kind];
      try {
        await again(local);
      } catch {
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
        const want = kind === "camera" ? "videoinput" : "audioinput";
        const fallback = devices.find((d) => d.kind === want && d.deviceId === "default") ?? devices.find((d) => d.kind === want && d.deviceId);
        if (!fallback) throw new Error("no device");
        await room.switchActiveDevice(want, fallback.deviceId, false);
        await again(local);
      }
    };

    const attempt = async (reason: string) => {
      if (busy || lost.size === 0) return;
      busy = true;
      try {
        for (const kind of [...lost]) {
          if (!isBroken(kind)) {
            lost.delete(kind);
            continue;
          }
          try {
            await restore(kind);
            if (!lost.has(kind)) continue; // человек успел нажать сам
            if (!isBroken(kind)) {
              lost.delete(kind);
              track("media_track_recovered", { kind, reason });
            }
          } catch {
            // Устройства всё ещё нет — ждём devicechange или следующую попытку.
            // Работало и пропало — говорим об этом; отказ при включении уже показан.
            const slot = kind === "camera" ? "cam" : "mic";
            if (reason === "timer" && lost.has(kind) && !useDeviceHelp.getState().troubles[slot]) raiseTrouble(slot, { code: "lost" });
          }
        }
      } finally {
        busy = false;
      }
    };

    const onEnded = (kind: Kind) => () => {
      // Заглушённый самим человеком микрофон не включаем: решение его.
      // Обработчик LiveKit асинхронный и глушит позже — здесь видно прежнее.
      if (pubOf(kind)?.isMuted) return;
      later(SETTLE_MS, () => {
        if (!isBroken(kind)) return; // LiveKit перезапустил сам
        if (kind === "camera" && !pubOf(kind)) return;
        lost.add(kind);
        track("media_track_lost", { kind });
        for (const ms of RETRY_MS) later(ms, () => void attempt("timer"));
      });
    };

    const watch = (t: LocalTrack | undefined) => {
      if (!t || watched.has(t)) return;
      const kind = kindOf(t.source);
      if (!kind) return;
      const handler = onEnded(kind);
      t.on(TrackEvent.Ended, handler);
      watched.set(t, handler);
    };

    const onPublished = (pub: LocalTrackPublication) => {
      if (pub.source === Track.Source.Camera) failedCameraUntil = 0;
      watch(pub.track);
    };
    for (const pub of local.trackPublications.values()) watch(pub.track as LocalTrack | undefined);
    local.on(ParticipantEvent.LocalTrackPublished, onPublished);
    const onDevices = () => {
      // Событие приходит и на отключение, и на подключение: ждём до срока.
      if (failedCameraUntil > 0) {
        if (Date.now() < failedCameraUntil) lost.add("camera");
        else {
          lost.delete("camera");
          failedCameraUntil = 0;
        }
      }
      void attempt("devicechange");
    };
    room.on(RoomEvent.MediaDevicesChanged, onDevices);
    const onStartFailed = () => {
      for (const ms of START_FAILED_RETRY_MS) {
        later(ms, () => {
          if (failedCameraUntil === 0 || Date.now() >= failedCameraUntil) return; // включили сами или срок вышел
          lost.add("camera");
          silentCameraRetry = true;
          void attempt("start_retry").finally(() => {
            silentCameraRetry = false;
          });
        });
      }
    };
    startFailedListeners.add(onStartFailed);

    return () => {
      disposed = true;
      startFailedListeners.delete(onStartFailed);
      local.off(ParticipantEvent.LocalTrackPublished, onPublished);
      room.off(RoomEvent.MediaDevicesChanged, onDevices);
      for (const [t, handler] of watched) t.off(TrackEvent.Ended, handler);
      for (const t of timers) clearTimeout(t);
      lost.clear();
      failedCameraUntil = 0;
      retrySeriesUntil = 0;
    };
  }, [room]);
  return null;
}
