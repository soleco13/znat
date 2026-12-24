import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocalParticipant, useRoomContext, VideoTrack } from "@livekit/components-react";
import { Track, type LocalParticipant } from "livekit-client";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as SliderPrimitive from "@radix-ui/react-slider";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { NoiseSuppressionMode } from "@school/shared";
import { Bell, Check, ChevronDown, LayoutGrid, Users, Video, Volume2, X, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Loader } from "@/shared/ui/loader";
import { ThemePicker } from "@/shared/ui/theme-picker";
import { parkCamera } from "./camera-open.js";
import { findDevice, useLessonDevices, type DeviceKind, type DeviceOption } from "./lesson-devices.js";
import { setLessonPrefs, useLessonPrefs } from "./lesson-prefs.js";
import { clearLostDevice, withBusyRetry } from "./local-device-recovery.js";
import { SoundCheck } from "./device-help/SoundCheck.js";
import { reportMediaDeviceError } from "./media-device-errors.js";
import {
  autoNoise,
  currentNoiseMode,
  effectiveNoise,
  setUserNoiseMode,
  strongNoiseAvailable,
  strongNoiseState,
  useNoiseVersion,
} from "./noise-suppression.js";
import { playSignalSample, playSound } from "./participant-sound.js";
import { useSelfCameraUiStore } from "./self-camera-ui-store.js";
import { useCameraPreview, useLevelMeter, useMicEcho, useMicStream } from "./settings-media.js";
import type { SettingsTab } from "./settings-tab.js";

/**
 * «Настройки урока» (макет владельца 2026-12-22, docs/mockups/lesson-settings):
 * язык кабинета методиста — синяя панель со знаком, Manrope в два тона, поля без
 * рамок. Всё применяется сразу, кнопки «Применить» нет. Показываем то, что
 * работает на самом деле: устройство читается у дорожки урока, а не из формы.
 */

export interface ClassControls {
  entryLocked: boolean;
  chatLocked: boolean;
  /** `null` — учеников в уроке нет, разрешать некому. */
  drawAll: boolean | null;
  toggleEntry: () => Promise<void>;
  toggleChat: () => Promise<void>;
  setDrawAll: (canDraw: boolean) => Promise<void>;
}

export interface LessonSettingsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  isTeacher: boolean;
  /** Режим шумоподавления школы — пока участник не выбрал своё. */
  schoolNoiseMode: NoiseSuppressionMode;
  /** Выбранные руками устройства; `null` — системное. */
  devices: Record<DeviceKind, string | null>;
  onDeviceChange: (kind: DeviceKind, id: string | null) => void;
  /** Включить камеру на уроке с параметрами урока; `null` — включать нельзя. */
  enableCamera: ((participant: LocalParticipant) => Promise<unknown>) | null;
  /** Только у ведущего урок. */
  classControls: ClassControls | null;
}

const TABS: Record<SettingsTab, { title: string; icon: LucideIcon }> = {
  sound: { title: "Звук", icon: Volume2 },
  camera: { title: "Камера", icon: Video },
  view: { title: "Вид", icon: LayoutGrid },
  signals: { title: "Сигналы", icon: Bell },
  class: { title: "Класс", icon: Users },
};

const PILL =
  "inline-flex h-12 shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-secondary px-6 text-[15px] font-semibold text-foreground transition-colors enabled:hover:bg-soft-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default aria-busy:bg-accent aria-busy:text-primary disabled:[&:not([aria-busy=true])]:opacity-50";
const LABEL = "text-sm font-semibold text-muted-foreground";

export function LessonSettingsDialog(props: LessonSettingsProps) {
  const { open, onOpenChange, onTabChange, classControls } = props;
  const tabs = (Object.keys(TABS) as SettingsTab[]).filter((t) => t !== "class" || classControls);
  const tab = tabs.includes(props.tab) ? props.tab : "sound";
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-scrim/50 data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Уведомление лежит поверх окна: нажатие на него окно не закрывает.
          onInteractOutside={(e) => {
            if (e.target instanceof Element && e.target.closest("[data-notice]")) e.preventDefault();
          }}
          // Иначе фокус (и рамка) встаёт на первый раздел, хотя окно открыли мышью.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          className="fixed inset-0 z-50 overflow-hidden bg-card outline-none duration-300 ease-ds data-[state=closed]:animate-out data-[state=open]:animate-in data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-6 motion-reduce:animate-none md:inset-0 md:m-auto md:h-[min(744px,calc(100dvh-48px))] md:w-[min(960px,calc(100vw-48px))] md:rounded-[32px] short:inset-0 short:h-full short:w-full short:rounded-none md:shadow-[0_32px_80px_-24px_rgba(16,24,40,0.45)]"
        >
          <TabsPrimitive.Root
            value={tab}
            onValueChange={(v) => onTabChange(v as SettingsTab)}
            className="flex size-full flex-col md:flex-row"
          >
            <div className="relative flex shrink-0 flex-col overflow-hidden bg-primary px-4 pb-4 pt-[max(24px,env(safe-area-inset-top))] text-white [scrollbar-width:none] short:overflow-y-auto short:pb-3 short:pl-[max(16px,env(safe-area-inset-left))] short:pt-3 md:w-[264px] md:pb-8 md:pt-10">
              <BrandMark className="pointer-events-none absolute -right-10 -top-14 size-[184px] text-white/[0.08] md:-bottom-[72px] md:-right-[72px] md:top-auto md:size-[248px]" />
              <DialogPrimitive.Title className="relative px-1 pb-5 pr-14 font-display text-[28px] font-extrabold leading-[1.05] tracking-[-0.045em] short:pb-2 short:text-[22px] md:px-4 md:pb-8 md:text-[32px]">
                Настройки <span className="text-white/60 md:block">урока</span>
              </DialogPrimitive.Title>
              <TabsPrimitive.List
                aria-label="Разделы настроек"
                className="relative -mx-4 flex overflow-x-auto px-3 [scrollbar-width:none] md:mx-0 md:flex-col md:gap-1 md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden"
              >
                {tabs.map((t) => {
                  const { title, icon: Icon } = TABS[t];
                  return (
                    <TabsPrimitive.Trigger
                      key={t}
                      value={t}
                      className="inline-flex h-11 shrink-0 items-center gap-3 rounded-full px-[11px] text-sm font-semibold text-white/[0.86] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:focus-visible:ring-primary data-[state=inactive]:hover:bg-white/[0.12] short:h-10 md:h-12 md:px-4 md:text-[15px]"
                    >
                      <Icon className="hidden size-5 md:block" aria-hidden />
                      {title}
                    </TabsPrimitive.Trigger>
                  );
                })}
              </TabsPrimitive.List>
            </div>

            <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(40px,env(safe-area-inset-bottom))] pt-7 short:pt-4 md:px-12 md:pb-12 md:pt-10">
              <Section tab="sound">
                <SoundSection {...props} />
              </Section>
              <Section tab="camera">
                <CameraSection {...props} />
              </Section>
              <Section tab="view">
                <ViewSection isTeacher={props.isTeacher} />
              </Section>
              <Section tab="signals">
                <SignalsSection isTeacher={props.isTeacher} />
              </Section>
              {classControls ? (
                <Section tab="class">
                  <ClassSection controls={classControls} />
                </Section>
              ) : null}
            </div>
          </TabsPrimitive.Root>
          <DialogPrimitive.Close
            aria-label="Закрыть настройки"
            className="absolute right-4 top-[max(16px,env(safe-area-inset-top))] flex size-11 items-center justify-center rounded-full bg-white/[0.16] text-white transition-colors hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white short:top-2 md:right-6 md:top-6 md:bg-secondary md:text-foreground md:hover:bg-soft-hover md:focus-visible:ring-ring"
          >
            <X className="size-5" aria-hidden />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Section({ tab, children }: { tab: SettingsTab; children: ReactNode }) {
  return (
    <TabsPrimitive.Content
      value={tab}
      className="flex flex-col gap-8 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-8 data-[state=inactive]:hidden"
    >
      <h3 className="font-display text-2xl font-extrabold leading-[1.1] tracking-[-0.04em] md:pr-14 md:text-[28px]">
        {TABS[tab].title}
      </h3>
      {children}
    </TabsPrimitive.Content>
  );
}

// ─── звук ───────────────────────────────────────────────────────────────

const METER_DOTS = 32;

function SoundSection({ devices, onDeviceChange, schoolNoiseMode }: LessonSettingsProps) {
  const { isMicrophoneEnabled } = useLocalParticipant();
  const lesson = useLessonDevices(devices);
  const { switching, switchTo } = useDeviceSwitch(lesson.options, onDeviceChange);
  const mic = switching.audioinput ?? lesson.current("audioinput");
  const speaker = switching.audiooutput ?? lesson.current("audiooutput");

  const { stream, error } = useMicStream(!switching.audioinput, devices.audioinput ? (mic?.id ?? null) : null);
  // Имена устройств браузер отдаёт только после разрешения — перечитываем.
  const { refresh } = lesson;
  useEffect(() => {
    if (stream) refresh();
  }, [stream, refresh]);
  const meterRef = useRef<HTMLDivElement>(null);
  useLevelMeter(meterRef, stream);
  const echo = useMicEcho(stream, playSound);
  const [testing, setTesting] = useState(false);

  return (
    <>
      <div className="flex flex-col gap-3">
        <span className={LABEL}>Микрофон</span>
        <DevicePicker label="Микрофон" tag="системный" options={lesson.options.audioinput} value={mic} onChange={(d) => void switchTo("audioinput", d)} />
        {error ? (
          <p role="status" className="text-sm font-medium text-destructive">
            {deviceProblem("audioinput", error)}
          </p>
        ) : (
          <div className="flex items-center gap-3">
            <div
              ref={meterRef}
              aria-hidden
              className="flex h-6 min-w-0 flex-1 items-center gap-1 overflow-hidden pl-1 [&>i]:h-1.5 [&>i]:max-w-1.5 [&>i]:flex-1 [&>i]:rounded-full [&>i]:bg-soft-hover max-md:[&>i:nth-child(n+19)]:hidden [&>i[data-on]]:bg-primary"
            >
              {Array.from({ length: METER_DOTS }, (_, i) => (
                <i key={i} />
              ))}
            </div>
            {typeof MediaRecorder === "undefined" ? null : (
              <button
                type="button"
                className={PILL}
                disabled={!stream || echo.state.step !== "idle"}
                aria-busy={echo.state.step !== "idle" || undefined}
                onClick={echo.start}
              >
                {echo.state.step === "recording"
                  ? `Говорите… ${echo.state.left}`
                  : echo.state.step === "playing"
                    ? "Включаем запись"
                    : "Послушать себя"}
              </button>
            )}
          </div>
        )}
        {!isMicrophoneEnabled && !error ? (
          <p className="text-sm text-muted-foreground">На уроке микрофон выключен, вас не слышат</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-3">
        <span className={LABEL}>Динамики</span>
        <div className="flex flex-wrap items-center gap-3 md:flex-nowrap">
          {/* Safari и Firefox выбор динамиков странице не дают — остаётся проверка. */}
          {lesson.options.audiooutput.length > 0 ? (
            <DevicePicker label="Динамики" tag="системные" options={lesson.options.audiooutput} value={speaker} onChange={(d) => void switchTo("audiooutput", d)} />
          ) : (
            <span className="flex-1 basis-full text-[15px] font-medium md:basis-0">Звук идёт туда, куда его выводит система</span>
          )}
          <button
            type="button"
            className={PILL}
            disabled={testing}
            aria-busy={testing || undefined}
            onClick={() => setTesting(true)}
          >
            {testing ? "Играет…" : "Проверить"}
          </button>
        </div>
        {testing ? (
          <SoundCheck
            outputs={lesson.options.audiooutput}
            currentId={speaker?.id ?? null}
            onPick={(id) => {
              const device = lesson.options.audiooutput.find((d) => d.id === id);
              return device ? switchTo("audiooutput", device) : undefined;
            }}
            onDone={() => setTesting(false)}
          />
        ) : null}
      </div>

      <NoisePicker schoolNoiseMode={schoolNoiseMode} />
    </>
  );
}

const NOISE_TITLE: Record<NoiseSuppressionMode, string> = {
  auto: "Авто",
  strong: "Сильное",
  standard: "Обычное",
  off: "Выключено",
};
/** Сколько шума остаётся на рисунке. */
const NOISE_LEFT = { strong: 0.05, standard: 0.42, off: 1 } as const;

function noiseText(mode: NoiseSuppressionMode, school: NoiseSuppressionMode): string {
  const state = strongNoiseState();
  if (mode === "off") return "Остальные слышат всё, что слышит микрофон";
  if (mode === "standard") return "Убирает ровный гул: вентилятор, кондиционер";
  if (mode === "strong") {
    if (state === "unsupported") return "В этом браузере сильного нет, работает обычное";
    if (state === "saving") return "Сильное сейчас недоступно, работает обычное";
    return effectiveNoise(school) === "strong"
      ? "Убирает стук клавиш, шаги и шум улицы"
      : "Скоро включится, пока работает обычное";
  }
  if (autoNoise() === "strong") return "Матис выбрал сильное: ваше устройство справляется";
  if (state === "unsupported") return "В этом браузере работает обычное";
  if (state === "preparing") return "Скоро включится сильное, пока работает обычное";
  return "Матис выбрал обычное: оно бережёт ваше устройство";
}

function NoisePicker({ schoolNoiseMode }: { schoolNoiseMode: NoiseSuppressionMode }) {
  useNoiseVersion();
  const mode = currentNoiseMode(schoolNoiseMode);
  const strongOk = strongNoiseAvailable();
  const left = NOISE_LEFT[mode === "auto" ? autoNoise() : mode === "strong" && !strongOk ? "standard" : mode];
  return (
    <div className="flex flex-col gap-3">
      <span className={LABEL} id="noise-label">
        Шумоподавление
      </span>
      <div className="flex flex-col gap-6 rounded-[28px] bg-secondary px-4 py-5 md:p-6">
        <NoiseWave left={left} />
        <RadioGroupPrimitive.Root
          aria-labelledby="noise-label"
          value={mode}
          onValueChange={(v) => setUserNoiseMode(v as NoiseSuppressionMode)}
          className="grid grid-cols-2 gap-1 rounded-[24px] bg-card p-1 md:grid-cols-4 md:rounded-full"
        >
          {(Object.keys(NOISE_TITLE) as NoiseSuppressionMode[]).map((m) => (
            <RadioGroupPrimitive.Item
              key={m}
              value={m}
              disabled={m === "strong" && !strongOk}
              title={m === "strong" && !strongOk ? "Недоступно на этом устройстве" : undefined}
              className="h-11 rounded-full text-sm font-semibold text-muted-foreground transition-colors enabled:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45 data-[state=checked]:bg-ink data-[state=checked]:text-white data-[state=checked]:enabled:hover:text-white md:h-10"
            >
              {NOISE_TITLE[m]}
            </RadioGroupPrimitive.Item>
          ))}
        </RadioGroupPrimitive.Root>
        <p aria-live="polite" className="min-h-6 text-center text-[15px] font-medium [text-wrap:balance]">
          {noiseText(mode, schoolNoiseMode)}
        </p>
      </div>
    </div>
  );
}

/** Рисунок, а не измерение: три слова с паузами (синее) и ровный шум (серое). */
const WORDS = [[3, 16], [21, 41], [46, 60]] as const;
const WAVE = Array.from({ length: 64 }, (_, i) => {
  const word = WORDS.find(([a, b]) => i >= a && i <= b);
  const voice = word
    ? Math.max(8, Math.sin(((i - word[0]) / (word[1] - word[0])) * Math.PI) * (42 + 24 * Math.abs(Math.sin(i * 1.7))))
    : 0;
  return { voice, noise: 20 + 16 * Math.abs(Math.sin(i * 2.3)) + 10 * Math.abs(Math.cos(i * 0.9)) };
});

function NoiseWave({ left }: { left: number }) {
  return (
    <div aria-hidden className="flex h-[88px] items-center justify-between max-md:[&>span:nth-child(even)]:hidden">
      {WAVE.map(({ voice, noise }, i) => (
        <span key={i} className="relative flex h-full w-1 items-center justify-center [&>i]:absolute [&>i]:w-1 [&>i]:rounded-full [&>i]:transition-[height] [&>i]:duration-500 [&>i]:ease-ds motion-reduce:[&>i]:transition-none">
          <i className="bg-[var(--c-draw-noise)]" style={{ height: Math.max(4, voice > 0 && left > 0.1 ? voice + noise * left * 0.5 : noise * left) }} />
          <i className="bg-primary" style={{ height: voice }} />
        </span>
      ))}
    </div>
  );
}

// ─── камера ─────────────────────────────────────────────────────────────

function CameraSection({ devices, onDeviceChange, enableCamera }: LessonSettingsProps) {
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const desiredOn = useSelfCameraUiStore((s) => s.desiredOn);
  const setDesiredOn = useSelfCameraUiStore((s) => s.setDesiredOn);
  const mirror = useLessonPrefs((s) => s.mirror);
  const selfView = useLessonPrefs((s) => s.selfView);
  const lesson = useLessonDevices(devices);
  const { switching, switchTo } = useDeviceSwitch(lesson.options, onDeviceChange);

  const publication = localParticipant.getTrackPublication(Track.Source.Camera);
  const live = isCameraEnabled && desiredOn && publication?.videoTrack ? publication : null;
  // Имя берём из списка: выбранную камеру могли отключить — тогда открываем системную.
  const wanted = devices.videoinput
    ? (lesson.options.videoinput.find((o) => o.id === devices.videoinput)?.id ?? null)
    : null;
  const preview = useCameraPreview(!lesson.noCamera && !isCameraEnabled && !desiredOn && !switching.videoinput, wanted);
  const { refresh } = lesson;
  useEffect(() => {
    if (preview.stream) refresh();
  }, [preview.stream, refresh]);

  const openedId = preview.stream?.getVideoTracks()[0]?.getSettings().deviceId;
  const camera =
    switching.videoinput ??
    (openedId ? findDevice(lesson.options.videoinput, openedId) : lesson.current("videoinput"));

  const turnOn = () => {
    if (!enableCamera) return;
    // Открытую камеру урок забирает как есть: дешёвые USB-камеры зависают,
    // если закрыть и сразу открыть (`camera-open.ts`).
    const stream = preview.take();
    if (stream) parkCamera(stream);
    setDesiredOn(true);
    clearLostDevice("camera");
    withBusyRetry(() => enableCamera(localParticipant)).catch((err: unknown) => {
      setDesiredOn(localParticipant.isCameraEnabled);
      reportMediaDeviceError("camera", err);
    });
  };
  const turnOff = () => {
    setDesiredOn(false);
    clearLostDevice("camera");
    void localParticipant.setCameraEnabled(false).catch(() => setDesiredOn(localParticipant.isCameraEnabled));
  };

  const problem = live || desiredOn ? null : preview.error;
  const loading = !problem && !live && !preview.stream;
  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="relative aspect-video overflow-hidden rounded-[24px] bg-secondary md:rounded-[28px]">
          {live ? (
            <VideoTrack
              trackRef={{ participant: localParticipant, publication: live, source: Track.Source.Camera }}
              className={cn("absolute inset-0 size-full object-cover", mirror && "-scale-x-100")}
            />
          ) : preview.stream && !problem ? (
            <StreamVideo stream={preview.stream} className={mirror ? "-scale-x-100" : undefined} />
          ) : null}
          {loading && !lesson.noCamera ? (
            <span role="status" className="absolute inset-0 flex items-center justify-center text-primary">
              <Loader className="size-7" />
              <span className="sr-only">Камера загружается</span>
            </span>
          ) : null}
          {problem || lesson.noCamera ? (
            <p role="status" className="absolute inset-0 flex items-center justify-center px-8 pb-10 text-center text-[15px] font-medium [text-wrap:balance]">
              {deviceProblem("videoinput", lesson.noCamera ? "NotFoundError" : (problem ?? ""))}
            </p>
          ) : null}
          <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-3 md:inset-x-4 md:bottom-4">
            {live || preview.stream ? (
              <span aria-live="polite" className="whitespace-nowrap rounded-full bg-[rgba(16,24,40,.72)] px-3 py-1.5 text-[13px] font-semibold text-white md:px-4 md:py-2 md:text-sm">
                {live ? "Вас видят на уроке" : "Видите только вы"}
              </span>
            ) : (
              <span />
            )}
            {enableCamera && (live || preview.stream) ? (
              <button type="button" className={cn(PILL, "h-11 bg-card px-4 md:px-5")} onClick={live ? turnOff : turnOn}>
                {live ? "Выключить" : "Показать всем"}
              </button>
            ) : null}
          </div>
        </div>
        {lesson.options.videoinput.length > 0 ? (
          <DevicePicker label="Камера" tag="системная" options={lesson.options.videoinput} value={camera} onChange={(d) => void switchTo("videoinput", d)} />
        ) : null}
        {enableCamera ? null : <p className="text-sm text-muted-foreground">На уроке камеру включает учитель</p>}
      </div>

      <div className="flex flex-col gap-5">
        <SwitchRow title="Зеркальный вид" text="Как в зеркале. Остальные видят вас без отражения" checked={mirror} onChange={(v) => setLessonPrefs({ mirror: v })} />
        <SwitchRow
          title="Показывать мне мою камеру"
          text={selfView ? "Ваша плитка видна среди остальных" : "Вы себя не видите, остальные видят"}
          checked={selfView}
          onChange={(v) => setLessonPrefs({ selfView: v })}
        />
      </div>
    </>
  );
}

function StreamVideo({ stream, className }: { stream: MediaStream; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  return <video ref={ref} muted playsInline autoPlay className={cn("absolute inset-0 size-full object-cover", className)} />;
}

function deviceProblem(kind: "audioinput" | "videoinput", name: string): string {
  const cam = kind === "videoinput";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return `Браузер не дал доступ к ${cam ? "камере" : "микрофону"}. Разрешите: значок слева от адреса сайта`;
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return cam ? "Камера не найдена. Подключите её, и она появится здесь" : "Микрофон не найден. Подключите его, и он появится здесь";
  }
  return cam ? "Камера не отвечает. Переподключите её или выберите другую" : "Микрофон не отвечает. Переподключите его или выберите другой";
}

// ─── вид ────────────────────────────────────────────────────────────────

function ViewSection({ isTeacher }: { isTeacher: boolean }) {
  const layout = useLessonPrefs((s) => s.layout);
  const hotkeys = useLessonPrefs((s) => s.hotkeys);
  const tile = "rounded-[10px] bg-[var(--c-draw)] transition-colors group-data-[state=checked]:bg-[var(--c-draw-active)]";
  const main = "rounded-[10px] bg-[var(--c-draw)] transition-colors group-data-[state=checked]:bg-primary";
  const card =
    "group rounded-[24px] bg-secondary p-4 pb-3 text-left transition-colors hover:bg-soft-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[state=checked]:bg-accent data-[state=checked]:shadow-[inset_0_0_0_2px_hsl(var(--primary))] md:rounded-[28px] md:p-5 md:pb-4";
  return (
    <>
      <div className="flex flex-col gap-3">
        <span className={LABEL} id="theme-label">
          Тема
        </span>
        <ThemePicker labelledBy="theme-label" />
      </div>
      <RadioGroupPrimitive.Root
        aria-label="Расположение камер"
        value={layout}
        onValueChange={(v) => setLessonPrefs({ layout: v === "speaker" ? "speaker" : "grid" })}
        className="grid grid-cols-2 gap-3 md:gap-4"
      >
        <RadioGroupPrimitive.Item value="grid" className={card}>
          <span aria-hidden className="grid h-[88px] grid-cols-2 grid-rows-2 gap-1.5 md:h-[120px]">
            <i className={main} />
            <i className={main} />
            <i className={main} />
            <i className={main} />
          </span>
          <span className="mt-4 block text-base font-semibold">Все одинаково</span>
        </RadioGroupPrimitive.Item>
        <RadioGroupPrimitive.Item value="speaker" className={card}>
          <span aria-hidden className="grid h-[88px] grid-cols-[1fr_28%] grid-rows-3 gap-1.5 md:h-[120px]">
            <i className={cn(main, "row-span-3")} />
            <i className={tile} />
            <i className={tile} />
            <i className={tile} />
          </span>
          <span className="mt-4 block text-base font-semibold">Крупно тот, кто говорит</span>
        </RadioGroupPrimitive.Item>
      </RadioGroupPrimitive.Root>

      <div className="hidden flex-col gap-5 md:flex">
        <SwitchRow title="Быстрые клавиши" text="Одно нажатие вместо мыши" checked={hotkeys} onChange={(v) => setLessonPrefs({ hotkeys: v })} />
        <div className={cn("flex flex-wrap gap-x-7 gap-y-3 text-[15px] font-medium transition-opacity", !hotkeys && "opacity-40")}>
          <Key letter="M">Микрофон</Key>
          <Key letter="V">Камера</Key>
          <Key letter="C">Чат</Key>
          {isTeacher ? null : <Key letter="H">Поднять руку</Key>}
        </div>
      </div>
    </>
  );
}

function Key({ letter, children }: { letter: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2.5">
      <kbd className="flex size-9 items-center justify-center rounded-[12px] bg-secondary font-display text-[15px] font-bold">{letter}</kbd>
      {children}
    </span>
  );
}

// ─── сигналы ────────────────────────────────────────────────────────────

function SignalsSection({ isTeacher }: { isTeacher: boolean }) {
  const prefs = useLessonPrefs();
  return (
    <>
      <div className="flex flex-col gap-3">
        <span className={LABEL} id="signal-volume">
          Громкость сигналов
        </span>
        <div className="flex items-center gap-5">
          <SliderPrimitive.Root
            value={[prefs.signalVolume]}
            max={100}
            step={5}
            onValueChange={([v]) => setLessonPrefs({ signalVolume: v ?? 0 })}
            className="relative flex h-8 min-w-0 flex-1 cursor-pointer touch-none select-none items-center"
          >
            <SliderPrimitive.Track className="relative h-2 w-full overflow-hidden rounded-full bg-soft-hover">
              <SliderPrimitive.Range className="absolute h-full bg-primary" />
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
              aria-labelledby="signal-volume"
              className="block size-6 rounded-full bg-white shadow-[0_2px_8px_rgba(16,24,40,.28)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </SliderPrimitive.Root>
          <button type="button" className={PILL} onClick={() => void playSignalSample()}>
            Послушать
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-5">
        <SwitchRow title="Кто-то вошёл или вышел" checked={prefs.joinSound ?? isTeacher} onChange={(v) => setLessonPrefs({ joinSound: v })} />
        <SwitchRow title="Новое сообщение в чате" checked={prefs.chatSound ?? isTeacher} onChange={(v) => setLessonPrefs({ chatSound: v })} />
        {isTeacher ? (
          <SwitchRow title="Ученик поднял руку" checked={prefs.handSound} onChange={(v) => setLessonPrefs({ handSound: v })} />
        ) : null}
      </div>
    </>
  );
}

// ─── класс ──────────────────────────────────────────────────────────────

function ClassSection({ controls }: { controls: ClassControls }) {
  return (
    <div className="flex flex-col gap-5">
      <ServerSwitchRow
        title="Свободный вход по ссылке"
        on="Ученики заходят сразу"
        off="Ученики просят войти, вы впускаете"
        value={!controls.entryLocked}
        send={controls.toggleEntry}
      />
      <ServerSwitchRow title="Чат для учеников" on="Писать могут все" off="Пишете только вы" value={!controls.chatLocked} send={controls.toggleChat} />
      <ServerSwitchRow
        title="Рисование на доске"
        on="Рисуют все"
        off={controls.drawAll === null ? "Можно разрешить, когда ученики войдут" : "Рисуют не все"}
        value={controls.drawAll ?? false}
        disabled={controls.drawAll === null}
        send={controls.setDrawAll}
      />
    </div>
  );
}

/** Столько ждём подтверждения по каналу урока, потом показываем то, что есть на самом деле. */
const CONFIRM_MS = 2_000;

/** Переключатель настройки урока: двигается сразу, правда — за сервером. */
function ServerSwitchRow({
  title,
  on,
  off,
  value,
  disabled,
  send,
}: {
  title: string;
  on: string;
  off: string;
  value: boolean;
  disabled?: boolean;
  send: (next: boolean) => Promise<void>;
}) {
  const [want, setWant] = useState<boolean | null>(null);
  useEffect(() => {
    if (want === null) return;
    if (want === value) return setWant(null);
    const timer = setTimeout(() => setWant(null), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [want, value]);
  const checked = want ?? value;
  return (
    <SwitchRow
      title={title}
      text={checked ? on : off}
      checked={checked}
      disabled={disabled}
      onChange={(next) => {
        // Прошлое нажатие ещё не подтверждено — второе ушло бы от старого значения.
        if (want !== null) return;
        setWant(next);
        void send(next);
      }}
    />
  );
}

// ─── общее ──────────────────────────────────────────────────────────────

function SwitchRow({
  title,
  text,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  text?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={cn("flex min-h-11 items-center justify-between gap-6", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
      <span className="min-w-0">
        <span className="block text-base font-semibold">{title}</span>
        {text ? <span className="mt-1 block text-sm text-muted-foreground">{text}</span> : null}
      </span>
      <SwitchPrimitive.Root
        aria-label={title}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
        className="inline-flex h-8 w-[52px] shrink-0 items-center rounded-full bg-off-strong p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary"
      >
        <SwitchPrimitive.Thumb className="block size-6 rounded-full bg-white transition-transform duration-200 ease-ds data-[state=checked]:translate-x-5 motion-reduce:transition-none" />
      </SwitchPrimitive.Root>
    </label>
  );
}

function DevicePicker({
  label,
  tag,
  options,
  value,
  onChange,
}: {
  label: string;
  tag: string;
  options: DeviceOption[];
  value: DeviceOption | null;
  onChange: (device: DeviceOption) => void;
}) {
  const system = <span className="shrink-0 text-[13px] font-medium text-muted-foreground">{tag}</span>;
  return (
    <SelectPrimitive.Root
      value={value?.id ?? ""}
      onValueChange={(id) => {
        const next = options.find((o) => o.id === id);
        if (next) onChange(next);
      }}
      disabled={options.length === 0}
    >
      <SelectPrimitive.Trigger
        aria-label={label}
        className="group flex h-14 w-full min-w-0 items-center gap-3 rounded-[20px] bg-secondary px-4 text-left text-base font-semibold transition-colors hover:bg-soft-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 data-[state=open]:bg-soft-hover md:px-5"
      >
        <span className="min-w-0 flex-1 truncate">{value?.name ?? "Не найдено"}</span>
        {value?.system ? system : null}
        <ChevronDown className="size-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" aria-hidden />
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={8}
          collisionPadding={16}
          className="z-50 max-h-[--radix-select-content-available-height] w-[--radix-select-trigger-width] overflow-hidden rounded-[24px] bg-card p-2 text-foreground shadow-[0_16px_48px_rgba(16,24,40,.2),0_0_0_1px_rgba(16,24,40,.04)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-2 motion-reduce:animate-none"
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.id}
                value={o.id}
                className="flex min-h-12 cursor-pointer select-none items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold outline-none data-[highlighted]:bg-secondary"
              >
                <span className="min-w-0 flex-1 truncate">
                  <SelectPrimitive.ItemText>{o.name}</SelectPrimitive.ItemText>
                </span>
                {o.system ? system : null}
                <SelectPrimitive.ItemIndicator>
                  <Check className="size-5 text-primary" aria-hidden />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/** Смена устройства прямо в уроке. Пока идёт — показываем новое; не вышло — вернётся то, что работает. */
function useDeviceSwitch(options: Record<DeviceKind, DeviceOption[]>, onDeviceChange: LessonSettingsProps["onDeviceChange"]) {
  const room = useRoomContext();
  const [switching, setSwitching] = useState<Partial<Record<DeviceKind, DeviceOption>>>({});
  const switchTo = async (kind: DeviceKind, device: DeviceOption) => {
    if (switching[kind] || !options[kind].includes(device)) return;
    setSwitching((s) => ({ ...s, [kind]: device }));
    try {
      await room.switchActiveDevice(kind, device.switchId);
      onDeviceChange(kind, device.system ? null : device.id);
    } catch (err) {
      if (kind !== "audiooutput") reportMediaDeviceError(kind === "audioinput" ? "microphone" : "camera", err);
    } finally {
      setSwitching((s) => ({ ...s, [kind]: undefined }));
    }
  };
  return { switching, switchTo };
}
