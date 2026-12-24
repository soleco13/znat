import { useEffect, useRef } from "react";
import { useRoomContext } from "@livekit/components-react";
import { RoomEvent, Track, type LocalAudioTrack, type Room } from "livekit-client";

import { deviceOptions, findDevice } from "../device-options.js";
import { browserEnv, permissionStatus } from "./access.js";
import { QuietGate, SilenceGate, SpeechGate, isBlackFrame, measure } from "./listening.js";
import { clearTrouble, fixed, hideTip, raiseTrouble, showTip, useDeviceHelp } from "./store.js";

/**
 * Наблюдение за устройствами урока. Только смотрим: ничего не публикуем, не
 * глушим и не переключаем сами — кроме возврата того, что человек уже включал.
 */

const EAR_MS = 100;
const LOOK_MS = 1_000;
/** «Вас не слышно» — не чаще, чем раз в две минуты; закрыли дважды — молчим до конца урока. */
const TALK_EVERY_MS = 120_000;
const TALK_CLOSES = 2;
/** Только что выключил микрофон и договаривает фразу. */
const TALK_AFTER_MUTE_MS = 2_500;

let talkClosed = 0;
export const talkTipClosed = (): void => void talkClosed++;

const micPub = (room: Room) => room.localParticipant.getTrackPublication(Track.Source.Microphone);
const camPub = (room: Room) => room.localParticipant.getTrackPublication(Track.Source.Camera);

/** Звук прямо с устройства, до «сильного» шумоподавления: заглушённое оно отдаёт тишиной. */
function rawMic(room: Room): MediaStreamTrack | undefined {
  const track = micPub(room)?.audioTrack as LocalAudioTrack | undefined;
  const processor = track?.getProcessor() as { input?: MediaStreamTrack } | undefined;
  return processor?.input ?? track?.mediaStreamTrack;
}

export interface WatchOptions {
  canSpeak: boolean;
  micId: string | null;
  speakerId: string | null;
  enable: (kinds: ("mic" | "cam")[]) => void;
  /** Вернуться на устройство, которое человек выбрал сам. */
  useDevice: (kind: "audioinput" | "audiooutput", id: string) => Promise<void>;
}

export function useDeviceWatch(options: WatchOptions): void {
  const room = useRoomContext();
  const opts = useRef(options);
  opts.current = options;
  const { canSpeak } = options;

  useEffect(() => {
    talkClosed = 0;
  }, []);

  // ── Что слышит микрофон ───────────────────────────────────────────────
  useEffect(() => {
    // iPhone: лишний разбор звука во время урока не проверен на живом
    // устройстве, а рабочий звук важнее подсказки.
    if (browserEnv().os === "ios" || typeof AudioContext === "undefined") return;
    let ctx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let wave = new Float32Array(0);
    let bands = new Float32Array(0);
    let input: { source: MediaStreamAudioSourceNode; copy: MediaStreamTrack; of: MediaStreamTrack } | null = null;
    let wasOn: boolean | null = null;
    let since = 0;
    let lastTalk = 0;
    let quietShown = false;
    let speech = new SpeechGate();
    let silence = new SilenceGate();
    let faint = new QuietGate();

    const unplug = () => {
      input?.source.disconnect();
      input?.copy.stop();
      input = null;
    };
    const restart = () => {
      speech = new SpeechGate();
      silence = new SilenceGate();
      faint = new QuietGate();
      since = Date.now();
    };
    const plug = (track: MediaStreamTrack) => {
      unplug();
      if (!ctx) {
        ctx = new AudioContext();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0;
        wave = new Float32Array(analyser.fftSize);
        bands = new Float32Array(analyser.frequencyBinCount);
      }
      // Копия слышит и при заглушённом микрофоне; сама дорожка урока не меняется.
      const copy = track.clone();
      copy.enabled = true;
      const source = ctx.createMediaStreamSource(new MediaStream([copy]));
      source.connect(analyser!);
      input = { source, copy, of: track };
      restart();
    };

    const listen = () => {
      if (document.hidden) return;
      const track = rawMic(room);
      if (!track || track.readyState !== "live") {
        if (input) unplug();
        return;
      }
      if (input?.of !== track) {
        try {
          plug(track);
        } catch {
          return;
        }
      }
      if (!ctx || !analyser) return;
      if (ctx.state !== "running") {
        // Без нажатия на странице браузер держит разбор на паузе — нули там не тишина.
        void ctx.resume().catch(() => undefined);
        restart();
        return;
      }
      const on = room.localParticipant.isMicrophoneEnabled;
      if (on !== wasOn) {
        wasOn = on;
        restart();
        if (!on && useDeviceHelp.getState().troubles.mic?.code === "silent") clearTrouble("mic");
        if (on) hideTip("talking");
      }
      const now = Date.now();
      const frame = { at: now, remote: room.activeSpeakers.some((p) => !p.isLocal), ...measure(analyser, wave, bands) };
      if (!on) {
        if (!speech.push(frame) || now - since < TALK_AFTER_MUTE_MS) return;
        if (now - lastTalk < TALK_EVERY_MS || talkClosed >= TALK_CLOSES) return;
        lastTalk = now;
        showTip(opts.current.canSpeak ? { code: "talking" } : { code: "floor", slot: "mic" });
        return;
      }
      const silent = silence.push(frame);
      const trouble = useDeviceHelp.getState().troubles.mic?.code;
      if (silent && !trouble && !track.muted) raiseTrouble("mic", { code: "silent" });
      else if (!silent && trouble === "silent") fixed("mic", "Вас слышно");
      if (!quietShown && faint.push(frame)) {
        quietShown = true;
        showTip({ code: "quiet" });
      }
    };
    const timer = setInterval(listen, EAR_MS);
    return () => {
      clearInterval(timer);
      unplug();
      void ctx?.close().catch(() => undefined);
    };
  }, [room]);

  // ── Починилось, звонок, чёрный кадр ───────────────────────────────────
  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    const paint = canvas.getContext("2d", { willReadFrequently: true });
    let mutedFor = 0;
    let camera: { track: MediaStreamTrack; black: number; told: boolean; turn: number } | null = null;

    const look = () => {
      if (document.hidden) {
        mutedFor = 0;
        return;
      }
      const me = room.localParticipant;
      const { troubles } = useDeviceHelp.getState();
      const mic = rawMic(room);
      const micLive = me.isMicrophoneEnabled && mic?.readyState === "live";
      if (micLive && troubles.mic && troubles.mic.code !== "silent" && !mic.muted) fixed("mic", "Вас слышно");
      // Обычный звонок на телефоне забирает микрофон у браузера.
      mutedFor = micLive && mic.muted && browserEnv().phone ? mutedFor + 1 : 0;
      if (mutedFor === 2 && !troubles.mic) raiseTrouble("mic", { code: "call" });

      const cam = camPub(room)?.videoTrack;
      const media = cam?.mediaStreamTrack;
      if (!cam || !media || !me.isCameraEnabled || media.readyState !== "live") {
        camera = null;
        if (troubles.cam?.code === "black") clearTrouble("cam");
        return;
      }
      if (troubles.cam && troubles.cam.code !== "black") fixed("cam", "Вас видно");
      if (camera?.track !== media) camera = { track: media, black: 0, told: false, turn: 0 };
      camera.turn++;
      // Первые десять секунд — каждую, дальше через одну: читать кадр стоит процессора.
      if (camera.turn > 10 && camera.turn % 2 && troubles.cam?.code !== "black") return;
      const video = cam.attachedElements.find((el): el is HTMLVideoElement => el instanceof HTMLVideoElement && el.videoWidth > 0 && !el.paused);
      if (!video || !paint) return;
      paint.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (!isBlackFrame(paint.getImageData(0, 0, canvas.width, canvas.height).data)) {
        camera.black = 0;
        if (troubles.cam?.code === "black") fixed("cam", "Вас видно");
        return;
      }
      camera.black++;
      if (camera.black < 6 || camera.told || troubles.cam) return;
      camera.told = true;
      raiseTrouble("cam", { code: "black" });
    };
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [room]);

  // ── Звук урока ждёт нажатия ───────────────────────────────────────────
  useEffect(() => {
    const update = () => {
      if (room.canPlaybackAudio) fixed("snd", "Звук включён");
      else raiseTrouble("snd", { code: "blocked" });
    };
    // Подойдёт любое нажатие в уроке, не только по нашей кнопке.
    const wake = () => {
      if (!room.canPlaybackAudio) void room.startAudio().catch(() => undefined);
    };
    room.on(RoomEvent.AudioPlaybackStatusChanged, update);
    if (!room.canPlaybackAudio) update();
    document.addEventListener("click", wake, true);
    document.addEventListener("keydown", wake, true);
    return () => {
      room.off(RoomEvent.AudioPlaybackStatusChanged, update);
      document.removeEventListener("click", wake, true);
      document.removeEventListener("keydown", wake, true);
    };
  }, [room]);

  // ── Доступ: отозвали или вернули в настройках браузера ────────────────
  useEffect(() => {
    let stopped = false;
    const cleanups: (() => void)[] = [];
    for (const kind of ["mic", "cam"] as const) {
      void permissionStatus(kind).then((status) => {
        if (stopped || !status) return;
        const publication = () => (kind === "mic" ? micPub(room) : camPub(room));
        // Вошёл с закрытым микрофоном — отметка на кнопке, без подсказки поверх урока.
        if (kind === "mic" && canSpeak && status.state === "denied" && !publication()) raiseTrouble("mic", { code: "denied" }, true);
        const onChange = () => {
          const trouble = useDeviceHelp.getState().troubles[kind]?.code;
          if (status.state === "granted" && (trouble === "denied" || trouble === "dismissed")) opts.current.enable([kind]);
          else if (status.state === "denied" && publication() && !publication()?.isMuted) raiseTrouble(kind, { code: "denied" });
        };
        status.addEventListener("change", onChange);
        cleanups.push(() => status.removeEventListener("change", onChange));
      });
    }
    return () => {
      stopped = true;
      for (const c of cleanups) c();
    };
  }, [room, canSpeak]);

  // ── Подключили, отключили ─────────────────────────────────────────────
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.enumerateDevices) return;
    let known: MediaDeviceInfo[] | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    /** Выбранные человеком устройства, которые отключились: вернутся — вернёмся на них. */
    const missed = new Map<"audioinput" | "audiooutput", string>();
    let wearing = false;

    const real = (list: MediaDeviceInfo[], kind: MediaDeviceKind) =>
      list.filter((d) => d.kind === kind && d.deviceId !== "" && d.deviceId !== "default" && d.deviceId !== "communications");
    /** Чем человек пользовался, по прежнему списку. */
    const inUse = (list: MediaDeviceInfo[], kind: "audioinput" | "audiooutput") =>
      findDevice(deviceOptions(list, kind), kind === "audioinput" ? opts.current.micId : opts.current.speakerId)?.id ?? null;

    const compare = async () => {
      const next = await media.enumerateDevices().catch(() => null);
      if (stopped || !next) return;
      const prev = known;
      known = next;
      const noMic = !next.some((d) => d.kind === "audioinput");
      const code = useDeviceHelp.getState().troubles.mic?.code;
      if (noMic && opts.current.canSpeak && !micPub(room) && !code) raiseTrouble("mic", { code: "missing" }, true);
      else if (!noMic && code === "missing") opts.current.enable(["mic"]);
      if (!prev || real(prev, "audioinput").length === 0) return;

      const gone = (kind: "audioinput" | "audiooutput") => {
        const used = inUse(prev, kind);
        const lost = real(prev, kind).find((d) => d.deviceId === used);
        return lost && !real(next, kind).some((d) => d.deviceId === lost.deviceId) ? lost : null;
      };
      const goneMic = gone("audioinput");
      const goneSpeaker = gone("audiooutput");
      if (goneMic && goneMic.deviceId === opts.current.micId) missed.set("audioinput", goneMic.deviceId);
      if (goneSpeaker && goneSpeaker.deviceId === opts.current.speakerId) missed.set("audiooutput", goneSpeaker.deviceId);
      const headphones = goneSpeaker !== null || /headset|headphone|airpods|buds|наушник|гарнитур/i.test(goneMic?.label ?? "");
      if ((goneMic && !noMic) || goneSpeaker) {
        wearing = headphones;
        showTip({
          code: "unplugged",
          headphones,
          name: findDevice(deviceOptions(next, "audioinput"), null)?.name ?? null,
        });
        return;
      }

      const added = (kind: "audioinput" | "audiooutput") =>
        real(next, kind).filter((d) => !real(prev, kind).some((p) => p.deviceId === d.deviceId));
      let back = false;
      for (const [kind, id] of [...missed]) {
        if (!added(kind).some((d) => d.deviceId === id)) continue;
        missed.delete(kind);
        back = true;
        await opts.current.useDevice(kind, id).catch(() => undefined);
      }
      const output = added("audiooutput")[0];
      if (back || (wearing && output)) {
        showTip({ code: "ok", slot: "mic", text: wearing ? "Снова в наушниках" : "Микрофон снова работает" });
        wearing = false;
        return;
      }
      // Ничего не выбирал сам — звук и так идёт за системой, спрашивать не о чем.
      const own = (id: string | null) => id !== null && id !== "" && id !== "default" && id !== "communications";
      const chosen = own(opts.current.micId) || own(opts.current.speakerId);
      if (!output || !chosen || output.label === "" || /hdmi|display|nvidia|монитор|monitor|\btv\b/i.test(output.label)) return;
      const mic = added("audioinput").find((d) => d.groupId === output.groupId) ?? added("audioinput")[0];
      showTip({
        code: "plugged",
        name: deviceOptions([output], "audiooutput")[0]?.name ?? output.label,
        inputId: mic?.deviceId ?? null,
        outputId: output.deviceId,
      });
    };
    void compare();
    // Наушники — это сразу несколько устройств: ждём, пока появятся все.
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void compare(), 800);
    };
    media.addEventListener?.("devicechange", onChange);
    return () => {
      stopped = true;
      clearTimeout(timer);
      media.removeEventListener?.("devicechange", onChange);
    };
  }, [room, canSpeak]);
}
