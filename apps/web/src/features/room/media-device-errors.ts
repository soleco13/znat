import { useEffect, useRef } from "react";
import { useRoomContext } from "@livekit/components-react";
import { RoomEvent, type LocalParticipant } from "livekit-client";
import { MicOff, VideoOff } from "lucide-react";

import { errorFields, track } from "@/shared/telemetry";
import { notify } from "@/shared/ui/notify";
import { cameraAttemptsExhausted } from "./camera-open.js";
import { cameraStartFailed, isSilentCameraRetry } from "./local-device-recovery.js";

type DeviceKind = "microphone" | "camera";

const NAME: Record<DeviceKind, { what: string; to: string; it: string; ending: string }> = {
  microphone: { what: "микрофон", to: "микрофону", it: "Микрофон", ending: "" },
  camera: { what: "камеру", to: "камере", it: "Камера", ending: "а" },
};

/** Что случилось и что человеку сделать, чтобы устройство заработало, — по имени ошибки `getUserMedia`. */
function deviceErrorMessage(kind: DeviceKind, err: unknown): { title: string; text: string } {
  const { what, to, it, ending } = NAME[kind];
  const name = err instanceof Error ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return {
      title: `Браузер не дал доступ к ${to}`,
      text: "Разрешите: значок слева от адреса сайта",
    };
  }
  if (name === "NotReadableError" || name === "AbortError") {
    // Браузер не отличает занятую камеру от зависшей: «занята» говорили и про
    // свободную (урок 2026-12-20).
    if (kind === "camera") return { title: "Камера не отвечает", text: "Переподключите её или выберите другую в настройках" };
    return { title: `${it} занят${ending} другой программой`, text: "Закройте её и попробуйте ещё раз" };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return { title: `${it} не найден${ending}`, text: "Подключите и попробуйте ещё раз" };
  }
  return { title: `Не удалось включить ${what}`, text: "Попробуйте ещё раз" };
}

/**
 * Не включились микрофон или камера. Раньше отказ уходил в никуда: кнопка
 * просто не переключалась, и ученик не понимал, почему его не слышно.
 * Сообщение — о том, что сделать, а не о технике (правило урока).
 */
export function reportMediaDeviceError(kind: DeviceKind, err: unknown): void {
  track("media_device_failed", { kind, ...errorFields(err) });
  showMediaDeviceError(kind, err);
}

function showMediaDeviceError(kind: DeviceKind, err: unknown): void {
  // Отказ тихого повтора (local-device-recovery) — без плашки: человек её уже видел.
  if (kind === "camera" && isSilentCameraRetry()) return;
  if (kind === "camera" && !(err instanceof Error && err.name === "NotAllowedError")) cameraStartFailed();
  const { title, text } = deviceErrorMessage(kind, err);
  notify(title, { id: `media-device-${kind}`, level: "you", tone: "red", icon: kind === "camera" ? VideoOff : MicOff, text, duration: 8_000 });
}

/**
 * Микрофон или камера не включились при подключении к уроку (их включает сам
 * `<LiveKitRoom>` по выбору с экрана проверки): устройство заняла другая
 * программа, его отключили, браузер отозвал доступ. Раньше это уходило
 * только в телеметрию — человек входил с выключенным микрофоном и не знал
 * почему. Плашка та же, что у кнопок (один id — не дублируется); в лог эти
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
