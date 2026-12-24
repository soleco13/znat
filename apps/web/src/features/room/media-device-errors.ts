import { useEffect, useRef } from "react";
import { useRoomContext } from "@livekit/components-react";
import { RoomEvent, type LocalParticipant } from "livekit-client";

import { errorFields, track } from "@/shared/telemetry";
import { cameraAttemptsExhausted } from "./camera-open.js";
import { classifyFailure } from "./device-help/access.js";
import { raiseTrouble } from "./device-help/store.js";
import { cameraStartFailed, isSilentCameraRetry } from "./local-device-recovery.js";

type DeviceKind = "microphone" | "camera";

/**
 * Не включились микрофон или камера. Раньше отказ уходил в никуда: кнопка
 * просто не переключалась, и ученик не понимал, почему его не слышно.
 * Подсказка — о том, что сделать, а не о технике (правило урока).
 */
export function reportMediaDeviceError(kind: DeviceKind, err: unknown): void {
  track("media_device_failed", { kind, ...errorFields(err) });
  showMediaDeviceError(kind, err);
}

function showMediaDeviceError(kind: DeviceKind, err: unknown): void {
  // Отказ тихого повтора (local-device-recovery) — без плашки: человек её уже видел.
  if (kind === "camera" && isSilentCameraRetry()) return;
  if (kind === "camera" && !(err instanceof Error && err.name === "NotAllowedError")) cameraStartFailed();
  // Подсказка у самой кнопки: что случилось и одно действие (`device-help`).
  raiseTrouble(kind === "camera" ? "cam" : "mic", { code: classifyFailure(err) });
}

/**
 * Микрофон или камера не включились при подключении к уроку (их включает сам
 * `<LiveKitRoom>` по выбору с экрана проверки): устройство заняла другая
 * программа, его отключили, браузер отозвал доступ. Раньше это уходило
 * только в телеметрию — человек входил с выключенным микрофоном и не знал
 * почему. Подсказка та же, что у кнопок; в лог эти
 * ошибки пишет `MediaTelemetry`.
 */
export function MediaDeviceErrorNotice({
  retryCamera,
}: {
  /** Камера на входе занята/не ответила — один тихий повтор через паузу, плашка только если и он не помог. */
  retryCamera?: (participant: LocalParticipant) => Promise<unknown>;
} = {}): null {
  const room = useRoomContext();
  const retryRef = useRef(retryCamera);
  retryRef.current = retryCamera;
  useEffect(() => {
    let retried = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onError = (err: Error, kind?: MediaDeviceKind) => {
      if (kind === "audioinput") showMediaDeviceError("microphone", err);
      else if (kind === "videoinput") {
        const retry = retryRef.current;
        if (retry && !retried && !cameraAttemptsExhausted(err) && (err.name === "NotReadableError" || err.name === "AbortError")) {
          retried = true;
          timer = setTimeout(() => {
            retry(room.localParticipant).catch((again: unknown) => reportMediaDeviceError("camera", again));
          }, 1_500);
          return;
        }
        showMediaDeviceError("camera", err);
      }
    };
    room.on(RoomEvent.MediaDevicesError, onError);
    return () => {
      if (timer) clearTimeout(timer);
      room.off(RoomEvent.MediaDevicesError, onError);
    };
  }, [room]);
  return null;
}
