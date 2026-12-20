import { track } from "@/shared/telemetry";

/**
 * Камера не открылась — пробуем сами, прежде чем показывать ошибку
 * (уроки 2026-12-11 и 2026-12-20: USB-камера под Windows отвечала «Timeout
 * starting video source», хотя не была занята, а после переподключения
 * выбранное устройство пропадало под старым id). Порядок:
 *  1. как просили;
 *  2. пауза и то же устройство в режиме браузера по умолчанию (640×480 —
 *     родной для любой камеры, легче для USB, кадр не сплющен);
 *  3. другие камеры — только если человек не выбирал камеру сам: первой в
 *     системе бывает виртуальная, которая не отдаёт кадров.
 * Выбранной камеры больше нет — берём системную, а не ошибку.
 *
 * Обёртка над `getUserMedia`, а не над кнопкой: так же открывают камеру сам
 * LiveKit (вход, перезапуск дорожки) и экран проверки. Запросы со звуком и
 * показ экрана не трогаем.
 */

const BUSY = new Set(["NotReadableError", "AbortError"]);
const GONE = new Set(["OverconstrainedError", "NotFoundError"]);
const RETRY_MS = 1_500;
const MAX_OTHER_CAMERAS = 2;

/** Ошибки, после которых все способы уже перебраны: повторять снаружи незачем. */
const exhausted = new WeakSet<object>();

export function cameraAttemptsExhausted(err: unknown): boolean {
  return typeof err === "object" && err !== null && exhausted.has(err);
}

const nameOf = (err: unknown): string => (err instanceof Error || err instanceof DOMException ? err.name : "");

/** Человек выбрал камеру сам; `default`/`ideal` — подстановка LiveKit, не выбор. */
function pinnedDevice(video: MediaTrackConstraints): string | null {
  const id = video.deviceId;
  if (typeof id === "string") return id && id !== "default" ? id : null;
  if (id && !Array.isArray(id) && typeof id.exact === "string") return id.exact;
  return null;
}

type Open = (constraints: MediaStreamConstraints) => Promise<MediaStream>;
type Deps = {
  open: Open;
  cameras: () => Promise<MediaDeviceInfo[]>;
  pause: (ms: number) => Promise<void>;
  report: (event: "media_camera_rescued" | "media_camera_rescue_failed", data: Record<string, string | number | boolean | null>) => void;
};

export async function openCamera(constraints: MediaStreamConstraints, deps: Deps): Promise<MediaStream> {
  const video: MediaTrackConstraints = typeof constraints.video === "object" ? constraints.video : {};
  let first: unknown;
  try {
    return await deps.open(constraints);
  } catch (err) {
    first = err;
  }
  const pinned = pinnedDevice(video);
  const busy = BUSY.has(nameOf(first));
  if (!busy && !(pinned && GONE.has(nameOf(first)))) throw first;

  const startedAt = Date.now();
  const cameras = await deps.cameras().catch(() => [] as MediaDeviceInfo[]);
  const { deviceId, facingMode } = video;
  const steps: { how: string; video: MediaTrackConstraints | true }[] = [];
  if (busy) {
    steps.push({ how: "default_mode", video: deviceId || facingMode ? { ...(deviceId ? { deviceId } : {}), ...(facingMode ? { facingMode } : {}) } : true });
    // Камеру телефона (фронтальная/задняя) на другую не меняем.
    if (!pinned && !facingMode) {
      // Без выбора браузер открывает первую камеру списка — её уже пробовали.
      for (const cam of cameras.filter((c) => c.deviceId).slice(1, 1 + MAX_OTHER_CAMERAS)) {
        steps.push({ how: "other_camera", video: { ...video, deviceId: { exact: cam.deviceId } } });
      }
    }
  } else {
    const { deviceId: _gone, ...rest } = video;
    steps.push({ how: "system_camera", video: rest });
  }

  const base = { errorName: nameOf(first), errorMessage: first instanceof Error ? first.message : null, pinned: pinned !== null, cameras: cameras.map((c) => c.label.slice(0, 60)).join(" | ").slice(0, 300) };
  if (busy) await deps.pause(RETRY_MS);
  for (const { how, video: next } of steps) {
    try {
      const stream = await deps.open({ ...constraints, video: next });
      deps.report("media_camera_rescued", { ...base, how, durationMs: Date.now() - startedAt });
      return stream;
    } catch {
      /* следующий способ; наружу уйдёт первая, настоящая ошибка */
    }
  }
  deps.report("media_camera_rescue_failed", { ...base, steps: steps.map((s) => s.how).join(","), durationMs: Date.now() - startedAt });
  if (typeof first === "object" && first !== null) exhausted.add(first);
  throw first;
}

/**
 * Камера с экрана проверки, которую сейчас заберёт урок. Раньше экран её
 * закрывал, а урок через мгновение открывал заново — дешёвые USB-камеры на
 * таком рывке могут зависнуть. Не забрали за `PARK_MS` (ждёт допуска, вход не
 * удался) — закрываем: огонёк камеры не должен гореть без дела.
 */
let parked: { track: MediaStreamTrack; timer: ReturnType<typeof setTimeout> } | null = null;
const PARK_MS = 20_000;

export function releaseParkedCamera(): void {
  if (!parked) return;
  clearTimeout(parked.timer);
  parked.track.stop();
  parked = null;
}

export function parkCamera(stream: MediaStream): void {
  releaseParkedCamera();
  const camera = stream.getVideoTracks()[0];
  if (camera?.readyState !== "live") return;
  parked = { track: camera, timer: setTimeout(releaseParkedCamera, PARK_MS) };
}

async function takeParkedCamera(video: MediaTrackConstraints): Promise<MediaStream | null> {
  if (!parked) return null;
  const { track: camera, timer } = parked;
  const pinned = pinnedDevice(video);
  const settings = camera.getSettings();
  if (camera.readyState !== "live" || (pinned && pinned !== settings.deviceId) || video.facingMode) {
    releaseParkedCamera();
    return null;
  }
  clearTimeout(timer);
  parked = null;
  // Размер и частота урока (у учителя — настройки школы). Не вышло — остаётся
  // режим экрана проверки: работающая камера важнее точного режима.
  const { width, height, frameRate } = video;
  await camera.applyConstraints({ width, height, frameRate }).catch(() => undefined);
  if (camera.readyState !== "live") return null;
  return new MediaStream([camera]);
}

let installed = false;

/** Один раз на вкладку: экран проверки бывает и до урока (вход по ссылке). */
export function installCameraFallback(): void {
  const md = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (installed || !md?.getUserMedia) return;
  installed = true;
  const native = md.getUserMedia.bind(md);
  md.getUserMedia = async (constraints?: MediaStreamConstraints) => {
    if (!constraints?.video || constraints.audio) return native(constraints);
    const ready = await takeParkedCamera(typeof constraints.video === "object" ? constraints.video : {});
    if (ready) {
      track("media_camera_reused");
      return ready;
    }
    return openCamera(constraints, {
      open: native,
      cameras: async () => (await md.enumerateDevices()).filter((d) => d.kind === "videoinput"),
      pause: (ms) => new Promise((r) => setTimeout(r, ms)),
      report: track,
    });
  };
}
