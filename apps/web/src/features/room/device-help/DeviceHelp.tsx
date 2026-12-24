import { useEffect, useMemo, useRef, useState } from "react";
import { useConnectionState, useRoomContext } from "@livekit/components-react";
import { ConnectionState, type LocalParticipant } from "livekit-client";
import type { ParticipantSnapshot } from "@school/shared";
import { Check, Hand, Headphones, Mic, MicOff, MonitorUp, Phone, Video, VideoOff, VolumeX, type LucideIcon } from "lucide-react";

import { track } from "@/shared/telemetry";
import { warmChunk } from "@/shared/chunk-warmup";
import { deviceOptions, type DeviceKind } from "../device-options.js";
import { withBusyRetry } from "../local-device-recovery.js";
import { reportMediaDeviceError } from "../media-device-errors.js";
import { writeRejoinState } from "../rejoin-state.js";
import { setOwnMicrophone } from "../MicControls.js";
import { browserEnv, type MediaKind } from "./access.js";
import { AccessButton, accessHint } from "./AccessButton.js";
import { HintBubble } from "./HintBubble.js";
import { MicPicker, canCompareMics } from "./MicPicker.js";
import { sendDeviceState, setHelpListener } from "./peer-issues.js";
import {
  clearTrouble,
  fixed,
  foldHint,
  hideTip,
  mainIssue,
  openHelpDialog,
  openHint,
  raiseTrouble,
  resetDeviceHelp,
  showTip,
  startPicking,
  useDeviceHelp,
  type HelpSlot,
} from "./store.js";
import { talkTipClosed, useDeviceWatch } from "./use-device-watch.js";

type AccessDialogComponent = typeof import("./AccessDialog.js").default;

/** Микрофон занят — столько раз пробуем сами, в сумме две минуты. */
const BUSY_RETRY_MS = [3_000, 8_000, 15_000, 30_000, 60_000, 100_000];
const GIVE_UP_MS = 120_000;
const REPORT_EVERY_MS = 30_000;

interface Hint {
  slot: HelpSlot | null;
  icon: LucideIcon | "voice";
  tone: "red" | "blue" | "ok";
  title: string;
  text?: string;
  actions?: React.ReactNode;
  sticky?: boolean;
  wide?: boolean;
  body?: React.ReactNode;
}

const isTeacherOf = (p: ParticipantSnapshot) => p.cohost === true || (p.kind === "staff" && p.role !== null);

export interface DeviceHelpProps {
  lessonId: string;
  participants: ParticipantSnapshot[];
  selfId: string | undefined;
  isTeacher: boolean;
  canSpeak: boolean;
  canShowVideo: boolean;
  handRaised: boolean;
  micId: string | null;
  speakerId: string | null;
  onRaiseHand: () => Promise<void>;
  restoreCamera: (participant: LocalParticipant) => Promise<unknown>;
  chooseDevice: (kind: DeviceKind, id: string | null) => void;
  openSettings: (tab: "sound" | "camera") => void;
}

/**
 * Подсказки про микрофон, камеру и звук на уроке (макет
 * docs/mockups/device-help, 2026-12-24). Матис сначала чинит сам; подсказка —
 * когда без человека не обойтись. Урок никогда не останавливается.
 */
export function DeviceHelp(props: DeviceHelpProps) {
  const { lessonId, participants, selfId, isTeacher, canSpeak, canShowVideo, micId, speakerId } = props;
  const room = useRoomContext();
  const connected = useConnectionState(room) === ConnectionState.Connected;
  const { troubles, open, tip, picking, dialog, shown } = useDeviceHelp();
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => resetDeviceHelp, []);

  /** Включить тем же путём, что и кнопки урока. */
  const enable = (kinds: readonly MediaKind[]) => {
    const { canSpeak: speak, canShowVideo: show, restoreCamera } = latest.current;
    if (kinds.includes("mic")) {
      // Слова сейчас нет: доступ вернули — и хорошо, микрофон включит кнопка.
      if (!speak) clearTrouble("mic");
      else {
        withBusyRetry(() => setOwnMicrophone(room.localParticipant, true)).then(
          () => fixed("mic", "Вас слышно"),
          (err: unknown) => reportMediaDeviceError("microphone", err),
        );
      }
    }
    if (kinds.includes("cam")) {
      if (!show) clearTrouble("cam");
      else {
        withBusyRetry(() => restoreCamera(room.localParticipant)).then(
          () => fixed("cam", "Вас видно"),
          (err: unknown) => reportMediaDeviceError("camera", err),
        );
      }
    }
  };
  const useDevice = async (kind: DeviceKind, id: string) => {
    const options = deviceOptions(await navigator.mediaDevices.enumerateDevices(), kind);
    const device = options.find((o) => o.id === id);
    await room.switchActiveDevice(kind, device?.switchId ?? id);
    latest.current.chooseDevice(kind, device?.system ? null : id);
  };
  useDeviceWatch({ canSpeak, micId, speakerId, enable, useDevice });

  // Слово вернули — «Учитель выключил микрофоны» уже неправда.
  useEffect(() => {
    const { tip: now } = useDeviceHelp.getState();
    if (now?.code === "floor" && (now.slot === "mic" ? canSpeak : canShowVideo)) hideTip("floor");
  }, [canSpeak, canShowVideo]);

  // ── Другие устройства того же рода: предлагаем, только если они есть ──
  const [spare, setSpare] = useState({ mic: false, cam: false });
  useEffect(() => {
    if (shown === 0) return;
    let stopped = false;
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((list) => {
        if (stopped) return;
        setSpare({ mic: deviceOptions(list, "audioinput").length > 1, cam: deviceOptions(list, "videoinput").length > 1 });
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, [shown]);

  // ── Микрофон занят: пробуем сами две минуты ───────────────────────────
  const micBusy = troubles.mic?.code === "busy" && !troubles.mic.gaveUp;
  useEffect(() => {
    if (!micBusy) return;
    const timers = BUSY_RETRY_MS.map((ms) =>
      setTimeout(() => {
        if (!latest.current.canSpeak || room.localParticipant.isMicrophoneEnabled) return;
        setOwnMicrophone(room.localParticipant, true).then(() => fixed("mic", "Вас слышно"), () => undefined);
      }, ms),
    );
    timers.push(setTimeout(() => raiseTrouble("mic", { code: "busy", gaveUp: true }), GIVE_UP_MS));
    return () => timers.forEach(clearTimeout);
  }, [micBusy, room]);

  // ── Учителю: что не работает. Ученику: учитель нажал «Помочь» ─────────
  const teacherIds = participants
    .filter((p) => p.connected && p.userId !== selfId && isTeacherOf(p))
    .map((p) => p.userId)
    .sort()
    .join();
  const issue = mainIssue(troubles)?.issue ?? null;
  const told = useRef(new Map<string, string | null>());
  useEffect(() => {
    const ids = teacherIds ? teacherIds.split(",") : [];
    for (const id of told.current.keys()) if (!ids.includes(id)) told.current.delete(id);
    for (const id of ids) {
      if (told.current.get(id) === issue && told.current.has(id)) continue;
      told.current.set(id, issue);
      sendDeviceState(id, issue);
    }
    if (!issue || ids.length === 0) return;
    // Учитель обновил страницу или сообщение потерялось.
    const timer = setInterval(() => ids.forEach((id) => sendDeviceState(id, issue)), REPORT_EVERY_MS);
    return () => clearInterval(timer);
  }, [issue, teacherIds]);
  useEffect(() => {
    setHelpListener((from) => {
      const teacher = latest.current.participants.find((p) => p.userId === from);
      if (!teacher || !isTeacherOf(teacher)) return;
      const main = mainIssue(useDeviceHelp.getState().troubles);
      if (main) openHint(main.slot);
    });
    return () => setHelpListener(null);
  }, []);

  // ── Окно «где включить» — отдельным куском ────────────────────────────
  const [Dialog, setDialog] = useState<AccessDialogComponent | null>(null);
  const wantDialog = dialog !== null;
  useEffect(() => {
    if (!wantDialog || Dialog) return;
    void warmChunk("src/features/room/device-help/AccessDialog.tsx")
      .then(() => import("./AccessDialog.js"))
      .then((m) => setDialog(() => m.default))
      .catch(() => openHelpDialog(null));
  }, [wantDialog, Dialog]);

  const visibleKey = open ? `${open}:${troubles[open]?.code}` : tip?.code;
  useEffect(() => {
    if (connected && visibleKey && visibleKey !== "ok") track("device_hint", { hint: visibleKey, livekitRoom: room.name || null });
  }, [connected, visibleKey, shown, room]);

  const hint = useMemo((): Hint | null => {
    const env = browserEnv();
    const pill = (label: string, onClick: () => void) => (
      <button type="button" className="dh-pill main" onClick={onClick}>
        {label}
      </button>
    );
    const pickMic = () => {
      if (canCompareMics()) return startPicking();
      foldHint();
      latest.current.openSettings("sound");
    };
    const pickCam = () => {
      foldHint();
      latest.current.openSettings("camera");
    };

    if (picking) {
      return {
        slot: "mic",
        icon: Mic,
        tone: "blue",
        title: "Скажите что-нибудь",
        text: "Подсветим микрофон, который вас слышит",
        sticky: true,
        wide: true,
        body: (
          <MicPicker
            onPick={(device) => {
              foldHint();
              void useDevice("audioinput", device.id)
                .then(() => (latest.current.canSpeak ? setOwnMicrophone(room.localParticipant, true) : undefined))
                .then(
                  () => {
                    clearTrouble("mic");
                    showTip({ code: "ok", slot: "mic", text: "Микрофон выбран" });
                  },
                  (err: unknown) => reportMediaDeviceError("microphone", err),
                );
            }}
          />
        ),
      };
    }

    const trouble = open ? troubles[open] : undefined;
    if (open && trouble) {
      const { code } = trouble;
      if (open === "snd") {
        return {
          slot: null,
          icon: VolumeX,
          tone: "blue",
          title: "Звук урока выключен",
          text: "Браузер ждёт вашего нажатия",
          sticky: true,
          actions: pill("Включить звук", () => void room.startAudio().catch(() => undefined)),
        };
      }
      if (open === "scr") {
        return {
          slot: "scr",
          icon: MonitorUp,
          tone: "red",
          title: env.os === "mac" ? "macOS не даёт показать экран" : "Система не даёт показать экран",
          text: "Нужно разрешить это браузеру один раз",
          actions: pill("Показать, где", () => {
            clearTrouble("scr");
            openHelpDialog({ reason: "system", slots: ["scr"] });
          }),
        };
      }
      const kind: MediaKind = open;
      const mic = kind === "mic";
      const icon = mic ? MicOff : VideoOff;
      if (code === "denied" || code === "dismissed" || code === "system") {
        const other = troubles[mic ? "cam" : "mic"]?.code;
        const both = code !== "system" && (other === "denied" || other === "dismissed") && canSpeak && canShowVideo;
        const kinds: MediaKind[] = both ? ["mic", "cam"] : [kind];
        const show = () => openHelpDialog({ reason: code === "system" ? "system" : "browser", slots: kinds });
        const system = code === "system";
        return {
          slot: kind,
          icon,
          tone: "red",
          title: both
            ? "Нет доступа к микрофону и камере"
            : system
              ? mic
                ? "Микрофон закрыт для браузера"
                : "Камера закрыта для браузера"
              : `Нет доступа к ${mic ? "микрофону" : "камере"}`,
          text: system ? `Это настройка ${env.phone ? "телефона" : "компьютера"}` : accessHint(code),
          actions: (
            <AccessButton
              kinds={kinds}
              failure={code}
              className="dh-pill main"
              onAsk={() => {
                if (!both) return enable(kinds);
                navigator.mediaDevices.getUserMedia({ audio: true, video: true }).then(
                  (stream) => {
                    stream.getTracks().forEach((t) => t.stop());
                    enable(kinds);
                  },
                  (err: unknown) => reportMediaDeviceError("microphone", err),
                );
              }}
              onGranted={() => enable(kinds)}
              onFailure={(err) => reportMediaDeviceError(mic ? "microphone" : "camera", err)}
              onReload={() => {
                writeRejoinState(lessonId, { mic: kinds.includes("mic") || room.localParticipant.isMicrophoneEnabled, cam: kinds.includes("cam") || room.localParticipant.isCameraEnabled });
                window.location.reload();
              }}
              onShow={show}
            />
          ),
        };
      }
      if (code === "missing" || code === "lost") {
        return {
          slot: kind,
          icon,
          tone: "red",
          title: mic ? (code === "lost" ? "Микрофон отключился" : "Микрофон не найден") : code === "lost" ? "Камера отключилась" : "Камера не найдена",
          text: mic ? "Подключите его, и он включится сам" : "Подключите её, и она включится сама",
          actions: !mic && spare.cam ? pill("Другая камера", pickCam) : undefined,
        };
      }
      if (code === "busy") {
        const gaveUp = trouble.gaveUp === true;
        return {
          slot: kind,
          icon,
          tone: "red",
          title: mic ? "Микрофон занят" : "Камера не отвечает",
          text: mic
            ? gaveUp
              ? "Закройте другой звонок или выберите другой микрофон"
              : `${env.phone ? "Закончите другой звонок" : "Закройте Zoom или другой звонок"}. Включим сами`
            : "Закройте другие видеозвонки или переподключите её. Включим сами",
          actions: mic
            ? gaveUp
              ? spare.mic
                ? pill("Выбрать микрофон", pickMic)
                : pill("Попробовать ещё раз", () => enable(["mic"]))
              : undefined
            : spare.cam
              ? pill("Другая камера", pickCam)
              : undefined,
        };
      }
      if (code === "silent") {
        return {
          slot: "mic",
          icon: Mic,
          tone: "red",
          title: "Микрофон молчит",
          text: spare.mic ? "Проверьте кнопку на наушниках или выберите другой" : "Проверьте кнопку на наушниках или переподключите его",
          actions: spare.mic ? pill("Выбрать микрофон", pickMic) : undefined,
        };
      }
      if (code === "black") {
        return {
          slot: "cam",
          icon: Video,
          tone: "red",
          title: "Камера ничего не видит",
          text: spare.cam ? "Откройте шторку или выберите другую камеру" : "Откройте шторку на камере",
          actions: spare.cam ? pill("Другая камера", pickCam) : undefined,
        };
      }
      if (code === "call") {
        return { slot: "mic", icon: Phone, tone: "blue", title: "Микрофон занял звонок", text: "Включим его, когда вы закончите" };
      }
      return {
        slot: kind,
        icon,
        tone: "red",
        title: mic ? "Не удалось включить микрофон" : "Не удалось включить камеру",
        text: "Попробуйте ещё раз",
        actions: pill("Включить", () => enable([kind])),
      };
    }

    if (!tip) return null;
    if (tip.code === "talking") {
      return {
        slot: "mic",
        icon: "voice",
        tone: "blue",
        title: "Вас не слышно",
        text: isTeacher ? "Ученики вас не слышат" : "Микрофон выключен",
        actions: pill("Включить микрофон", () => {
          hideTip();
          enable(["mic"]);
        }),
      };
    }
    if (tip.code === "floor") {
      const cam = tip.slot === "cam";
      return {
        slot: tip.slot,
        icon: cam ? VideoOff : MicOff,
        tone: "blue",
        title: cam ? "Камеру включает учитель" : "Учитель выключил микрофоны",
        text: props.handRaised ? "Рука уже поднята, учитель её видит" : cam ? "Поднимите руку, чтобы попросить" : "Поднимите руку, чтобы ответить",
        actions: props.handRaised
          ? undefined
          : pill("Поднять руку", () => void latest.current.onRaiseHand().then(() => showTip({ code: "hand-raised" }))),
      };
    }
    if (tip.code === "hand-raised") return { slot: null, icon: Hand, tone: "ok", title: "Рука поднята", text: "Учитель её видит" };
    if (tip.code === "quiet") {
      return {
        slot: "mic",
        icon: "voice",
        tone: "blue",
        title: "Вас слышно очень тихо",
        text: spare.mic ? "Сядьте ближе или выберите другой микрофон" : "Сядьте ближе к микрофону",
        actions: spare.mic ? pill("Выбрать микрофон", pickMic) : undefined,
      };
    }
    if (tip.code === "unplugged") {
      return {
        slot: "mic",
        icon: tip.headphones ? Headphones : Mic,
        tone: "blue",
        title: tip.headphones ? "Наушники отключились" : "Микрофон отключился",
        text: tip.headphones ? `Звук и микрофон теперь в ${env.phone ? "телефоне" : "компьютере"}` : tip.name ? `Теперь вас слышно через «${tip.name}»` : undefined,
      };
    }
    if (tip.code === "plugged") {
      return {
        slot: "mic",
        icon: Headphones,
        tone: "blue",
        title: "Подключены наушники",
        text: tip.name,
        actions: pill("Перейти на них", () => {
          hideTip();
          void (async () => {
            await useDevice("audiooutput", tip.outputId);
            if (tip.inputId) await useDevice("audioinput", tip.inputId);
          })().then(
            () => showTip({ code: "ok", slot: "mic", text: "Вы в наушниках" }),
            (err: unknown) => reportMediaDeviceError("microphone", err),
          );
        }),
      };
    }
    return { slot: tip.slot === "snd" ? null : tip.slot, icon: Check, tone: "ok", title: tip.text };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `enable` и `useDevice` берут свежие данные из `latest`
  }, [picking, open, troubles, tip, spare, isTeacher, canSpeak, canShowVideo, props.handRaised, lessonId, room]);

  return (
    <>
      {hint && !dialog && (connected || open === "snd") ? (
        <HintBubble
          key={shown}
          slot={hint.slot}
          icon={hint.icon}
          tone={hint.tone}
          title={hint.title}
          text={hint.text}
          actions={hint.actions}
          sticky={hint.sticky}
          wide={hint.wide}
          onFold={() => {
            // Экран показать не вышло — отметка на кнопке ни к чему: можно просто нажать ещё раз.
            if (open === "scr") clearTrouble("scr");
            foldHint();
          }}
          onClose={() => {
            if (tip?.code === "talking") talkTipClosed();
            if (open === "scr") clearTrouble("scr");
            foldHint();
          }}
        >
          {hint.body}
        </HintBubble>
      ) : null}
      {dialog && Dialog ? (
        <Dialog
          dialog={dialog}
          onClose={() => openHelpDialog(null)}
          onGranted={() => {
            openHelpDialog(null);
            enable(dialog.slots.filter((s): s is MediaKind => s !== "scr"));
          }}
        />
      ) : null}
    </>
  );
}

