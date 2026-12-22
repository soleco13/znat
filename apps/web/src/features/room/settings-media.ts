import { useEffect, useRef, useState, type RefObject } from "react";
import { useLocalParticipant } from "@livekit/components-react";
import { Track, type LocalAudioTrack } from "livekit-client";

/**
 * Камера и микрофон внутри окна «Настройки урока». Всё локально: ничего
 * отсюда не публикуется, поэтому проверить себя можно и с выключенными на
 * уроке камерой и микрофоном.
 */

const nameOf = (err: unknown): string =>
  err instanceof DOMException || err instanceof Error ? err.name : "unknown";

const stopStream = (stream: MediaStream | null) => stream?.getTracks().forEach((t) => t.stop());

/** Камера выключена на уроке — открываем её для себя. `take()` отдаёт поток уроку, не закрывая. */
export function useCameraPreview(active: boolean, deviceId: string | null) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const owned = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setError(null);
    const open = async () => {
      const next = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          width: { ideal: 640 },
          height: { ideal: 360 },
        },
      });
      if (cancelled) return stopStream(next);
      owned.current = next;
      // Выдернули USB — чёрный кадр не показываем.
      next.getVideoTracks()[0]?.addEventListener("ended", () => {
        if (owned.current === next) setError("NotFoundError");
      });
      setStream(next);
    };
    open().catch((err: unknown) => {
      if (!cancelled) setError(nameOf(err));
    });
    return () => {
      cancelled = true;
      stopStream(owned.current);
      owned.current = null;
      setStream(null);
    };
  }, [active, deviceId, attempt]);

  // Не открылась, а потом её подключили — пробуем ещё раз сами.
  useEffect(() => {
    if (!active || !error) return;
    const retry = () => setAttempt((n) => n + 1);
    navigator.mediaDevices?.addEventListener?.("devicechange", retry);
    return () => navigator.mediaDevices?.removeEventListener?.("devicechange", retry);
  }, [active, error]);

  const take = (): MediaStream | null => {
    const s = owned.current;
    owned.current = null;
    return s;
  };
  return { stream, error, take };
}

/**
 * Звук своего микрофона для шкалы и «Послушать себя». Берём копию дорожки
 * урока: второй захват на iPhone заглушил бы первый. Копия слышит и при
 * выключенном на уроке микрофоне; свой захват нужен, только если дорожки нет,
 * она от другого устройства или молчит из-за обработки шума.
 */
export function useMicStream(active: boolean, deviceId: string | null) {
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const track = localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined;
  const source = track?.mediaStreamTrack;

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let own: MediaStream | null = null;
    setError(null);
    const open = async () => {
      const usedId = track?.getSourceTrackSettings().deviceId;
      const usable =
        source?.readyState === "live" &&
        (isMicrophoneEnabled || (!track?.getProcessor() && (!deviceId || usedId === deviceId)));
      if (usable) {
        const copy = source.clone();
        copy.enabled = true;
        own = new MediaStream([copy]);
      } else {
        own = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId } } : true });
      }
      if (cancelled) return stopStream(own);
      setStream(own);
    };
    open().catch((err: unknown) => {
      if (!cancelled) setError(nameOf(err));
    });
    return () => {
      cancelled = true;
      stopStream(own);
      setStream(null);
    };
  }, [active, deviceId, isMicrophoneEnabled, track, source]);

  return { stream, error };
}

const METER_STEP_MS = 80;

/** Зажигает точки шкалы по громкости. Мимо React: перерисовывать окно 12 раз в секунду незачем. */
export function useLevelMeter(ref: RefObject<HTMLElement | null>, stream: MediaStream | null): void {
  useEffect(() => {
    const root = ref.current;
    if (!stream || !root) return;
    const ctx = new AudioContext();
    const input = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    input.connect(analyser);
    void ctx.resume().catch(() => undefined);
    const data = new Uint8Array(analyser.fftSize);
    let shown = 0;
    const paint = (level: number) => {
      const dots = root.children;
      const lit = Math.round(level * dots.length);
      for (let i = 0; i < dots.length; i++) dots[i]!.toggleAttribute("data-on", i < lit);
    };
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      // Растёт сразу, падает плавно — как у обычных индикаторов.
      shown = Math.max(Math.min(1, peak / 90), shown * 0.8);
      paint(shown < 0.02 ? 0 : shown);
    }, METER_STEP_MS);
    return () => {
      clearInterval(timer);
      paint(0);
      input.disconnect();
      void ctx.close().catch(() => undefined);
    };
  }, [ref, stream]);
}

const RECORD_S = 5;
export type EchoState = { step: "idle" } | { step: "recording"; left: number } | { step: "playing" };

/** «Послушать себя»: пять секунд записи и сразу воспроизведение. Запись никуда не уходит. */
export function useMicEcho(stream: MediaStream | null, play: (url: string) => Promise<HTMLAudioElement>) {
  const [state, setState] = useState<EchoState>({ step: "idle" });
  const cancelRef = useRef<(() => void) | null>(null);
  // Сменили микрофон, раздел или закрыли окно — прежняя запись не нужна.
  useEffect(() => () => cancelRef.current?.(), [stream]);

  const start = () => {
    if (!stream || state.step !== "idle") return;
    let cancelled = false;
    let audio: HTMLAudioElement | null = null;
    let url: string | null = null;
    let left = RECORD_S;
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
      audio?.pause();
      if (url) URL.revokeObjectURL(url);
      cancelRef.current = null;
      setState({ step: "idle" });
    };
    const timer = setInterval(() => {
      left--;
      if (left > 0) return setState({ step: "recording", left });
      clearInterval(timer);
      if (recorder.state === "recording") recorder.stop();
    }, 1_000);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onerror = finish;
    recorder.onstop = () => {
      if (cancelled) return;
      url = URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType }));
      setState({ step: "playing" });
      play(url)
        .then((el) => {
          audio = el;
          if (cancelled) return el.pause();
          el.onended = finish;
          el.onerror = finish;
          // Доиграло раньше, чем повесили обработчик, или браузер не дал играть.
          if (el.ended || el.paused) finish();
        })
        .catch(finish);
    };
    recorder.start();
    cancelRef.current = finish;
    setState({ step: "recording", left });
  };
  return { state, start };
}
