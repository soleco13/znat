import { useEffect, useRef, useState } from "react";
import { errorFields, track } from "@/shared/telemetry";
import { installCameraFallback, parkCamera, releaseParkedCamera } from "./camera-open.js";
import * as DialogPrimitive from "@radix-ui/react-dialog";
// Значки — те же, что на кнопках урока (MicControls, CameraControls, RoomPage).
import { Mic, MicOff, Settings, Video, VideoOff, X } from "lucide-react";
import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";
import { LessonScreen } from "@/shared/ui/lesson-screen";
import { Loader } from "@/shared/ui/loader";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

type PermissionState = "idle" | "requesting" | "granted" | "denied" | "unavailable";
type EchoState = "idle" | "recording" | "playing";

const RECORD_SECONDS = 3;

export type DeviceCheckResult = {
  micDeviceId: string | null;
  camDeviceId: string | null;
  spkDeviceId: string | null;
  micEnabled: boolean;
  camEnabled: boolean;
  /** Положение переключателей (без учёта доступа) — запоминается для следующего входа. */
  micToggle: boolean;
  camToggle: boolean;
  /** Выбранные устройства — запоминаются, даже если сейчас выключены. */
  micChoice: string | null;
  camChoice: string | null;
  /** Доступ к микрофону / камере есть (выдан сейчас или раньше). */
  micGranted: boolean;
  camGranted: boolean;
  /** Админ входит невидимкой (2026-10-17). */
  invisible?: boolean;
};

type BrowserPermission = "granted" | "denied" | "prompt" | "unknown";

/** Permissions API (Chrome, Edge, Safari 16+, Firefox): выдан ли доступ, без запроса. */
async function queryPermission(name: "microphone" | "camera"): Promise<BrowserPermission> {
  try {
    const status = await navigator.permissions?.query({ name: name as PermissionName });
    return status?.state ?? "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Сохранённое устройство пропало (отключили) — берём системное. Устройство
 * занято или не ответило вовремя — один повтор через паузу: на Windows камера
 * после переподключения USB или чужого захвата часто освобождается через
 * секунду-другую (урок 2026-12-11: «камера работает через раз»).
 */
async function getStreamWithFallback(constraints: { audio: string | null | false; video: string | null | false }): Promise<MediaStream> {
  // Камера — в том же режиме, что на уроке (720p, `STUDENT_CAPTURE_RESOLUTION`
  // в RoomPage): превью не должно выглядеть иначе, чем потом видят другие.
  const build = (id: string | null | false, useId: boolean, video = false): MediaTrackConstraints | boolean => {
    if (id === false) return false;
    const base: MediaTrackConstraints = video ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 20 } } : {};
    if (useId && id) return { ...base, deviceId: { exact: id } };
    return video ? base : true;
  };
  const open = async (useId: boolean) => {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: build(constraints.audio, useId), video: build(constraints.video, useId, true) });
    } catch (err) {
      // Общий запрос повторять незачем: `start()` откроет устройства по одному,
      // а камеру одну `installCameraFallback` перебирает сама.
      if (!isDeviceBusy(err) || constraints.video !== false) throw err;
      await new Promise((r) => setTimeout(r, DEVICE_RETRY_MS));
      return navigator.mediaDevices.getUserMedia({ audio: build(constraints.audio, useId), video: build(constraints.video, useId, true) });
    }
  };
  try {
    return await open(true);
  } catch (err) {
    const pinned = Boolean(constraints.audio) || Boolean(constraints.video);
    if (pinned && err instanceof DOMException && (err.name === "OverconstrainedError" || err.name === "NotFoundError")) {
      return open(false);
    }
    throw err;
  }
}

/** Пауза перед повтором захвата занятого/не ответившего устройства. */
const DEVICE_RETRY_MS = 1_500;

/**
 * Устройство есть и доступ разрешён, но его держит другая программа (Zoom,
 * второй браузер). Раньше это выглядело как «нет доступа — разрешите в
 * браузере», и человек искал настройку, которая уже включена.
 */
function isDeviceBusy(err: unknown): boolean {
  return err instanceof DOMException && (err.name === "NotReadableError" || err.name === "AbortError");
}

/** Что было с камерой до входа: без этого не видно, сломалась она в уроке или раньше (урок 2026-12-20). */
function reportCheckCamera(stream: MediaStream): void {
  const camera = stream.getVideoTracks()[0];
  if (!camera) return;
  const { width, height, frameRate } = camera.getSettings();
  track("media_camera", { stage: "check", width: width ?? null, height: height ?? null, fps: frameRate ? Math.round(frameRate) : null, label: camera.label.slice(0, 80) || null });
}

function reportCheckFailure(kind: "camera" | "microphone" | "both", err: unknown): void {
  track("media_device_failed", { stage: "check", kind, ...errorFields(err) });
}

installCameraFallback();

/** Короткий синус-бип 440 Гц для теста динамиков (WAV data-URI, без сети). */
const BEEP_SRC = makeBeep();
function makeBeep(): string {
  const rate = 8000;
  const seconds = 0.4;
  const total = Math.floor(rate * seconds);
  const bytes = 44 + total * 2;
  const buf = new ArrayBuffer(bytes);
  const view = new DataView(buf);
  const wr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  wr(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  wr(8, "WAVE");
  wr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  wr(36, "data");
  view.setUint32(40, total * 2, true);
  for (let i = 0; i < total; i += 1) {
    const fade = Math.min(1, i / 400, (total - i) / 400);
    const sample = Math.sin((2 * Math.PI * 440 * i) / rate) * 0.3 * fade;
    view.setInt16(44 + i * 2, sample * 0x7fff, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

/** Вход по ссылке: имя вводят на том же экране (макет docs/mockups/lesson-entry, 2026-12-24). */
export type GuestEntry = {
  name: string;
  onNameChange: (name: string) => void;
  maxLength: number;
  /** Идёт вход — экран остаётся на месте, крутится кнопка. */
  busy: boolean;
  error: string | null;
  /** Ссылка урока: после «Я учитель» она же пускает его учителем. */
  linkPath: string;
};

/**
 * Экран входа в урок (Э2.4, Э5.4, Э11; новый вид 2026-12-24): превью камеры,
 * три круглые кнопки — микрофон, камера, устройства — и вход. Выбор устройств,
 * проверка звука и голоса — в окне «Устройства».
 *
 * Камера и микрофон здесь — локальный просмотр себя: `getUserMedia`-поток
 * никуда не уходит, LiveKit и сервера не касается (право публиковать видео
 * ученику всё так же выдаёт учитель, Э6.1). Тумблеры задают лишь состояние,
 * с которым участник войдёт в урок; переключить можно и внутри.
 *
 * Не должен блокировать вход — при отказе в доступе к устройству всё равно
 * даёт войти, чтобы сбой оборудования не останавливал урок (§1.2 ТЗ).
 */
export function DeviceCheckScreen({
  onContinue,
  lessonTitle,
  defaultCameraOn = false,
  defaultMicOn = true,
  saved = null,
  allowInvisible = false,
  guest,
}: {
  onContinue: (result: DeviceCheckResult) => void;
  lessonTitle?: string | null;
  /** Что человек выбрал на этом устройстве в прошлый раз (`readJoinDefaults`). */
  saved?: { micId?: string | null; camId?: string | null; spkId?: string | null; micGranted?: boolean; camGranted?: boolean } | null;
  /** Ученик по ссылке: поле имени, согласие и «Я учитель». */
  guest?: GuestEntry;
  /** Администратор: кнопка «Войти невидимкой» (только смотреть, слушать и писать в чат). */
  allowInvisible?: boolean;
  /** Учителю/админу камера включается сразу (они всегда публикуют видео); ученику — по кнопке. Прошлый выбор человека важнее. */
  defaultCameraOn?: boolean;
  /** Как в прошлый раз на этом устройстве (`readJoinDefaults`); впервые — включён. */
  defaultMicOn?: boolean;
}) {
  const [micPermission, setMicPermission] = useState<PermissionState>("idle");
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  // `micId`/`camId` — что показано в списке (в т.ч. устройство, которое
  // браузер подставил сам); `micPick`/`camPick` — что человек выбрал руками.
  // Запоминаем и передаём в урок только выбор: раньше подставленное браузером
  // устройство записывалось как выбранное, и урок держался за конкретный
  // микрофон/камеру, а не за «по умолчанию» системы. Сменили устройство по
  // умолчанию или камера переподключилась (урок 2026-12-11, Windows) —
  // приходилось каждый раз выбирать «по умолчанию» заново.
  const [micId, setMicId] = useState<string>(saved?.micId ?? "");
  const [micPick, setMicPick] = useState<string>(saved?.micId ?? "");
  const [micEnabled, setMicEnabled] = useState(defaultMicOn);
  const [micError, setMicError] = useState<string | null>(null);
  const [echoState, setEchoState] = useState<EchoState>("idle");
  /** Микрофон действительно слушается: до нажатия на странице браузер может держать анализ звука на паузе. */
  const [listening, setListening] = useState(false);
  /** Голос уже услышали — подсказку «Скажите что-нибудь» больше не показываем. */
  const [heard, setHeard] = useState(false);
  /** Браузер сейчас спрашивает доступ (а не просто открывает разрешённое). */
  const [prompting, setPrompting] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [beeping, setBeeping] = useState(false);
  const [recordLeft, setRecordLeft] = useState(0);

  const [camPermission, setCamPermission] = useState<PermissionState>("idle");
  const [camDevices, setCamDevices] = useState<MediaDeviceInfo[]>([]);
  const [camId, setCamId] = useState<string>(saved?.camId ?? "");
  const [camPick, setCamPick] = useState<string>(saved?.camId ?? "");
  const [camEnabled, setCamEnabled] = useState(defaultCameraOn);
  const [camError, setCamError] = useState<{ title: string; text?: string } | null>(null);

  const [spkDevices, setSpkDevices] = useState<MediaDeviceInfo[]>([]);
  const [spkId, setSpkId] = useState<string>(saved?.spkId ?? "");

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const levelPeakRef = useRef(0);
  const heardRef = useRef(false);
  const levelRef = useRef<HTMLSpanElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioElRef = useRef<HTMLAudioElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const beepElRef = useRef<HTMLAudioElement>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camVideoRef = useRef<HTMLVideoElement>(null);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function stopMeter() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyserRef.current = null;
    heardRef.current = false;
    levelPeakRef.current = 0;
    setHeard(false);
    setListening(false);
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx) {
      ctx.onstatechange = null;
      ctx.close().catch(() => undefined);
    }
    showLevel(0);
  }

  function stopStream() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  function stopCamStream() {
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
  }

  async function refreshDeviceLists() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setMicDevices(list.filter((d) => d.kind === "audioinput"));
      setCamDevices(list.filter((d) => d.kind === "videoinput"));
      const outputs = list.filter((d) => d.kind === "audiooutput");
      setSpkDevices(outputs);
      setSpkId((cur) => cur || outputs.find((d) => d.deviceId === "default")?.deviceId || outputs[0]?.deviceId || "");
    } catch {
      /* enumerateDevices не критичен — выбор устройств просто останется пустым */
    }
  }

  /** Громкость голоса — кольцо вокруг кнопки микрофона, мимо React: обновляется каждый кадр. */
  function showLevel(level: number) {
    levelRef.current?.style.setProperty("--l", level < 0.04 ? "0" : level.toFixed(2));
  }

  function startMeter(stream: MediaStream) {
    stopMeter();
    const audioCtx = new AudioContext();
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    audioCtxRef.current = audioCtx;
    analyserRef.current = analyser;
    const onState = () => setListening(audioCtx.state === "running");
    audioCtx.onstatechange = onState;
    onState();

    const data = new Uint8Array(analyser.frequencyBinCount);
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sumSquares = 0;
      for (const sample of data) {
        const normalized = (sample - 128) / 128;
        sumSquares += normalized * normalized;
      }
      const rms = Math.sqrt(sumSquares / data.length);
      const level = Math.min(1, rms * 3.2);
      levelPeakRef.current = Math.max(level, levelPeakRef.current * 0.9);
      showLevel(reduceMotion ? Math.min(0.5, levelPeakRef.current) : levelPeakRef.current);
      if (!heardRef.current && levelPeakRef.current > 0.08) {
        heardRef.current = true;
        setHeard(true);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  async function openMic(deviceId: string | null) {
    setMicError(null);
    setMicPermission("requesting");
    try {
      const stream = await getStreamWithFallback({ audio: deviceId, video: false });
      stopStream();
      streamRef.current = stream;
      setMicPermission("granted");
      setMicEnabled(true);
      startMeter(stream);
      await refreshDeviceLists();
      const activeId = stream.getAudioTracks()[0]?.getSettings().deviceId;
      if (activeId) setMicId(activeId);
    } catch (err) {
      reportCheckFailure("microphone", err);
      stopStream();
      stopMeter();
      if (
        err instanceof DOMException &&
        (err.name === "NotFoundError" || err.name === "OverconstrainedError")
      ) {
        setMicPermission("unavailable");
        setMicError("Микрофон не найден");
      } else if (isDeviceBusy(err)) {
        setMicPermission("denied");
        setMicError("Микрофон занят другой программой");
      } else {
        setMicPermission("denied");
        setMicError("Нет доступа к микрофону");
      }
    }
  }

  async function openCam(deviceId: string | null) {
    setCamError(null);
    setCamPermission("requesting");
    try {
      const stream = await getStreamWithFallback({ audio: false, video: deviceId });
      stopCamStream();
      camStreamRef.current = stream;
      reportCheckCamera(stream);
      setCamPermission("granted");
      setCamEnabled(true);
      if (camVideoRef.current) camVideoRef.current.srcObject = stream;
      await refreshDeviceLists();
      const activeId = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (activeId) setCamId(activeId);
    } catch (err) {
      reportCheckFailure("camera", err);
      stopCamStream();
      if (
        err instanceof DOMException &&
        (err.name === "NotFoundError" || err.name === "OverconstrainedError")
      ) {
        setCamPermission("unavailable");
        setCamError({ title: "Камера не найдена" });
      } else if (isDeviceBusy(err)) {
        setCamPermission("denied");
        setCamError({ title: "Камера не отвечает", text: "Закройте другую программу с видео или переподключите камеру" });
      } else {
        setCamPermission("denied");
        setCamError({ title: "Нет доступа к камере", text: "Разрешите её в настройках браузера. Войти можно и без неё" });
      }
    }
  }

  /**
   * Старт (2026-10-15): раньше микрофон открывался всегда и принудительно
   * включался — сохранённое «выключен» не действовало, а камеру ученика
   * (по умолчанию выключена) не запрашивали вовсе, и разрешение на неё браузер
   * не спрашивал. Теперь: доступ, уже выданный (Permissions API или наша
   * отметка с прошлого раза), заново не запрашиваем и открываем только
   * включённые устройства — для превью; впервые — один общий запрос на
   * микрофон и камеру сразу, а выключенное потом закрываем.
   */
  async function start(cancelled: () => boolean) {
    const [micPerm, camPerm] = await Promise.all([queryPermission("microphone"), queryPermission("camera")]);
    if (cancelled()) return;
    const micKnown = micPerm === "granted" || (saved?.micGranted === true && micPerm !== "denied");
    const camKnown = camPerm === "granted" || (saved?.camGranted === true && camPerm !== "denied");
    const askMic = defaultMicOn || (!micKnown && micPerm !== "denied");
    const askCam = defaultCameraOn || (!camKnown && camPerm !== "denied");
    if (micKnown && !askMic) setMicPermission("granted");
    if (camKnown && !askCam) setCamPermission("granted");
    if (!askMic && !askCam) {
      await refreshDeviceLists();
      return;
    }
    setPrompting((askMic && !micKnown) || (askCam && !camKnown));
    if (askMic) setMicPermission("requesting");
    if (askCam) setCamPermission("requesting");
    let stream: MediaStream | null = null;
    try {
      stream = await getStreamWithFallback({ audio: askMic ? micPick || null : false, video: askCam ? camPick || null : false });
    } catch (err) {
      reportCheckFailure(askMic && askCam ? "both" : askMic ? "microphone" : "camera", err);
      // Общий запрос не прошёл (нет камеры, отказ в одном из двух) — по
      // отдельности: тогда каждое устройство покажет своё состояние.
      if (cancelled()) return;
      if (askMic) {
        await openMic(micPick || null);
        if (!defaultMicOn) {
          stopStream();
          stopMeter();
          setMicEnabled(false);
        }
      }
      if (askCam) {
        await openCam(camPick || null);
        if (!defaultCameraOn) {
          stopCamStream();
          setCamEnabled(false);
        }
      }
      return;
    }
    if (cancelled()) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const audio = stream.getAudioTracks()[0];
    const video = stream.getVideoTracks()[0];
    if (audio) {
      setMicPermission("granted");
      const id = audio.getSettings().deviceId;
      if (id) setMicId(id);
      if (defaultMicOn) {
        streamRef.current = new MediaStream([audio]);
        startMeter(streamRef.current);
      } else audio.stop();
    }
    if (video) {
      reportCheckCamera(stream);
      setCamPermission("granted");
      const id = video.getSettings().deviceId;
      if (id) setCamId(id);
      if (defaultCameraOn) {
        camStreamRef.current = new MediaStream([video]);
        if (camVideoRef.current) camVideoRef.current.srcObject = camStreamRef.current;
      } else video.stop();
    }
    await refreshDeviceLists();
  }

  useEffect(() => {
    let cancelled = false;
    releaseParkedCamera();
    void start(() => cancelled).finally(() => {
      if (!cancelled) setPrompting(false);
    });
    // Экран открывается сразу по ссылке, без нажатий: анализ звука браузер
    // может включить только после первого действия на странице.
    const wake = () => {
      if (audioCtxRef.current?.state === "suspended") void audioCtxRef.current.resume().catch(() => undefined);
    };
    document.addEventListener("pointerdown", wake);
    document.addEventListener("keydown", wake);
    return () => {
      cancelled = true;
      document.removeEventListener("pointerdown", wake);
      document.removeEventListener("keydown", wake);
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      stopMeter();
      stopStream();
      stopCamStream();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      recorderRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleMic() {
    if (micEnabled && micPermission === "granted") {
      stopStream();
      stopMeter();
      setMicEnabled(false);
    } else {
      openMic(micPick || null);
    }
  }

  function toggleCam() {
    if (camEnabled && camPermission === "granted") {
      stopCamStream();
      setCamEnabled(false);
    } else {
      openCam(camPick || null);
    }
  }

  function handleMicDeviceChange(deviceId: string) {
    setMicId(deviceId);
    setMicPick(deviceId);
    openMic(deviceId);
  }

  function handleCamDeviceChange(deviceId: string) {
    setCamId(deviceId);
    setCamPick(deviceId);
    openCam(deviceId);
  }

  function startEchoTest() {
    const stream = streamRef.current;
    if (!stream || echoState !== "idle") return;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: recorder.mimeType });
      const url = URL.createObjectURL(blob);
      objectUrlRef.current = url;
      if (audioElRef.current) audioElRef.current.src = url;
      // Записали — сразу даём послушать, второй кнопки не нужно.
      playEcho();
    };
    recorder.start();
    setEchoState("recording");
    setRecordLeft(RECORD_SECONDS);
    let left = RECORD_SECONDS;
    recordTimerRef.current = setInterval(() => {
      left -= 1;
      if (left > 0) return setRecordLeft(left);
      if (recordTimerRef.current) clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
      if (recorderRef.current === recorder && recorder.state === "recording") recorder.stop();
    }, 1000);
  }

  function playEcho() {
    const el = audioElRef.current;
    if (!el) return setEchoState("idle");
    setEchoState("playing");
    void applySink(el)
      .then(() => el.play())
      .catch(() => setEchoState("idle"));
  }

  async function applySink(el: HTMLMediaElement | null) {
    if (!el || !spkId) return;
    const withSink = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof withSink.setSinkId === "function") {
      await withSink.setSinkId(spkId).catch(() => undefined);
    }
  }

  function testSpeaker() {
    const el = beepElRef.current;
    if (!el) return;
    setBeeping(true);
    void applySink(el)
      .then(() => {
        el.currentTime = 0;
        return el.play();
      })
      .catch(() => setBeeping(false));
  }

  function handleContinue(invisible = false) {
    const micOn = micPermission === "granted" && micEnabled;
    const camOn = camPermission === "granted" && camEnabled;
    // Включённую камеру не закрываем — её заберёт урок. Невидимке камера не нужна.
    if (camOn && !invisible && camStreamRef.current) {
      parkCamera(camStreamRef.current);
      camStreamRef.current = null;
    }
    onContinue({
      micDeviceId: micOn ? micPick || null : null,
      camDeviceId: camOn ? camPick || null : null,
      spkDeviceId: spkId || null,
      micEnabled: micOn,
      camEnabled: camOn,
      micToggle: micEnabled,
      camToggle: camEnabled,
      micChoice: micPick || null,
      camChoice: camPick || null,
      micGranted: micPermission === "granted",
      camGranted: camPermission === "granted",
      invisible,
    });
  }

  const camActive = camPermission === "granted" && camEnabled;
  const micActive = micPermission === "granted" && micEnabled;
  const camFailed = camPermission === "denied" || camPermission === "unavailable";
  const micFailed = micPermission === "denied" || micPermission === "unavailable";
  /** Человек (или браузер) запретил и то и другое — одно объяснение вместо двух. */
  const bothDenied = camPermission === "denied" && micPermission === "denied";

  // Войти не вышло — экран остался: камеру, отданную уроку, забираем обратно.
  const error = guest?.error ?? null;
  const busy = guest?.busy ?? false;
  useEffect(() => {
    if (!busy && error && camActive && !camStreamRef.current) void openCam(camPick || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, error]);

  async function retryBoth() {
    await openMic(micPick || null);
    await openCam(camPick || null);
  }

  const say = prompting
    ? { title: "Разрешите доступ", text: "Браузер спросит про камеру и микрофон" }
    : camPermission === "requesting"
      ? { title: "Включаем камеру…" }
      : bothDenied
        ? { title: "Нет доступа", text: "Разрешите камеру и микрофон в настройках браузера. Войти можно и без них" }
        : camFailed && camError
          ? camError
          : { title: "Камера выключена" };
  const canRetry = !prompting && camFailed;
  const hear = bothDenied ? null : micFailed ? micError : micActive && listening ? (heard ? "Вас слышно" : "Скажите что-нибудь") : null;

  const aside = guest ? (
    // Учитель открыл ссылку своего урока, не войдя в кабинет, — и вёл урок
    // «Учеником 1» без прав и с камерой ученика (2026-12-11). После входа эта
    // же ссылка пускает его как учителя.
    <Link to="/login" state={{ from: guest.linkPath }} className="le-link">
      Я учитель
    </Link>
  ) : null;

  return (
    <LessonScreen aside={aside}>
      <main className="le-join">
        <section className={cn("le-cam room-icons", camActive && "on")} aria-label="Камера и микрофон">
          <video ref={camVideoRef} autoPlay playsInline muted />
          <div className="le-say">
            <b role="status">{say.title}</b>
            {say.text ? <p>{say.text}</p> : null}
            {canRetry ? (
              <button type="button" className="le-link" onClick={() => void (bothDenied ? retryBoth() : openCam(null))}>
                Проверить ещё раз
              </button>
            ) : null}
          </div>
          {hear ? (
            <div className="le-hear" role="status">
              {hear}
              {micFailed ? (
                <button type="button" onClick={() => void openMic(null)}>
                  Ещё раз
                </button>
              ) : null}
            </div>
          ) : null}
          {/* `room-icons` + `footer` — движение значков при наведении, как в уроке (index.css). */}
          <footer className="le-bar">
            <button
              type="button"
              className={cn("le-round", !micActive && "off")}
              aria-label="Микрофон"
              aria-pressed={micActive}
              title={micActive ? "Выключить микрофон" : "Включить микрофон"}
              disabled={busy || micPermission === "requesting"}
              onClick={toggleMic}
            >
              <span ref={levelRef} className="le-level" aria-hidden />
              {micActive ? <Mic aria-hidden /> : <MicOff aria-hidden />}
            </button>
            <button
              type="button"
              className={cn("le-round", !camActive && "off")}
              aria-label="Камера"
              aria-pressed={camActive}
              title={camActive ? "Выключить камеру" : "Включить камеру"}
              disabled={busy || camPermission === "requesting"}
              onClick={toggleCam}
            >
              {camActive ? <Video aria-hidden /> : <VideoOff aria-hidden />}
            </button>
            <button
              type="button"
              className="le-round"
              aria-label="Устройства"
              title="Устройства"
              disabled={busy || prompting}
              onClick={() => setDevicesOpen(true)}
            >
              <Settings aria-hidden />
            </button>
          </footer>
        </section>

        <section className="le-go">
          <h1>{lessonTitle || "Урок"}</h1>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) handleContinue();
            }}
          >
            {guest ? (
              <input
                className="le-name"
                aria-label="Ваше имя"
                autoComplete="name"
                placeholder="Ваше имя"
                value={guest.name}
                onChange={(e) => guest.onNameChange(e.target.value)}
                maxLength={guest.maxLength}
                readOnly={busy}
                // На телефоне клавиатура сразу закрыла бы превью и кнопку.
                autoFocus={!guest.name && window.matchMedia("(pointer: fine)").matches}
              />
            ) : null}
            {error && !busy ? (
              <p className="le-err" role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className="le-btn" aria-busy={busy} disabled={busy}>
              {busy ? <Loader className="size-[22px]" /> : null}
              {busy ? "Входим…" : "Войти в урок"}
            </button>
            {allowInvisible ? (
              <button
                type="button"
                className="le-btn soft"
                title="Никто в уроке вас не увидит и не узнает о подключении. Можно смотреть, слушать и писать в чат."
                onClick={() => handleContinue(true)}
              >
                Войти невидимкой
              </button>
            ) : null}
            {/* Согласие — нажатием кнопки (решение владельца 2026-10-15), без галочки.
                Название кнопки повторено в тексте согласия (legal/texts/consent-lesson.md). */}
            {guest ? (
              <p className="le-law">
                Нажимая «Войти в урок», вы даёте{" "}
                <Link to="/consent/lesson" target="_blank">
                  согласие на обработку персональных данных
                </Link>{" "}
                и знакомитесь с{" "}
                <Link to="/privacy" target="_blank">
                  политикой
                </Link>
              </p>
            ) : null}
          </form>
        </section>
      </main>

      <DialogPrimitive.Root open={devicesOpen} onOpenChange={setDevicesOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-scrim/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content className="le le-dlg" aria-describedby={undefined}>
            <div className="le-dlg-head">
              <DialogPrimitive.Title>Устройства</DialogPrimitive.Title>
              <DialogPrimitive.Close className="le-x" aria-label="Закрыть">
                <X className="size-5" aria-hidden />
              </DialogPrimitive.Close>
            </div>
            <div className="le-fields">
              <DeviceField id="device-check-cam" label="Камера" devices={camDevices} value={camId} onChange={handleCamDeviceChange} />
              <DeviceField id="device-check-mic" label="Микрофон" devices={micDevices} value={micId} onChange={handleMicDeviceChange} disabled={echoState !== "idle"} />
              {/* Safari и Firefox выбирать динамики не дают — поле не показываем. */}
              {spkDevices.length > 0 ? <DeviceField id="device-check-spk" label="Звук" devices={spkDevices} value={spkId} onChange={setSpkId} /> : null}
            </div>
            <div className="le-two">
              <button type="button" className="le-btn soft" onClick={startEchoTest} disabled={!micActive || echoState !== "idle"} aria-busy={echoState !== "idle"}>
                {echoState === "recording" ? `Говорите… ${recordLeft}` : echoState === "playing" ? "Слушайте" : "Послушать себя"}
              </button>
              <button type="button" className="le-btn soft" onClick={testSpeaker} disabled={beeping} aria-busy={beeping}>
                {beeping ? "Играет…" : "Проверить звук"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <audio ref={audioElRef} onEnded={() => setEchoState("idle")} className="hidden" />
      <audio ref={beepElRef} src={BEEP_SRC} onEnded={() => setBeeping(false)} className="hidden" preload="auto" />
    </LessonScreen>
  );
}

/** Выбор устройства. До разрешения браузер отдаёт устройства без id — таких в списке не показываем. */
function DeviceField({
  id,
  label,
  devices,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  label: string;
  devices: MediaDeviceInfo[];
  value: string;
  onChange: (deviceId: string) => void;
  disabled?: boolean;
}) {
  const known = devices.filter((d) => d.deviceId);
  return (
    <div className="le-field">
      <label htmlFor={id}>{label}</label>
      <Select value={value} onValueChange={onChange} disabled={disabled || known.length === 0}>
        <SelectTrigger id={id} className="le-select">
          <SelectValue placeholder={known.length ? "По умолчанию" : "Не найдено"} />
        </SelectTrigger>
        <SelectContent>
          {known.map((d) => (
            <SelectItem key={d.deviceId} value={d.deviceId}>
              {d.label || label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
