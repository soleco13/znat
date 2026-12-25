import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useMaybeRoomContext,
  useParticipants,
  useRoomContext,
  useTracks,
} from "@livekit/components-react";
import { AudioPresets, ConnectionState, RoomEvent, Track, VideoPreset, VideoPresets, type LocalParticipant, type RoomOptions } from "livekit-client";
import {
  BookOpen,
  MonitorUp,
  ChevronUp,
  ClipboardList,
  Gamepad2,
  Clock,
  Disc,
  Hand,
  LayoutGrid,
  Link as LinkIcon,
  Lock,
  LockOpen,
  MessageSquareOff,
  LogOut,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  MoreHorizontal,
  PenLine,
  Settings,
  SlidersHorizontal,
  Users,
  WifiOff,
  EyeOff,
  type LucideIcon,
} from "lucide-react";
import type {
  ChatMessage,
  ClientMediaSettings,
  Deck,
  DeckProgressEvent,
  JoinLessonResponse,
  LessonMode,
  LessonStage,
  LessonSummary,
  MediaConnection,
  ParticipantSnapshot,
  ServerRoomMessage,
} from "@school/shared";

import { cn } from "@/lib/utils";
import { useLockPageZoom } from "@/shared/hooks/use-lock-page-zoom";
import { ApiError, apiFetch } from "@/shared/api-client";
import { errorFields, track } from "@/shared/telemetry";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { useGuestSessionStore } from "@/features/guest/guest-session-store";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";
import { LessonMessage } from "@/shared/ui/lesson-screen";
import { NoticeBadges } from "@/shared/ui/notice-center";
import { notify, useNoticeOffset } from "@/shared/ui/notify";
import { Sheet, SheetContent, SheetTitle } from "@/shared/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { SimpleTooltip, TooltipProvider } from "@/shared/ui/tooltip";
import { listLessonActivities, showActivityToClass } from "../materials/activity-api.js";
import { ActivityStage, Board, LessonSettingsDialog, prefetchLessonStage } from "./lazy-stage.js";
import { GameBar, GameStage, GameTab } from "../games/lazy.js";
import { inGameWindow, useGameStore } from "../games/game-store.js";
import { useGuessGame } from "../games/useGuessGame.js";
import { PanelNotice, PanelShell, usePanelNotice } from "./side-panel/PanelShell.js";
import { LivePeoplePanel, PeoplePanel, type PeoplePanelProps } from "./side-panel/PeoplePanel.js";
import { assignTints } from "@/shared/ui/role-mark";
import { ChatPanel, type PendingChat } from "./side-panel/ChatPanel.js";
import { startChatFiles } from "./side-panel/chat-files.js";
import { MaterialsPanel } from "./side-panel/MaterialsPanel.js";
import { playRecordingSound } from "./recording-sound.js";
import { playLessonSignal, setSignalOutput } from "./participant-sound.js";
import { setLessonPrefs, useLessonPrefs } from "./lesson-prefs.js";
import type { DeviceKind } from "./lesson-devices.js";
import type { SettingsTab } from "./settings-tab.js";
import { SelfCameraButton } from "./CameraControls.js";
import { toScreenShareEncoding, toVideoEncoding, toVideoResolution } from "./media-quality.js";
import { DeviceCheckScreen, type DeviceCheckResult } from "./DeviceCheckScreen.js";
import { readDeviceCheckHandoff } from "./device-check-handoff.js";
import { participantsCount } from "./format.js";
import { ScreenShareAutoPip, type ScreenShareAutoPipHandle } from "./ScreenShareAutoPip.js";
import { FLOATING_SHADOW, RoomControlButton, type RoomControlVariant } from "./RoomControlButton.js";
import { useRoomIdentity } from "./use-room-identity.js";
import { useWakeLock } from "./use-wake-lock.js";
import { RoomHotkeys } from "./RoomHotkeys.js";
import { useIsNarrowViewport, useIsPhoneLandscape, useMinViewportWidth } from "./use-narrow-viewport.js";
import { KnockRequests } from "./KnockRequests.js";
import { DeviceHelp } from "./device-help/DeviceHelp.js";
import { MicPrewarm, SelfMicButton, setOwnMicrophone } from "./MicControls.js";
import { LocalDeviceRecovery } from "./local-device-recovery.js";
import { installCameraFallback, releaseParkedCamera } from "./camera-open.js";
import { MicSync } from "./MicSync.js";
import { detectDeviceProfile, deviceProfileNow, type DeviceProfile } from "./device-profile.js";
import { disposeBoardSessions } from "../canvas/board-session.js";
import { ParticipantMenu } from "./ParticipantMenu.js";
import { ApplyParticipantVolumes } from "./participant-volume.js";
import { AudioLagGuard } from "./AudioLagGuard.js";
import { TileMenuContext } from "./tile-menu-context.js";
import { OwnScreenStub, useOwnFullScreenShare } from "./OwnScreenStub.js";
import { canShareScreenHere, ScreenShareNotice, SelfScreenShareButton, useStopOwnShare } from "./ScreenShareControls.js";
import { boardLeadIds } from "./board-lead-ids.js";
import { RoomVideoGrid, SoloStage } from "./RoomVideoGrid.js";
import { ScreenShareTile } from "./ScreenShareTile.js";
import { useRoomSocket } from "./useRoomSocket.js";
import { usePresenceGrace } from "./use-presence-grace.js";
import { notifyAnnotationsUpdated } from "../materials/annotations-events.js";
import { VideoSubscriptionManager } from "./VideoSubscriptions.js";
import { Loader } from "@/shared/ui/loader";
import { BrandMark } from "@/shared/ui/brand-mark";
import { PoorLinkMediaAdapter } from "./PoorLinkMedia.js";
import { CpuLoadAdapter } from "./cpu-load.js";
import { currentTabId, renewTabId } from "./tab-id.js";
import { prepareNoise, NoiseSuppressionController, effectiveNoise, schoolNoiseMode } from "./noise-suppression.js";
import { ScreenShareStopSweep } from "./screen-share-stop.js";
import { MEDIA_CONNECT_OPTIONS, MEDIA_RECONNECT_POLICY, MediaRecovery } from "./MediaRecovery.js";
import { readJoinPath,
  clearRejoinState,
  readJoinDefaults,
  readRejoinState,
  rememberJoinPath,
  writeJoinDefaults,
  writeRejoinState,
} from "./rejoin-state.js";
import { useFreshApp } from "@/shared/app-freshness";
import { ParticipantStatsResponder } from "./participant-stats.js";
import { withExtraSessions } from "./media-sessions.js";
import { floatingCams, railLayout, useRailBox, useViewportHeight } from "./phone-landscape.js";
import { teacherOf, useSecondCameraStore } from "./second-camera.js";
import { MediaTelemetry, reportLiveKitConnectionFailed } from "./MediaTelemetry.js";
import { MediaDeviceErrorNotice } from "./media-device-errors.js";
import { STUDENT_CAMERA_CEILING } from "./cpu-load-engine.js";

// Э5.1/Э5.2 — см. подробные комментарии ниже у <LiveKitRoom>. 720p + simulcast,
// adaptiveStream/dynacast включены явно (в livekit-client по умолчанию off).
// Дефолт на время, пока `clientMediaSettings` ещё не загружены (см. `buildRoomOptions`).
const FALLBACK_ROOM_OPTIONS: RoomOptions = {
  videoCaptureDefaults: { resolution: VideoPresets.h720.resolution },
  audioCaptureDefaults: { noiseSuppression: true },
  publishDefaults: { simulcast: true },
  adaptiveStream: true,
  dynacast: true,
  reconnectPolicy: MEDIA_RECONNECT_POLICY,
};

/**
 * Параметры школы (запрос 2026-09-14 «выставить битрейт») — битрейт камеры
 * задаётся только тут: `video={...}` у `<LiveKitRoom>` (ниже) принимает
 * лишь `VideoCaptureOptions` (разрешение/устройство), не битрейт —
 * `publishDefaults.videoEncoding` в `RoomOptions` это единственное место,
 * откуда его можно применить к ПЕРВОЙ публикации камеры при входе (ручной
 * повторный тогл — `CameraControls.tsx`, туда битрейт тоже передаётся
 * отдельно). Вызывается ПОСЛЕ `if (!media) return` (см. ниже) — на этот
 * момент `clientMediaSettings` уже загружены тем же ответом `join()`, что
 * и `media`.
 *
 * Битрейт школы — только учителю. Камера ученика (360p) при входе и в
 * `MediaRecovery` брала его отсюда (по умолчанию 1700 кбит/с), а кнопкой
 * получала штатные для 360p 450 кбит/с: развернул учитель плитку — телефон
 * отдаёт ~2 Мбит/с. Голос ученика — `speech` (24 кбит/с) вместо `music`
 * (48, с RED ~80): на слабом канале его хватает.
 */
/**
 * Профиль устройства (`device-profile.ts`) — молча, при входе: H.264, если
 * его сжимает видеокарта, а VP8 — процессор; на слабом процессоре камера
 * учителя стартует с 360p (дальше её ведёт `cpu-load-engine`). Голос — с
 * приоритетом: при нехватке ресурсов браузер первой урежет картинку.
 */
function buildRoomOptions(
  settings: ClientMediaSettings | null,
  isTeacher: boolean,
  profile: DeviceProfile | null,
): RoomOptions {
  if (!settings) return FALLBACK_ROOM_OPTIONS;
  const weak = profile?.weak ?? false;
  // Учитель — 32 кбит/с (было music, 48): с RED на сервере голос учителя
  // занимал у каждого ученика ~86 кбит/с входящего канала, у Контур Толка —
  // 28 (стенд 2026-10-14). На канале ученика 0,12–0,75 Мбит/с это заметная
  // доля; Opus 32 кбит/с моно для речи на слух не отличить от 48. «Высокое
  // качество микрофона» в настройках школы по-прежнему даёт music.
  const voice = settings.micHighQuality ? AudioPresets.music : isTeacher ? TEACHER_VOICE_PRESET : AudioPresets.speech;
  return {
    videoCaptureDefaults: {
      resolution: weak ? WEAK_CAMERA_RESOLUTION : toVideoResolution(settings.cameraResolution, settings.cameraFps),
    },
    // Тот же дефолт, что ниже в `audio={...}` — нужен здесь ОТДЕЛЬНО, потому
    // что ручной повторный тогл микрофона (`MicControls.tsx`) вызывает
    // `setMicrophoneEnabled` без options и падает на этот дефолт комнаты, а
    // не на пропы первого коннекта.
    audioCaptureDefaults: {
      // Встроенный фильтр — только в режиме «обычное»; при RNNoise он выключен
      // (`noise-suppression.ts`), чтобы звук не чистился дважды.
      noiseSuppression: effectiveNoise(schoolNoiseMode(settings)) === "standard",
      channelCount: settings.micHighQuality ? 2 : undefined,
    },
    publishDefaults: {
      simulcast: true,
      videoEncoding:
        isTeacher && !weak ? toVideoEncoding(settings.cameraFps, settings.cameraBitrateKbps) : VideoPresets.h360.encoding,
      audioPreset: { ...voice, priority: "high" },
      // Нижний слой — то, что получают узкие каналы (Елена: провалы до
      // 60–140 кбит/с). Стандарт LiveKit — 180p, 160 кбит/с, 20 кадр/с; свой —
      // 100 кбит/с и 15 кадр/с (у Толка VP9 — 110). Средний (для 720p учителя) — как был.
      videoSimulcastLayers: [CAMERA_LOW_LAYER, VideoPresets.h360],
      ...(profile?.codec === "h264" ? { videoCodec: "h264" as const, backupCodec: false } : {}),
    },
    adaptiveStream: true,
    dynacast: true,
    reconnectPolicy: MEDIA_RECONNECT_POLICY,
  };
}

/** Нижний слой камеры (simulcast) для узких каналов, см. `buildRoomOptions`. */
const CAMERA_LOW_LAYER = new VideoPreset(320, 180, 100_000, 15, "medium");

/** Голос учителя без «высокого качества микрофона» (см. `buildRoomOptions`). */
const TEACHER_VOICE_PRESET = { maxBitrate: 32_000 };

installCameraFallback();

/**
 * Захват камеры ученика — 720p, как у учителя и как у Контур Толка
 * (2026-12-11: в режиме 640×360 дешёвая Windows-камера отдавала сплющенный
 * кадр). В сеть ученик всё равно отдаёт не больше 360p: потолок держит
 * `cpu-load-engine` (`STUDENT_CAMERA_CEILING`), уменьшая кадр кодировщиком.
 */
/*
 * 20 кадр/с — уже при захвате: iPhone (Safari 18) не соблюдает потолок
 * частоты в кодировщике (`maxFramerate` 20 у `h360`) и отдавал 30 кадр/с —
 * на мобильном канале 70–150 кбит/с это втрое меньше бит на кадр, каша
 * вместо лица (урок 2026-12-12, ученик 1). Задаётся при открытии камеры,
 * а не `applyConstraints` посреди урока (на iPhone тот ломал ориентацию).
 */
const STUDENT_CAPTURE_RESOLUTION = { ...VideoPresets.h720.resolution, frameRate: 20 };

/** Камера на слабом процессоре: 360p, 15 кадр/с — дальше её ведёт `cpu-load-engine`. */
const WEAK_CAMERA_RESOLUTION = { ...VideoPresets.h360.resolution, frameRate: 15 };

/** Сколько держится уведомление о новом сообщении в чате. */
const CHAT_NOTICE_MS = 5_000;

/** Ошибка действия в уроке (права, режим, чат…) — уведомлением, одна за раз. */
function showRoomError(message: string) {
  notify.error(message, { id: "room-error", level: "you" });
}

/**
 * Второстепенные данные урока (чат, презентации, задания) — с повторами: на
 * мобильной сети один оборванный запрос оставлял пустой чат или список
 * презентаций, неотличимый от «их нет». После последней неудачи — в лог.
 */
async function loadWithRetry<T>(load: () => Promise<T>, what: string, attempts = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await load();
    } catch (err) {
      // 403/404 — повтор не поможет.
      const final = i >= attempts || (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429);
      if (final) {
        track("client_error", { area: "room_load", what, ...errorFields(err) });
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 3000 * i));
    }
  }
}

/** Сколько переподключение должно длиться, чтобы показать ученику оверлей. */
const RECONNECT_OVERLAY_DELAY_MS = 20_000;

type SocketStatusLike = "connecting" | "connected" | "reconnecting" | "closed";
type DrawerMode = "tools" | "people" | "chat" | "games";

const STATUS_LABEL: Record<SocketStatusLike, string> = {
  connecting: "Подключение…",
  connected: "На связи",
  reconnecting: "Переподключение…",
  closed: "Нет связи",
};

const STATUS_TONE: Record<SocketStatusLike, string> = {
  connecting: "bg-warn-light text-warn-ink",
  connected: "bg-success-light text-success",
  reconnecting: "bg-warn-light text-warn-ink",
  closed: "bg-danger-light text-danger",
};

/** Э6.4, §5.3 ТЗ. */
/** Связь доски с боковой панелью (см. пропсы `Board`). */
type DeckRequest = { deckId: string; nonce: number; action: "show" | "remove" };
type BoardPanelLink = {
  deckRequest: DeckRequest | null;
  onDeckRequestDone: () => void;
  onImportedDecksChange: (deckIds: string[]) => void;
};

const MENU_CONTENT = "w-[280px] rounded-lg p-1.5 shadow-lg";
const MENU_ITEM = "h-9 gap-2.5 rounded-md px-2.5 text-sm [&>svg]:text-muted-foreground";
const MENU_LABEL = "px-2.5 pb-1 pt-2 text-xs font-semibold text-text-3";
/** Кнопки-иконки слева внизу: без подложки, иконка 24px — по высоте с пилюлями (48px) в центре. */
const ICON_BTN =
  "relative flex size-12 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-[rgb(var(--c-overlay)/.05)] hover:text-foreground [&_svg]:size-6";
/** Белая «парящая» подложка над фоном урока: название урока, кнопки шапки. */
const FLOATING = cn("bg-card", FLOATING_SHADOW);

type PermissionKey = "canDraw" | "canSpeak" | "canShareScreen" | "canPublishVideo";

const REMOVED_SCREEN = {
  title: "Вас удалили из урока",
  text: "Если это ошибка, напишите учителю.",
};

const UNASSIGNED_SCREEN = {
  title: "Аудитория больше не ваша",
  text: "Администратор изменил список учителей. Если это ошибка, напишите ему.",
};

const LINK_ROTATED_SCREEN = {
  title: "Ссылка изменилась",
  text: "Попросите у учителя новую.",
};

/** `relink` — поможет войти по ссылке ещё раз: под текстом кнопка «Войти». */
type BlockedScreen = { title: string; text: string; relink?: boolean };

/** Отказ во входе, который повтором не исправить, — экран вместо «Повторить». */
function blockedScreenFor(err: unknown): BlockedScreen | null {
  if (err instanceof ApiError && err.code === "guest_link_rotated") return LINK_ROTATED_SCREEN;
  // Гостевая сессия истекла — повтором не войти, нужна ссылка заново.
  if (err instanceof ApiError && err.status === 401 && err.code === "invalid_guest_session") {
    return { title: "Нужно войти заново", text: "Прошлый вход уже не действует.", relink: true };
  }
  // Несколько вкладок с аккаунта (2026-10-17): шестой вход и невидимка при открытых других.
  if (err instanceof ApiError && (err.code === "too_many_sessions" || err.code === "invisible_needs_single_session")) {
    return { title: "Урок уже открыт на других устройствах", text: err.message };
  }
  if (!(err instanceof ApiError) || err.status !== 403) return null;
  switch (err.code) {
    case "removed_from_lesson":
      return REMOVED_SCREEN;
    case "lesson_entry_locked":
      return {
        title: "Вход в урок закрыт",
        text: "Войдите ещё раз: учитель увидит запрос и сможет вас впустить.",
        relink: true,
      };
    case "lesson_full":
      return { title: "В уроке нет мест", text: "Напишите об этом учителю." };
    default:
      return null;
  }
}

export function RoomPage() {
  useLockPageZoom();
  const { id: lessonId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const identity = useRoomIdentity();
  const guestSession = useGuestSessionStore((s) => s.session);
  const isGuest = identity?.kind === "guest";

  const selfId = identity?.id;
  const [leftAsGuest, setLeftAsGuest] = useState(false);

  // Э12.7 §6.3/§6.4 — одна боковая панель (три вкладки) и что показано на
  // стейдже (плитки участников / доска). Демонстрация экрана переключает
  // стейдж сама (см. `StageContent`).
  const [drawer, setDrawer] = useState<null | DrawerMode>(null);
  const [stageView, setStageView] = useState<"people" | "board" | "activity">("people");
  // Э12 полировка: авторитетное «людям/доска» с сервера — держим отдельно от
  // `stageView`, чтобы закрытие задания знало, куда вернуться (не всегда «people»).
  const [sharedStage, setSharedStage] = useState<"people" | "board">("people");
  /** Материал, в который учитель перевёл класс; `null` — класс на доске или камерах. */
  const [sharedActivityId, setSharedActivityId] = useState<string | null>(null);
  /** Последнее известное общее состояние: снимок при переподключении меняет экран, только если класс ушёл дальше. */
  const sharedRef = useRef<{ stage: LessonStage; activityId: string | null } | null>(null);
  /**
   * Идёт демонстрация и открыт материал — что сверху. Правило: то, что
   * включили последним (урок 24.12.2026: показ включили после материала, и
   * ученики его не увидели). Участник может переключить у себя.
   */
  const [materialOverShare, setMaterialOverShare] = useState(false);
  /** То же для класса: свой выбор «К материалу» / «К демонстрации» сюда не попадает. */
  const [classMaterialOverShare, setClassMaterialOverShare] = useState(false);
  const [sharing, setSharing] = useState(false);
  const onShareStarted = useCallback((own: boolean) => {
    setClassMaterialOverShare(false);
    // Свой показ собственный материал не закрывает: ученик может показывать как раз его.
    setMaterialOverShare(own);
  }, []);
  const toggleDrawer = (mode: DrawerMode) => setDrawer((cur) => (cur === mode ? null : mode));
  // Боковая панель ↔ доска: «показать презентацию» и какие уже на холсте.
  // Очередь: «убрать» могло прийти, пока доска закрыта, и не должно потеряться из-за следующего «показать».
  const [deckRequests, setDeckRequests] = useState<DeckRequest[]>([]);
  const deckNonce = useRef(0);
  const [decksOnBoard, setDecksOnBoard] = useState<ReadonlySet<string>>(new Set());
  const panelNotice = usePanelNotice();

  const [participants, setParticipants] = useState<ParticipantSnapshot[]>([]);
  // До отрисовки: плитки, список и меню берут уже выданный цвет. Повторный вызов ничего не меняет.
  assignTints(lessonId, participants);
  const [lessonMode, setLessonMode] = useState<LessonMode>("lecture");
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  /** Отправленные, но ещё не подтверждённые сервером сообщения — видны бледными. */
  /** Свои сообщения в пути; `failed` — не ушло, ждёт «Повторить» или «Удалить». */
  const [chatPending, setChatPending] = useState<PendingChat[]>([]);
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const [chatSeen, setChatSeen] = useState(0);
  const [deckStatuses, setDeckStatuses] = useState<Record<string, DeckProgressEvent>>({});
  const [decks, setDecks] = useState<Deck[]>([]);
  const [activeActivityId, setActiveActivityId] = useState<string | null>(null);
  const [reviewSignal, setReviewSignal] = useState(0);
  const [recordingActive, setRecordingActive] = useState(false);
  const [joinFailed, setJoinFailed] = useState(false);
  /** Войти нельзя и повтор не поможет: удалили из урока, вход закрыт, урок полон. */
  const [blocked, setBlocked] = useState<BlockedScreen | null>(null);
  const [entryLocked, setEntryLocked] = useState(false);
  /** Растёт на каждый `knocks_changed` — плашка «просит войти» перечитывает список. */
  const [knockSignal, setKnockSignal] = useState(0);
  /** Учитель закрыл чат: ученики читают, но не пишут. */
  const [chatLocked, setChatLocked] = useState(false);
  /** Учитель запретил ученикам файлы: писать можно, скрепки нет. */
  const [chatFilesLocked, setChatFilesLocked] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<ParticipantSnapshot | null>(null);
  const [media, setMedia] = useState<MediaConnection | null>(null);
  const [clientMediaSettings, setClientMediaSettings] = useState<ClientMediaSettings | null>(null);
  // Профиль устройства — молча, пока человек на экране проверки устройств.
  const [deviceProfile, setDeviceProfile] = useState<DeviceProfile | null>(deviceProfileNow);
  useEffect(() => {
    void detectDeviceProfile().then((profile) => {
      setDeviceProfile(profile);
      void prepareNoise();
    });
  }, []);
  // Перезагрузка вкладки посреди урока — сразу обратно в урок, с теми же
  // устройствами и тем, что было включено (см. `rejoin-state.ts`).
  // Доска урока живёт между сменами стейджа (board-session.ts) — уничтожаем её при выходе из урока.
  useEffect(() => {
    if (!lessonId) return;
    return () => disposeBoardSessions(lessonId);
  }, [lessonId]);
  // Гость вышел — страница урока остаётся смонтированной (экран «Вы вышли»),
  // поэтому доску закрываем здесь: иначе её соединение часами
  // переподключалось к уроку, из которого он ушёл (6.12: 7 часов, 560 событий).
  // «Вернуться в урок» перезагружает страницу и создаёт доску заново.
  useEffect(() => {
    if (lessonId && leftAsGuest) disposeBoardSessions(lessonId);
  }, [lessonId, leftAsGuest]);
  // То же для удалённого из урока: экран «Вас удалили» остаётся на странице,
  // а доска переподключалась к уроку весь вечер (8.12: 1 843 раза).
  useEffect(() => {
    if (lessonId && blocked) disposeBoardSessions(lessonId);
  }, [lessonId, blocked]);
  const location = useLocation();
  // Гость уже прошёл проверку устройств на экране входа (`device-check-handoff.ts`).
  const [preChecked] = useState(() => readDeviceCheckHandoff(location.state));
  const [rejoin] = useState(() => readRejoinState(lessonId));
  // С чем входим: после F5 — как было, после проверки на экране входа — её выбор.
  const initialJoin =
    rejoin ??
    (preChecked
      ? { mic: preChecked.micEnabled, cam: preChecked.camEnabled, micId: preChecked.micChoice, camId: preChecked.camChoice, spkId: preChecked.spkDeviceId }
      : null);
  // Прошлый выбор микрофона/камеры на экране проверки — на этом устройстве.
  const [joinDefaults] = useState(readJoinDefaults);
  // Экран проверки устройств ещё впереди — можно молча обновить устаревшую
  // страницу. После F5 и после проверки на экране входа гостя — уже нельзя.
  useFreshApp(initialJoin === null);
  const [deviceCheckDone, setDeviceCheckDone] = useState(initialJoin !== null);
  const [micDeviceId, setMicDeviceId] = useState<string | null>(initialJoin?.micId ?? null);
  const [camDeviceId, setCamDeviceId] = useState<string | null>(initialJoin?.camId ?? null);
  const [spkDeviceId, setSpkDeviceId] = useState<string | null>(initialJoin?.spkId ?? null);
  const [joinMicEnabled, setJoinMicEnabled] = useState(initialJoin ? initialJoin.mic : true);
  const [joinCamEnabled, setJoinCamEnabled] = useState(initialJoin ? initialJoin.cam : true);
  /** Доступ к микрофону есть — выключенный при входе микрофон можно подключить заранее заглушённым (`MicPrewarm`). */
  const [micPermitted, setMicPermitted] = useState(preChecked ? preChecked.micGranted : joinDefaults?.micGranted === true);
  /** Админ вошёл невидимкой (2026-10-17) — так же входим и после переподключений. */
  const invisibleRef = useRef(false);
  const [lessonTitle, setLessonTitle] = useState<string | null>(null);
  const [lessonJoinPath, setLessonJoinPath] = useState<string | null>(null);
  // Э10-звук: baseline «прошлое состояние записи» на текущее подключение
  // сокета. `null` — ещё не знаем (только что подключились) — в этом
  // случае `recording_status` может быть просто синхронизацией уже идущей
  // записи для вошедшего участника, а не реальным стартом/стопом, и звук
  // играть не нужно. Сбрасывается на каждый `presence` — тот шлётся ровно
  // раз при (пере)подключении, раньше самого первого `recording_status`
  // (см. `rooms/ws.ts`).
  const recordingActivePrevRef = useRef<boolean | null>(null);
  // Авто-PiP на время демонстрации — см. `ScreenShareAutoPip`/`ScreenShareControls`.
  const pipRef = useRef<ScreenShareAutoPipHandle>(null);
  // Пользовательский баг (2026-09-14): учитель/админ перехватил лок демонстрации
  // (`rooms/service.ts#claimScreenShare`) — прежний держатель обязан сам
  // остановить СВОЙ трек (`ScreenShareControls.tsx`, эффект на этот счётчик).
  const [screenSharePreempted, setScreenSharePreempted] = useState(0);
  const selfIdRef = useRef(selfId);
  selfIdRef.current = selfId;
  // Сигналы входа/выхода — только учителю: ученику 30 сигналов о входе
  // одноклассников ни к чему (частоту ограничивает `playParticipantSound`).
  const soundsRef = useRef(false);
  /** Учитель вручную проверил ответ — плеер ученика перечитывает задание. */
  const [gradedSignal, setGradedSignal] = useState(0);
  /** Открытая панель — из обработчика канала урока (он не пересоздаётся). */
  const drawerRef = useRef<null | DrawerMode>(null);
  drawerRef.current = drawer;
  /**
   * Новое сообщение — учителю уведомлением (раньше пузырём на плитке автора):
   * сетка камер остаётся чистой. Пока чат открыт — не нужно, сообщение и так видно.
   */
  /** Одно сообщение приходит дважды (ответ на отправку и канал урока); возвращённое — на своё место. */
  const addChatMessage = useCallback((message: ChatMessage) => {
    setChat((prev) => {
      if (prev.some((m) => m.id === message.id)) return prev;
      const last = prev[prev.length - 1];
      const next = [...prev, message];
      return last && last.createdAt > message.createdAt ? next.sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : next;
    });
  }, []);

  const showChatNotice = useCallback((message: ChatMessage) => {
    if (drawerRef.current === "chat") return;
    notify(message.authorName, {
      id: `chat-${message.authorId ?? message.authorName}`,
      icon: MessageSquare,
      text: message.body || (message.file?.kind === "pdf" ? message.file.name : "Фото"),
      duration: CHAT_NOTICE_MS,
      actions: [{ label: "Ответить", onClick: () => setDrawer("chat") }],
    });
  }, []);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("sound");
  const videoLayout = useLessonPrefs((s) => s.layout);
  const hotkeysOn = useLessonPrefs((s) => s.hotkeys);
  const setVideoLayout = (layout: "grid" | "speaker") => setLessonPrefs({ layout });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isNarrowViewport = useIsNarrowViewport();
  const phoneLandscape = useIsPhoneLandscape();
  const [railEl, setRailEl] = useState<HTMLElement | null>(null);
  const railBox = useRailBox(railEl);
  const viewportH = useViewportHeight();
  const pinnedSecondId = useSecondCameraStore((st) => st.pinnedId);
  const pinSecond = useSecondCameraStore((st) => st.setPinned);
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }

  // Таймер именно ЭТОЙ сессии подключения (не `scheduledAt` урока — демо-уроки
  // датированы в прошлом), сбрасывается при переприсоединении. Сами секунды
  // тикают в `ElapsedClock`: раньше счётчик жил здесь, и вся страница урока со
  // всеми плитками перерисовывалась раз в секунду.
  const [sessionStartedAt, setSessionStartedAt] = useState(() => Date.now());
  useEffect(() => {
    if (media) setSessionStartedAt(Date.now());
  }, [media]);

  const isAdmin = identity?.role === "admin";
  // Гость с правами учителя (выдаёт администратор) ведёт урок наравне с учителем.
  const selfCohost = identity?.kind === "guest" && participants.some((p) => p.userId === selfId && p.cohost === true);
  const isTeacher = identity?.role === "teacher" || isAdmin || selfCohost;
  // Настройки комнаты — один раз на подключение (токен). `<LiveKitRoom>`
  // пересоздаёт Room при ЛЮБОЙ смене `options`: выдача гостю прав учителя
  // (2026-10-13, 13:24:17) и поздно определённый профиль устройства рвали
  // человеку звук и видео и закрывали его сессию в журнале посещений.
  // Новое качество учителя применяется со следующего входа.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const roomOptions = useMemo(() => buildRoomOptions(clientMediaSettings, isTeacher, deviceProfile), [media?.token]);
  soundsRef.current = isTeacher;

  const handleMessage = useCallback((message: ServerRoomMessage) => {
    switch (message.type) {
      case "presence":
        recordingActivePrevRef.current = null;
        // Невидимки нет в общем списке — свою запись не теряем.
        setParticipants((prev) => {
          const me = prev.find((p) => p.userId === selfIdRef.current && p.hidden);
          return me && !message.participants.some((p) => p.userId === me.userId)
            ? [...message.participants, me]
            : message.participants;
        });
        break;
      case "participant_joined":
        if (message.participant.userId !== selfIdRef.current) playLessonSignal("joined", soundsRef.current);
        setParticipants((prev) => [
          ...prev.filter((p) => p.userId !== message.participant.userId),
          message.participant,
        ]);
        break;
      case "participant_updated":
        setParticipants((prev) =>
          prev.some((p) => p.userId === message.participant.userId)
            ? prev.map((p) => (p.userId === message.participant.userId ? message.participant : p))
            : [...prev, message.participant],
        );
        break;
      case "participant_left":
        if (message.userId !== selfIdRef.current) playLessonSignal("left", soundsRef.current);
        setParticipants((prev) => prev.filter((p) => p.userId !== message.userId));
        break;
      case "participant_removed":
        if (message.userId === selfIdRef.current) {
          setBlocked(
            message.reason === "link_rotated"
              ? LINK_ROTATED_SCREEN
              : message.reason === "unassigned"
                ? UNASSIGNED_SCREEN
                : REMOVED_SCREEN,
          );
          break;
        }
        playLessonSignal("left", soundsRef.current);
        setParticipants((prev) => prev.filter((p) => p.userId !== message.userId));
        break;
      case "entry_locked":
        setEntryLocked(message.locked);
        break;
      case "knocks_changed":
        setKnockSignal((n) => n + 1);
        break;
      case "chat_locked":
        setChatLocked(message.locked);
        break;
      case "permissions_updated":
        setParticipants((prev) =>
          prev.map((p) =>
            p.userId === message.userId ? { ...p, permissions: message.permissions } : p,
          ),
        );
        break;
      case "hand_raised":
        if (message.raised && message.userId !== selfIdRef.current) playLessonSignal("hand", soundsRef.current);
        setParticipants((prev) =>
          prev.map((p) =>
            p.userId === message.userId
              ? {
                  ...p,
                  handRaised: message.raised,
                  // Старый сервер времени не присылает — порядок тогда по приходу события.
                  handRaisedAt: message.raised ? (message.raisedAt ?? p.handRaisedAt ?? new Date().toISOString()) : null,
                }
              : p,
          ),
        );
        break;
      case "microphones_muted":
        if (selfIdRef.current && message.userIds.includes(selfIdRef.current)) {
          notify("Учитель выключил ваш микрофон", { id: "room-teacher-mic", level: "you", icon: MicOff });
        }
        break;
      case "participant_pinned":
        setParticipants((prev) =>
          prev.map((p) => (p.userId === message.userId ? { ...p, pinned: message.pinned } : p)),
        );
        break;
      case "chat_message":
        // После переподключения история уже могла подтянуть это сообщение.
        addChatMessage(message.message);
        if (!message.restored && message.message.authorId && message.message.authorId !== selfIdRef.current) {
          if (soundsRef.current) showChatNotice(message.message);
          // Чат открыт и страница на виду — сообщение и так перед глазами.
          if (drawerRef.current !== "chat" || document.hidden) playLessonSignal("chat", soundsRef.current);
        }
        break;
      case "chat_deleted":
        setChat((prev) => prev.filter((m) => m.id !== message.messageId));
        break;
      case "chat_files_locked":
        setChatFilesLocked(message.locked);
        break;
      case "lesson_mode":
        setLessonMode(message.mode);
        break;
      case "deck_status":
        setDeckStatuses((prev) => ({ ...prev, [message.deck.deckId]: message.deck }));
        break;
      case "deck_deleted":
        setDeckStatuses((prev) => {
          if (!(message.deckId in prev)) return prev;
          const next = { ...prev };
          delete next[message.deckId];
          return next;
        });
        setDecks((prev) => prev.filter((d) => d.id !== message.deckId));
        break;
      case "activity_started":
        sharedRef.current = { stage: sharedRef.current?.stage ?? "people", activityId: message.activityId };
        setSharedActivityId(message.activityId);
        setActiveActivityId(message.activityId);
        // §7.3 ТЗ: выданный материал сразу выходит на стейдж (плитки — в ленту).
        setStageView("activity");
        setMaterialOverShare(true);
        setClassMaterialOverShare(true);
        break;
      case "stage_changed": {
        // У учеников открыто то, что учитель включил последним: доска и камеры
        // выводят и из материала (ответы и страница сохраняются).
        const snapshot = message.snapshot;
        const activityId = snapshot?.activityId ?? null;
        const known = sharedRef.current;
        sharedRef.current = { stage: message.stage, activityId };
        // Канал переподключился, а у класса всё то же — личный вид не трогаем.
        if (snapshot && known && known.stage === message.stage && known.activityId === activityId) break;
        setSharedStage(message.stage);
        setSharedActivityId(activityId);
        if (activityId) setActiveActivityId(activityId);
        setStageView(activityId ? "activity" : message.stage);
        setMaterialOverShare(snapshot?.overShare ?? false);
        setClassMaterialOverShare(snapshot?.overShare ?? false);
        break;
      }
      case "activity_reviewed":
        setReviewSignal((n) => n + 1);
        break;
      case "activity_graded":
        setGradedSignal((n) => n + 1);
        break;
      case "game_state":
        useGameStore.getState().apply(message.game);
        break;
      case "recording_status": {
        const prev = recordingActivePrevRef.current;
        if (prev !== null && prev !== message.active) playRecordingSound(message.active);
        recordingActivePrevRef.current = message.active;
        setRecordingActive(message.active);
        break;
      }
      case "screen_share_preempted":
        if (message.userId === selfIdRef.current) setScreenSharePreempted((n) => n + 1);
        break;
      case "annotations_updated":
        if (message.userId === selfIdRef.current) notifyAnnotationsUpdated(message.activityId);
        break;
      case "error":
        showRoomError(message.message);
        break;
    }
  }, [showChatNotice, addChatMessage]);

  // Сервер удаляет участника после ~90 с молчания (телефон заснул, сеть
  // пропала) и закрывает его сокет кодом 4003. Входим заново тем же POST
  // /join — без этого клиент бесконечно переподключался, оставаясь вне урока.
  // До первого успешного входа не дублируем штатный `attemptJoin`.
  const joinedRef = useRef(false);
  /** Участник сам вышел из урока — никаких повторных входов. */
  const leftRef = useRef(false);
  const rejoinAfterEviction = useCallback(async () => {
    if (!lessonId || !joinedRef.current || leftRef.current) return;
    await apiFetch<JoinLessonResponse>(`/lessons/${lessonId}/join`, {
      method: "POST",
      body: JSON.stringify({ invisible: invisibleRef.current, tabId: currentTabId() }),
    }).catch((err) => {
      const screen = blockedScreenFor(err);
      if (screen) setBlocked(screen);
      throw err;
    });
  }, [lessonId]);

  const status = useRoomSocket(
    lessonId ?? "",
    handleMessage,
    // Только после успешного /join: у гостя (без запроса токена) сокет
    // успевал раньше входа, сервер закрывал его 4003, а повтор делал второй
    // /join (E2E-тест 2026-10-04).
    deviceCheckDone && media !== null && !blocked && !leftAsGuest,
    isGuest ? "guest" : "staff",
    undefined,
    rejoinAfterEviction,
  );

  useGuessGame(lessonId, status === "connected", isTeacher);
  const gamePlaying = useGameStore((s) => s.game !== null && !inGameWindow(s.game));
  // Полоска хода помещается в середину шапки только на широком экране.
  const gameBarInHeader = useMinViewportWidth(1100);

  // Оверлей переподключения — только если WS уже был `connected` хотя бы
  // раз: на самом первом подключении место занимает экран загрузки.
  const everConnectedRef = useRef(false);
  // Оверлей «связь прервалась» — только при настоящем обрыве. Короткие
  // переподключения служебного канала на мобильной сети частые, видео и звук
  // под ними не прерываются — перекрывать урок из-за них не нужно.
  const [longReconnect, setLongReconnect] = useState(false);
  // Повторный вход в медиа (`MediaRecovery`): наш слот занял дубликат вкладки.
  const [mediaResumeSignal, setMediaResumeSignal] = useState(0);
  // Ученик открыл урок во второй вкладке этого же браузера: личность у вкладок
  // одна (слоты вкладок есть только у персонала), и LiveKit отключил медиа
  // здесь. Автоматический вход обратно выбивал бы вторую вкладку, та — эту, и
  // так по кругу (урок 2026-11-14: 80 с, десятки переподключений в секунду-две).
  const [mediaTakenOver, setMediaTakenOver] = useState(false);
  useEffect(() => {
    if (status !== "reconnecting") {
      setLongReconnect(false);
      return;
    }
    const timer = setTimeout(() => setLongReconnect(true), RECONNECT_OVERLAY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [status]);
  if (status === "connected") everConnectedRef.current = true;

  const attemptJoin = useCallback(() => {
    if (!lessonId) return;
    setJoinFailed(false);
    apiFetch<JoinLessonResponse>(`/lessons/${lessonId}/join`, {
      method: "POST",
      body: JSON.stringify({ invisible: invisibleRef.current, tabId: currentTabId() }),
    })
      .then((data) => {
        joinedRef.current = true;
        setParticipants(data.participants);
        setLessonMode(data.lessonMode);
        setMedia(data.media);
        setClientMediaSettings(data.clientMediaSettings);
        // Дальше экран ведёт канал урока; повторный вход вид не сбрасывает.
        if (!sharedRef.current) {
          setSharedStage(data.stage);
          setStageView(data.stage);
        }
        setEntryLocked(data.entryLocked);
        setChatLocked(data.chatLocked ?? false);
        setChatFilesLocked(data.chatFilesLocked ?? false);
      })
      .catch((err) => {
        const screen = blockedScreenFor(err);
        if (screen) setBlocked(screen);
        else setJoinFailed(true);
      });
  }, [lessonId]);

  useEffect(() => {
    if (!lessonId || !deviceCheckDone) return;
    attemptJoin();
  }, [lessonId, deviceCheckDone, attemptJoin]);

  // `onError` входит в зависимости эффекта подключения `useLiveKitRoom`:
  // новая функция на каждом рендере заново вызывала `room.connect()`. Пока
  // комната подключена, это пустой вызов, но во время переподключения LiveKit
  // (обрыв связи от ~15 с) он заменял восстановление новой сессией без
  // камеры и микрофона — ученик оставался в уроке без звука и видео
  // (E2E-тест 2026-10-04). Поэтому колбэки — только стабильные.
  const handleLiveKitError = useCallback(
    (err: Error) => reportLiveKitConnectionFailed(lessonId ?? "", err, "initial"),
    [lessonId],
  );

  // Вошли в урок (`/join` ответил). Всё второстепенное — после этого: на
  // медленной сети эти запросы делили бы канал с самим входом. Доска и
  // задания — ещё позже, после подключения медиа (`PrefetchStageWhenMediaUp`).
  const joined = media !== null;

  // История чата — при входе и после каждого переподключения соединения
  // урока: пока оно было разорвано, новые сообщения не приходили и терялись
  // молча. Сливаем по id, чтобы не сбить счётчик непрочитанных.
  const chatLoadedRef = useRef(false);
  const socketConnected = status === "connected";
  useEffect(() => {
    if (!lessonId || !joined || !socketConnected) return;
    let cancelled = false;
    const before = new Set(chatRef.current.map((m) => m.id));
    loadWithRetry(() => apiFetch<{ items: ChatMessage[] }>(`/lessons/${lessonId}/chat`), "chat")
      .then((data) => {
        if (cancelled) return;
        const fetched = [...data.items].reverse();
        if (!chatLoadedRef.current) {
          chatLoadedRef.current = true;
          setChat(fetched);
          setChatSeen(fetched.length);
          return;
        }
        setChat((prev) => {
          const known = new Set(prev.map((m) => m.id));
          const missed = fetched.filter((m) => !known.has(m.id));
          // Удалённое учителем, пока соединения не было: в свежей истории его нет.
          const alive = new Set(fetched.map((m) => m.id));
          const oldest = fetched[0]?.createdAt ?? "";
          const kept = prev.filter((m) => !before.has(m.id) || alive.has(m.id) || m.createdAt < oldest);
          if (missed.length === 0 && kept.length === prev.length) return prev;
          return [...kept, ...missed].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [lessonId, joined, socketConnected]);

  useEffect(() => {
    // Сообщение удалили — счётчик прочитанных не должен «съесть» следующее новое.
    setChatSeen((seen) => (drawer === "chat" ? chat.length : Math.min(seen, chat.length)));
  }, [drawer, chat.length]);

  // Файлы чата загружаются и при закрытой панели, до выхода из урока.
  const showPanelNotice = panelNotice.show;
  useEffect(() => {
    if (!lessonId || !joined) return;
    return startChatFiles({ lessonId, onSent: addChatMessage, onProblem: showPanelNotice });
  }, [lessonId, joined, addChatMessage, showPanelNotice]);

  useEffect(() => {
    if (!lessonId) return;
    // Гость формы `LessonSummary` не видит (§1.4 план-ТЗ) — имя урока берём
    // из гостевой сессии (загружено на экране входа / восстановлено по куке).
    if (isGuest) {
      setLessonTitle(guestSession?.lessonTitle ?? null);
      return;
    }
    loadWithRetry(() => apiFetch<LessonSummary>(`/lessons/${lessonId}`), "lesson")
      .then((l) => {
        setLessonTitle(l.title);
        setLessonJoinPath(l.joinPath);
      })
      .catch(() => undefined);
  }, [lessonId, isGuest, guestSession?.lessonTitle]);

  // В адресной строке на уроке — та же короткая ссылка, по которой входят
  // (`/<код>`), а не внутренний `/lessons/<uuid>/room` (запрос 2026-10-11).
  // Персонал знает её из карточки урока; гость — с экрана входа (state
  // навигации), карточку урока ему не отдают (§1.4 план-ТЗ). Меняем только
  // адрес в браузере: внутренний маршрут react-router остаётся прежним, F5 по
  // ссылке возвращает в урок через экран входа (`shouldRejoinViaLink`).
  const enteredViaPath = (location.state as { joinPath?: string } | null)?.joinPath ?? null;
  const displayJoinPath = lessonJoinPath ?? enteredViaPath;
  useEffect(() => {
    if (!lessonId || !displayJoinPath) return;
    rememberJoinPath(lessonId, displayJoinPath);
    if (window.location.pathname + window.location.search !== displayJoinPath) {
      // `history.state` не трогаем — в нём ключ записи react-router.
      window.history.replaceState(window.history.state, "", displayJoinPath);
    }
  }, [lessonId, displayJoinPath]);

  const copyJoinLink = useCallback(() => {
    if (!lessonJoinPath) return;
    navigator.clipboard
      .writeText(`${window.location.origin}${lessonJoinPath}`)
      .then(() => notify.success("Ссылка для учеников скопирована", { id: "room-copy-link", level: "you", duration: 4_000 }))
      .catch(() => notify.error("Не удалось скопировать ссылку", { id: "room-copy-link", level: "you" }));
  }, [lessonJoinPath]);

  const refreshDecks = useCallback(() => {
    if (!lessonId) return;
    loadWithRetry(() => apiFetch<{ decks: Deck[] }>(`/lessons/${lessonId}/decks`), "decks")
      .then((data) => setDecks(data.decks))
      .catch(() => undefined);
  }, [lessonId]);

  // Презентации — маршрут персонала; гость получал 401 на каждом входе.
  useEffect(() => {
    if (joined && (!isGuest || isTeacher)) refreshDecks();
  }, [refreshDecks, joined, isGuest, isTeacher]);

  useEffect(() => {
    if (!lessonId || !joined) return;
    loadWithRetry(() => listLessonActivities(lessonId), "activities")
      .then((data) => {
        const latest = data.items[0];
        if (!latest) return;
        setActiveActivityId((prev) => prev ?? latest.id);
      })
      .catch(() => undefined);
  }, [lessonId, joined]);

  const refetchedDecksRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const pending = Object.values(deckStatuses).filter(
      (ev) =>
        ev.status === "ready" &&
        ev.slideCount > 0 &&
        !decks.some(
          (d) => d.id === ev.deckId && (d.slides.length > 0 || d.renderMode === "pdf"),
        ) &&
        !refetchedDecksRef.current.has(ev.deckId),
    );
    if (pending.length > 0) {
      for (const ev of pending) refetchedDecksRef.current.add(ev.deckId);
      refreshDecks();
    }
  }, [deckStatuses, decks, refreshDecks]);

  const self = participants.find((p) => p.userId === selfId);
  /** Админ в уроке невидимкой: без микрофона, камеры и демонстрации. */
  const selfHidden = self?.hidden === true;

  // Камеру с экрана проверки урок не заберёт (учитель не разрешил) — закрываем
  // сразу, не дожидаясь срока.
  const cameraNotNeeded = self !== undefined && (selfHidden || !(isTeacher || self.permissions.canPublishVideo));
  useEffect(() => {
    if (cameraNotNeeded) releaseParkedCamera();
  }, [cameraNotNeeded]);

  // Учитель дал или забрал слово — ученику короткая плашка: иначе он не
  // понимает, почему микрофон вдруг стал недоступен или снова доступен.
  const selfCanSpeak = self?.permissions.canSpeak;
  const canSpeakPrevRef = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    const prev = canSpeakPrevRef.current;
    canSpeakPrevRef.current = selfCanSpeak;
    if (isTeacher || prev === undefined || selfCanSpeak === undefined || prev === selfCanSpeak) return;
    notify(selfCanSpeak ? "Учитель дал вам слово — можно включить микрофон" : "Учитель выключил ваш микрофон", {
      id: "room-teacher-mic",
      level: "you",
      icon: selfCanSpeak ? Mic : MicOff,
    });
  }, [selfCanSpeak, isTeacher]);

  // Экран не гаснет, пока участник на уроке (см. `useWakeLock`).
  useWakeLock(media !== null && !leftAsGuest && blocked === null);

  function leaveRoom() {
    if (!lessonId) return;
    // До запроса: пока /leave идёт, сервер может закрыть соединение урока, и
    // повторный вход (`rejoinAfterEviction`) не должен успеть сработать.
    leftRef.current = true;
    clearRejoinState(lessonId);
    // Не ждём ответа: на плохой связи (и в оверлее «Связь прервалась», где
    // сети нет вовсе) кнопка «Выйти» до 30 с ничего не делала. `keepalive`
    // доносит запрос и после ухода со страницы; не дошёл — сервер сам
    // уберёт участника по молчанию.
    void apiFetch(`/lessons/${lessonId}/leave`, {
      method: "POST",
      keepalive: true,
      body: JSON.stringify({ tabId: currentTabId() }),
    }).catch(() => undefined);
    if (isGuest) {
      // У гостя нет /lessons и личного кабинета — показываем экран выхода.
      // Гостевую сессию в памяти НЕ очищаем: `RequireRoomAccess` видел
      // «сессии нет», восстанавливал её по куке и пускал обратно, а
      // соединение урока под экраном выхода переподключалось и снова входило
      // в урок — ученик «возвращался» (2026-09-26). Соединение урока
      // выключается по `leftAsGuest` (см. `useRoomSocket` ниже).
      setLeftAsGuest(true);
      return;
    }
    navigate("/lessons");
  }

  // Состояния урока — уведомлениями в общей стопке справа сверху, а не
  // плашкой на стейдже, карточкой поверх сетки или оверлеем на весь экран.
  // Через несколько секунд сворачиваются в значок шапки (`NoticeBadges`) и
  // остаются там, пока состояние не пройдёт (запрос 2026-12-22: закрывали урок).
  const leaveRoomRef = useRef(leaveRoom);
  leaveRoomRef.current = leaveRoom;
  // Только WS-канал (`status`), НЕ LiveKit-медиа — оно продолжает работать,
  // урок не прерывается.
  const connectionLost = status === "reconnecting" && longReconnect && everConnectedRef.current;
  useEffect(() => {
    if (!connectionLost) return;
    notify("Связь прервалась", {
      id: "room-connection-lost",
      level: "link",
      tone: "red",
      icon: WifiOff,
      text: "Переподключаемся, выходить не нужно",
      duration: 8_000,
      badge: { label: "Связь прервалась", look: "white", text: "Нет связи" },
      actions: [{ label: "Выйти", onClick: () => leaveRoomRef.current() }],
    });
    return () => notify.dismiss("room-connection-lost");
  }, [connectionLost]);
  useEffect(() => {
    if (!joinFailed) return;
    notify.error("Не удалось войти в урок", {
      id: "room-join-failed",
      level: "link",
      text: "Проверьте соединение",
      duration: Infinity,
      actions: [{ label: "Повторить", primary: true, onClick: attemptJoin }],
    });
    return () => notify.dismiss("room-join-failed");
  }, [joinFailed, attemptJoin]);
  // Предупреждение о записи — всем, и при старте, и при входе в урок, где она уже идёт.
  useEffect(() => {
    if (!recordingActive) return;
    notify("Идёт запись урока", {
      id: "room-recording",
      icon: Disc,
      tone: "red",
      text: "Все участники об этом предупреждены",
      duration: 5_000,
      badge: { label: "Идёт запись урока", look: "white" },
    });
    return () => notify.dismiss("room-recording");
  }, [recordingActive]);
  // `attemptJoin` пересоздаётся — из-за этого карточка раскрывалась бы снова.
  const attemptJoinRef = useRef(attemptJoin);
  attemptJoinRef.current = attemptJoin;
  useEffect(() => {
    if (!selfHidden) return;
    notify("Вы в уроке невидимо", {
      id: "room-invisible",
      icon: EyeOff,
      text: "Вас никто не видит и не слышит",
      duration: 5_000,
      badge: { label: "Вы в уроке невидимо", look: "dark" },
      actions: [
        {
          label: "Стать видимым",
          primary: true,
          keepOpen: true,
          onClick: () => {
            invisibleRef.current = false;
            attemptJoinRef.current();
          },
        },
      ],
    });
    return () => notify.dismiss("room-invisible");
  }, [selfHidden]);
  // Стопка — под шапкой урока, чтобы не закрывать «Пригласить» и «Настройки».
  // Телефон горизонтально — под камерами и левее кнопок: ни то, ни другое не закрывать.
  const noticeTop = floatingCams(viewportH, 2, false).h + 8;
  useNoticeOffset(phoneLandscape ? noticeTop : 72, phoneLandscape ? noticeTop : 60, phoneLandscape ? railBox.width + 12 : undefined);

  async function toggleHand() {
    if (!lessonId || !self) return;
    const raised = !self.handRaised;
    await apiFetch(`/lessons/${lessonId}/hand-raise`, {
      method: "POST",
      body: JSON.stringify({ raised }),
    }).catch(() => showRoomError(raised ? "Не удалось поднять руку — попробуйте ещё раз" : "Не удалось опустить руку"));
  }

  /** `true` — право изменено. */
  async function togglePermission(userId: string, key: PermissionKey, value: boolean): Promise<boolean> {
    if (!lessonId) return false;
    return apiFetch(`/lessons/${lessonId}/participants/${userId}/permissions`, {
      method: "PATCH",
      body: JSON.stringify({ [key]: value }),
    }).then(
      () => true,
      (e: unknown) => {
        showRoomError(e instanceof Error ? e.message : "Не удалось изменить права");
        return false;
      },
    );
  }

  async function muteParticipant(userId: string) {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/participants/${userId}/mute`, { method: "POST" }).catch(() =>
      showRoomError("Не удалось заглушить участника"),
    );
  }

  /** Опустить руку одному ученику или всем (без `userId`). */
  async function lowerHands(userId?: string) {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/hands/lower`, {
      method: "POST",
      body: JSON.stringify(userId ? { userId } : {}),
    }).catch(() => showRoomError(userId ? "Не удалось опустить руку" : "Не удалось опустить руки"));
  }

  async function muteAll() {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/mute-all`, { method: "POST" }).catch(() =>
      showRoomError("Не удалось заглушить всех участников"),
    );
  }

  async function removeParticipant(userId: string) {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/participants/${userId}/remove`, { method: "POST" }).catch((e) =>
      showRoomError(e instanceof Error ? e.message : "Не удалось удалить участника"),
    );
  }

  async function toggleEntryLocked() {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/entry`, {
      method: "PATCH",
      body: JSON.stringify({ locked: !entryLocked }),
    }).catch(() => showRoomError(entryLocked ? "Не удалось открыть вход" : "Не удалось закрыть вход"));
  }

  async function toggleChatLocked() {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/chat-lock`, {
      method: "PATCH",
      body: JSON.stringify({ locked: !chatLocked }),
    }).catch(() => showRoomError(chatLocked ? "Не удалось открыть чат" : "Не удалось закрыть чат"));
  }

  async function setFilesLocked(locked: boolean) {
    if (!lessonId) return;
    try {
      await apiFetch(`/lessons/${lessonId}/chat-files-lock`, { method: "PATCH", body: JSON.stringify({ locked }) });
      panelNotice.show(locked ? "Ученики больше не могут отправлять файлы" : "Ученики снова могут отправлять файлы", () => void setFilesLocked(!locked));
    } catch {
      showRoomError(locked ? "Не удалось запретить файлы" : "Не удалось разрешить файлы");
    }
  }

  async function deleteChatMessage(message: ChatMessage) {
    if (!lessonId) return;
    try {
      await apiFetch(`/lessons/${lessonId}/chat/${message.id}`, { method: "DELETE" });
      setChat((prev) => prev.filter((m) => m.id !== message.id));
      panelNotice.show("Файл удалён у всех", () => {
        apiFetch(`/lessons/${lessonId}/chat/${message.id}/restore`, { method: "POST" })
          .then(() => addChatMessage(message))
          .catch(() => showRoomError("Не удалось вернуть файл"));
      });
    } catch {
      showRoomError("Не удалось удалить файл");
    }
  }

  /** Права учителя внешнему участнику — только администратор (сервер проверяет сам). */
  async function setCohost(userId: string, cohost: boolean) {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/participants/${userId}/cohost`, {
      method: "PATCH",
      body: JSON.stringify({ cohost }),
    }).catch((e) =>
      showRoomError(e instanceof Error ? e.message : cohost ? "Не удалось выдать права учителя" : "Не удалось забрать права учителя"),
    );
  }

  /** Э6.3, §5.3 ТЗ. */
  async function togglePin(userId: string, pinned: boolean) {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/participants/${userId}/pin`, {
      method: "PATCH",
      body: JSON.stringify({ pinned }),
    }).catch(() => showRoomError("Не удалось закрепить участника"));
  }

  /**
   * Э12 полировка — учитель переключает доску/плитки для всего класса разом.
   * Все, и сам учитель, получают `stage_changed` по WS.
   */
  async function changeLessonStage(stage: "people" | "board") {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/stage`, {
      method: "PATCH",
      body: JSON.stringify({ stage }),
    }).catch(() => showRoomError("Не удалось переключить стейдж"));
  }
  /** Класс в материале, а учитель закрывает доску у себя — класс из материала не выводим. */
  const closeBoard = () => {
    if (sharedActivityId) setStageView("people");
    else void changeLessonStage("people");
  };
  const toggleBoard = () => (stageView === "board" ? closeBoard() : void changeLessonStage("board"));

  /** Э3.8. */
  async function toggleDrawForAll(canDraw: boolean) {
    if (!lessonId) return;
    await apiFetch(`/lessons/${lessonId}/draw-all`, {
      method: "POST",
      body: JSON.stringify({ canDraw }),
    }).catch(() => showRoomError("Не удалось изменить право рисования"));
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!lessonId || !chatDraft.trim()) return;
    const body = chatDraft;
    setChatDraft("");
    await deliverChat(crypto.randomUUID(), body);
  }

  /**
   * Отправка (и повтор) одного сообщения. Не ушедшее остаётся в ленте с
   * «Повторить» — раньше его текст возвращался в поле ввода, и следующее
   * сообщение дописывалось к нему и уходило склеенным (UX-аудит 2026-10-13).
   * Повтор — с тем же ключом: если первый запрос на самом деле дошёл (ответ
   * потерялся), сервер вернёт его, а не создаст второе.
   */
  async function deliverChat(clientMessageId: string, body: string) {
    if (!lessonId) return;
    setChatPending((prev) =>
      prev.some((m) => m.id === clientMessageId)
        ? prev.map((m) => (m.id === clientMessageId ? { ...m, failed: false } : m))
        : [...prev, { id: clientMessageId, body, at: Date.now() }],
    );
    await apiFetch<ChatMessage>(`/lessons/${lessonId}/chat`, {
      method: "POST",
      body: JSON.stringify({ body, clientMessageId }),
    })
      .then((message) => {
        // Своё сообщение — из ответа, не дожидаясь эха по каналу урока: пока
        // тот переподключается, текст пропадал из поля и нигде не появлялся,
        // и его отправляли ещё раз.
        addChatMessage(message);
        setChatPending((prev) => prev.filter((m) => m.id !== clientMessageId));
      })
      .catch((err: unknown) => {
        setChatPending((prev) => prev.map((m) => (m.id === clientMessageId ? { ...m, failed: true } : m)));
        if (err instanceof ApiError && err.code === "chat_rate_limited") {
          showRoomError("Слишком много сообщений подряд — подождите несколько секунд");
        }
      });
  }

  // Вернуть свою камеру с теми же параметрами, что при входе: после обрыва
  // (`MediaRecovery`), после пропавшего устройства (`LocalDeviceRecovery`) и
  // при повторе, если камера на входе была занята (`MediaDeviceErrorNotice`).
  const restoreOwnCamera = (participant: LocalParticipant) =>
    isTeacher && clientMediaSettings
      ? participant.setCameraEnabled(
          true,
          {
            resolution: toVideoResolution(clientMediaSettings.cameraResolution, clientMediaSettings.cameraFps),
            deviceId: camDeviceId ?? undefined,
          },
          { videoEncoding: toVideoEncoding(clientMediaSettings.cameraFps, clientMediaSettings.cameraBitrateKbps) },
        )
      : participant.setCameraEnabled(
          true,
          {
            resolution: deviceProfileNow()?.weak
              ? WEAK_CAMERA_RESOLUTION
              : isTeacher
                ? VideoPresets.h720.resolution
                : STUDENT_CAPTURE_RESOLUTION,
            deviceId: camDeviceId ?? undefined,
          },
          { videoEncoding: isTeacher ? undefined : VideoPresets.h360.encoding },
        );

  /** Кому «Рисование на доске» разрешает разом: ученики в уроке, без соведущих (как на сервере). */
  const drawers = participants.filter((p) => p.connected && p.kind === "guest" && !p.cohost);

  const openSettings = (tab: SettingsTab = "sound") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  };
  /** Выбор в настройках: на этот урок (возврат камеры, F5) и на следующие. */
  const chooseDevice = (kind: DeviceKind, id: string | null) => {
    if (kind === "audioinput") setMicDeviceId(id);
    else if (kind === "videoinput") setCamDeviceId(id);
    else setSpkDeviceId(id);
    const patch = kind === "audioinput" ? { micId: id } : kind === "videoinput" ? { camId: id } : { spkId: id };
    writeRejoinState(lessonId, patch);
    writeJoinDefaults({ ...(readJoinDefaults() ?? { mic: joinMicEnabled, cam: joinCamEnabled }), ...patch });
  };
  const openRecording = () => setDrawer("tools");

  // Короткий разрыв канала урока у ученика не убирает его из шапки, сетки и
  // списка — см. `usePresenceGrace`.
  const presence = usePresenceGrace(participants);
  const connectedCount = presence.participants.filter((p) => p.connected).length;
  const aloneOnStage = media !== null && stageView === "people" && connectedCount <= 1;
  // Очередь рук — по времени подъёма (у записей без времени — по входу).
  const raisedHands = participants
    .filter((p) => p.handRaised && p.connected && p.userId !== selfId)
    .sort((a, b) => (a.handRaisedAt ?? a.joinedAt).localeCompare(b.handRaisedAt ?? b.joinedAt));

  // Поднятые руки — учителю одной карточкой на всех: показывается, когда руку
  // поднял кто-то новый, потом сворачивается в значок со счётчиком и ждёт
  // ответа. Раньше просьбу стирало любое следующее уведомление.
  const handsSeenRef = useRef<ReadonlySet<string>>(new Set());
  const firstHand = raisedHands[0];
  const raisedKey = raisedHands.map((p) => p.userId).join(",");
  const firstHandCanSpeak = firstHand?.permissions.canSpeak ?? false;
  useEffect(() => {
    const now = new Set(raisedKey ? raisedKey.split(",") : []);
    const fresh = [...now].some((id) => !handsSeenRef.current.has(id));
    handsSeenRef.current = now;
    if (!isTeacher || !firstHand) {
      notify.dismiss("room-hands");
      return;
    }
    const { userId, fullName } = firstHand;
    const many = now.size > 1;
    notify(many ? `Подняли руки: ${now.size}` : fullName, {
      id: "room-hands",
      level: "ask",
      tone: "blue",
      icon: Hand,
      text: many ? `Первый в очереди: ${fullName}` : firstHandCanSpeak ? "Поднимает руку, микрофон разрешён" : "Поднимает руку",
      duration: 8_000,
      badge: { label: many ? "Подняли руки" : "Поднимает руку", look: "blue", count: now.size },
      quiet: !fresh,
      actions: firstHandCanSpeak
        ? [
            { label: "Опустить руку", keepOpen: true, onClick: () => void lowerHands(userId) },
            { label: "Участники", onClick: () => setDrawer("people") },
          ]
        : [
            {
              label: "Дать слово",
              primary: true,
              keepOpen: true,
              // Ответили — просьба выполнена: рука опускается, иначе значок остался бы висеть.
              onClick: () => void togglePermission(userId, "canSpeak", true).then((ok) => (ok ? lowerHands(userId) : undefined)),
            },
          ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- реагируем только на смену очереди и права первого
  }, [raisedKey, firstHandCanSpeak, isTeacher]);
  useEffect(() => () => notify.dismiss("room-hands"), []);
  const unreadChat = drawer === "chat" ? 0 : Math.max(0, chat.length - chatSeen);
  /** Телефон: счётчик на кнопке «Ещё» — непрочитанный чат и (учителю) поднятые руки. */
  const phoneMoreBadge = unreadChat + (isTeacher ? raisedHands.length : 0);
  // Планового времени у урока по сути нет (постоянная комната) — только число участников.
  const headerMeta = participantsCount(connectedCount);
  const shareVisible =
    media !== null &&
    Boolean(lessonId) &&
    (isTeacher || Boolean(self?.permissions.canShareScreen)) &&
    clientMediaSettings?.screenShareEnabled !== false &&
    canShareScreenHere();

  // Кнопка «⋯» на плитке камеры: громкость — всем для чужих плиток,
  // управление — учителю, права учителя — админу (`ParticipantMenu`).
  const tileMenu = (p: ParticipantSnapshot) =>
    p.userId === selfId ? null : (
      <ParticipantMenu
        participant={p}
        hasMedia={media !== null}
        trigger="tile"
        manage={isTeacher && !(p.kind === "staff" && p.role === "admin" && !isAdmin)}
        showVolume
        canGrantTeacher={isAdmin}
        onTogglePermission={togglePermission}
        onMute={muteParticipant}
        onTogglePin={togglePin}
        onRemove={setRemoveTarget}
        onSetCohost={setCohost}
      />
    );

  // ── Боковая панель (макет одобрен 2026-12-11) ───────────────────────
  const boardLink: BoardPanelLink = {
    deckRequest: deckRequests[0] ?? null,
    onDeckRequestDone: () => setDeckRequests((q) => q.slice(1)),
    onImportedDecksChange: (ids) => setDecksOnBoard(new Set(ids)),
  };
  /** Открыть материал только на своём экране. */
  const openActivity = () => {
    setStageView("activity");
    setMaterialOverShare(true);
  };
  const showDeck = (deckId: string) => {
    setDeckRequests((q) => [...q, { deckId, nonce: ++deckNonce.current, action: "show" }]);
    if (stageView !== "board" || sharedActivityId) {
      setStageView("board");
      void changeLessonStage("board");
    }
  };
  // Слайды убираем из документа доски: она сама применит, как только откроется (или сразу, если открыта).
  const removeDeckFromBoard = (deckId: string) => {
    setDeckRequests((q) => [...q, { deckId, nonce: ++deckNonce.current, action: "remove" }]);
    setDecksOnBoard((s) => {
      const next = new Set(s);
      next.delete(deckId);
      return next;
    });
  };
  const studentsWithHands = raisedHands.filter((p) => !p.permissions.canSpeak);

  const peopleProps: PeoplePanelProps = {
    participants: presence.participants,
    reconnectingIds: presence.reconnectingIds,
    selfId,
    isTeacher,
    isAdmin,
    hasMedia: media !== null,
    onTogglePermission: (id, key, value) => void togglePermission(id, key, value),
    onMute: (id) => void muteParticipant(id),
    onTogglePin: (id, pinned) => void togglePin(id, pinned),
    onRemove: setRemoveTarget,
    onSetCohost: (id, cohost) => void setCohost(id, cohost),
    onLowerHand: (id) => void lowerHands(id),
    onNotice: (text) => panelNotice.show(text),
    // В «Камерах» видны все — второго окна там нет.
    cameraWindow: phoneLandscape && stageView !== "people"
      ? {
          pinnedId: pinnedSecondId,
          canPin: (p) => p.userId !== teacherOf(presence.participants.filter((x) => x.connected), selfId)?.userId,
          onPin: pinSecond,
        }
      : undefined,
  };

  const panelMenu =
    !isTeacher
      ? []
      : drawer === "people"
        ? [
            ...(media ? [{ label: "Заглушить всех", onSelect: () => { void muteAll(); panelNotice.show("Микрофоны выключены у всех"); } }] : []),
            ...(raisedHands.length > 0 ? [{ label: "Опустить все руки", onSelect: () => void lowerHands() }] : []),
          ]
        : drawer === "chat"
          ? [
              {
                label: chatLocked ? "Разрешить ученикам писать" : "Запретить ученикам писать",
                onSelect: () => {
                  void toggleChatLocked();
                  panelNotice.show(chatLocked ? "Ученики снова могут писать" : "Ученики только читают чат");
                },
              },
              {
                label: chatFilesLocked ? "Разрешить файлы ученикам" : "Запретить файлы ученикам",
                onSelect: () => void setFilesLocked(!chatFilesLocked),
              },
            ]
          : [];

  const noticeNode = (
    <PanelNotice
      notice={panelNotice.notice}
      onUndo={() => {
        panelNotice.notice?.undo?.();
        panelNotice.clear();
      }}
    />
  );

  const openActivityFromPanel = (sheet: boolean) => {
    openActivity();
    if (sheet || phoneLandscape) setDrawer(null);
  };
  const drawerBody = (sheet: boolean) => (
    <PanelShell
      tabs={[
        { key: "people", label: "Участники", badge: isTeacher && studentsWithHands.length > 0 ? studentsWithHands.length : undefined },
        { key: "chat", label: "Чат", badge: unreadChat },
        { key: "tools", label: "Материалы" },
        ...(isTeacher ? [{ key: "games" as const, label: "Игры" }] : []),
      ]}
      active={drawer ?? "people"}
      onPick={(tab) => {
        // Уведомление — о действии на прошлой вкладке; на новой оно сбивает с толку.
        if (tab !== drawer) panelNotice.clear();
        setDrawer(tab);
      }}
      menu={panelMenu}
      onClose={phoneLandscape ? () => setDrawer(null) : undefined}
      notice={drawer !== "chat" && panelNotice.notice ? <div className="shrink-0 px-3 pb-3">{noticeNode}</div> : null}
      header={
        sheet ? (
          <>
            <div className="flex shrink-0 justify-center pb-0.5 pt-2.5" aria-hidden>
              <span className="h-1 w-[38px] rounded-full bg-border" />
            </div>
            <SheetTitle className="sr-only">
              {drawer === "chat" ? "Чат" : drawer === "tools" ? "Материалы" : drawer === "games" ? "Игры" : "Участники"}
            </SheetTitle>
          </>
        ) : null
      }
    >
      {drawer === "people" ? (
        media ? <LivePeoplePanel {...peopleProps} /> : <PeoplePanel {...peopleProps} />
      ) : null}
      {drawer === "chat" ? (
        <ChatPanel
          messages={chat}
          pending={chatPending}
          selfId={selfId}
          isTeacher={isTeacher}
          locked={chatLocked}
          draft={chatDraft}
          onDraft={setChatDraft}
          onSend={sendChat}
          onRetry={(id, body) => void deliverChat(id, body)}
          onDiscard={(id) => setChatPending((prev) => prev.filter((x) => x.id !== id))}
          filesLocked={chatFilesLocked}
          onDeleteMessage={isTeacher ? (m) => void deleteChatMessage(m) : undefined}
          onProblem={panelNotice.show}
          notice={panelNotice.notice ? noticeNode : null}
        />
      ) : null}
      {drawer === "games" && isTeacher && lessonId ? (
        <GameTab
          lessonId={lessonId}
          onStarted={() => setDrawer(null)}
        />
      ) : null}
      {drawer === "tools" && lessonId ? (
        <MaterialsPanel
          lessonId={lessonId}
          isTeacher={isTeacher}
          participants={participants}
          classView={sharedActivityId ? "activity" : sharedStage}
          classSeesShare={sharing && !(sharedActivityId && classMaterialOverShare)}
          activityOpen={stageView === "activity" && (!sharing || materialOverShare)}
          onOpenActivity={() => openActivityFromPanel(sheet)}
          decks={decks}
          deckStatuses={deckStatuses}
          decksOnBoard={decksOnBoard}
          activeActivityId={activeActivityId}
          recordingActive={recordingActive}
          onRecordingActiveChange={setRecordingActive}
          onStage={(stage) => {
            if (stage === "activity") {
              openActivityFromPanel(sheet);
              if (activeActivityId) {
                showActivityToClass(activeActivityId).catch(() => showRoomError("Не удалось открыть материал ученикам"));
              }
              return;
            }
            // У себя — сразу, у всех — эхом `stage_changed`.
            setStageView(stage);
            void changeLessonStage(stage);
          }}
          onShowDeck={showDeck}
          onRemoveDeckFromBoard={removeDeckFromBoard}
          onDecksChanged={refreshDecks}
          onDrawAll={(v) => void toggleDrawForAll(v)}
          onNotice={panelNotice.show}
          onError={showRoomError}
        />
      ) : null}
    </PanelShell>
  );

  /** Связь и запись на телефоне горизонтально — шапки там нет. */
  const linkBadges = (
    <div className="flex items-center gap-1.5">
      <StatusPill status={connectionLost ? "connected" : status} compact />
      <MediaLinkPill hidden={status !== "connected"} compact />
      <NoticeBadges compact />
    </div>
  );

  // ── Стейдж ────────────────────────────────────────────────────────────
  const soloCard = aloneOnStage ? (
    <div className="solo-card flex flex-col items-start justify-center gap-3 rounded-lg border border-border bg-card p-4 shadow-xs md:gap-3.5 md:p-8">
      <span className="solo-extra hidden size-10 items-center justify-center rounded-md border border-border text-foreground md:flex">
        <Users className="size-5" aria-hidden />
      </span>
      <span className="solo-title text-base font-heavy tracking-[-.02em] md:text-xl">
        {isTeacher ? "Вы пока один в уроке" : "Вы пока одни в уроке"}
      </span>
      <span className="solo-extra hidden text-sm text-text-2 [text-wrap:pretty] md:block">
        {isTeacher
          ? "Отправьте ученикам ссылку — они войдут без установки приложений. Урок уже идёт."
          : "Урок продолжится, как только подключатся остальные. Пока можно проверить микрофон и камеру."}
      </span>
      <div className="flex flex-wrap gap-2">
        {isTeacher && lessonJoinPath ? (
          <Button onClick={copyJoinLink} aria-label="Скопировать ссылку">
            <LinkIcon aria-hidden />
            <span className="solo-label">Скопировать ссылку</span>
          </Button>
        ) : null}
        <Button variant="secondary" className="solo-secondary hidden md:inline-flex" onClick={() => openSettings()}>
          <SlidersHorizontal aria-hidden />
          Проверить устройства
        </Button>
      </div>
      {isTeacher && lessonJoinPath ? (
        <span className="solo-extra hidden max-w-full truncate text-[12.5px] text-text-3 md:block">
          {window.location.host}
          {lessonJoinPath}
        </span>
      ) : null}
    </div>
  ) : null;

  const stageArea = (
    <>
      {media ? (
        <StageContent
          view={stageView}
          activityId={activeActivityId}
          participants={presence.participants}
          reconnectingIds={presence.reconnectingIds}
          selfId={selfId}
          mode={lessonMode}
          lessonId={lessonId}
          canDraw={self?.permissions.canDraw ?? false}
          invisible={selfHidden}
          decks={decks}
          isTeacher={isTeacher}
          reviewSignal={reviewSignal}
          gradedSignal={gradedSignal}
          videoLayout={videoLayout}
          onLayoutChange={setVideoLayout}
          onShowAll={() => setDrawer("people")}
          solo={soloCard}
          onScreenShareStopped={() => pipRef.current?.close()}
          materialOverShare={materialOverShare}
          onMaterialOverShare={setMaterialOverShare}
          onSharingChange={setSharing}
          onShareStarted={onShareStarted}
          // Только у себя: класс остаётся в материале, пока учитель не
          // переключит экран («На экране у учеников», кнопка «Доска»).
          onActivityClose={() => setStageView(sharedStage)}
          onBoardClose={isTeacher ? closeBoard : undefined}
          boardLink={boardLink}
          linkBadges={linkBadges}
        />
      ) : stageView === "board" && lessonId ? (
        <div className="min-h-0 flex-1">
          <Board
            lessonId={lessonId}
            canDraw={self?.permissions.canDraw ?? false}
            decks={decks}
            teacher={isTeacher}
            keepAlive
            invisible={selfHidden}
            leadIds={boardLeadIds(participants)}
            onClose={isTeacher ? closeBoard : undefined}
            {...boardLink}
          />
        </div>
      ) : joinFailed ? (
        // «Не удалось войти» — уведомлением справа сверху (см. `room-join-failed`).
        <div className="min-h-0 flex-1" />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3.5">
          {/* `flex-wrap` вместо `grid md:grid-cols-3` — плитки сами переносятся
              на новую строку по реально доступной ширине стейджа (та сужается
              открытой боковой панелью), а не держат фиксированное число колонок
              по ширине всего вьюпорта, иначе на планшете они вылезали за край. */}
          <div className="flex w-full max-w-[644px] flex-wrap justify-center gap-2.5">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="aspect-video w-[150px] shrink-0 grow-0 rounded-2xl sm:w-[200px]" />
            ))}
          </div>
          <span className="flex items-center gap-2.5 text-sm text-text-2">
            <Loader className="size-[18px] text-primary" />
            Подключаем звук и видео…
          </span>
        </div>
      )}
    </>
  );

  // ── Меню ──────────────────────────────────────────────────────────────
  const recordingItem = (
    <DropdownMenuItem className={MENU_ITEM} onSelect={openRecording}>
      <Disc aria-hidden />
      <span className="flex-1">{recordingActive ? "Остановить запись" : "Запись урока"}</span>
      {recordingActive ? (
        <span className="inline-flex h-5 items-center rounded-full bg-danger-light px-2 text-[11.5px] font-semibold text-danger">
          идёт
        </span>
      ) : null}
    </DropdownMenuItem>
  );

  const classMenuItems = isTeacher ? (
    <>
      <DropdownMenuLabel className={cn(MENU_LABEL, "pt-2.5")}>Класс</DropdownMenuLabel>
      {media ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={muteAll}>
          <MicOff aria-hidden />
          Заглушить всех
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem className={MENU_ITEM} onSelect={() => toggleDrawForAll(true)}>
        <PenLine aria-hidden />
        Разрешить рисовать всем
      </DropdownMenuItem>
      <DropdownMenuItem className={MENU_ITEM} onSelect={toggleEntryLocked}>
        {entryLocked ? <LockOpen aria-hidden /> : <Lock aria-hidden />}
        {entryLocked ? "Открыть вход" : "Закрыть вход"}
      </DropdownMenuItem>
      <DropdownMenuItem className={MENU_ITEM} onSelect={toggleChatLocked}>
        {chatLocked ? <MessageSquare aria-hidden /> : <MessageSquareOff aria-hidden />}
        {chatLocked ? "Открыть чат" : "Закрыть чат"}
      </DropdownMenuItem>
    </>
  ) : null;

  const cameraButton = (variant: RoomControlVariant) =>
    selfHidden ? null :
    isTeacher ? (
      <SelfCameraButton
        variant={variant}
        onOpenSettings={variant === "pill" ? () => openSettings("camera") : undefined}
        maxResolution={
          deviceProfile?.weak
            ? WEAK_CAMERA_RESOLUTION
            : clientMediaSettings
              ? toVideoResolution(clientMediaSettings.cameraResolution, clientMediaSettings.cameraFps)
              : undefined
        }
        encoding={
          deviceProfile?.weak
            ? VideoPresets.h360.encoding
            : clientMediaSettings
              ? toVideoEncoding(clientMediaSettings.cameraFps, clientMediaSettings.cameraBitrateKbps)
              : undefined
        }
      />
    ) : (
      <SelfCameraButton
        variant={variant}
        onOpenSettings={variant === "pill" ? () => openSettings("camera") : undefined}
        maxResolution={deviceProfile?.weak ? WEAK_CAMERA_RESOLUTION : STUDENT_CAPTURE_RESOLUTION}
        encoding={VideoPresets.h360.encoding}
        disabled={!self?.permissions.canPublishVideo}
        disabledReason="Камеру включает учитель — поднимите руку"
      />
    );

  const micButton = (variant: RoomControlVariant) => selfHidden ? null : (
    <SelfMicButton
      variant={variant}
      onOpenSettings={variant === "pill" ? () => openSettings("sound") : undefined}
      disabled={!self?.permissions.canSpeak}
      disabledReason="Микрофон выключил учитель — поднимите руку"
    />
  );

  // Демонстрация — и на компьютере, и на телефоне/планшете, где браузер её умеет.
  const shareButton = (variant: RoomControlVariant) =>
    shareVisible && lessonId && !selfHidden ? (
      <SelfScreenShareButton
        variant={variant}
        lessonId={lessonId}
        preemptedSignal={screenSharePreempted}
        priority={isTeacher}
        encoding={
          clientMediaSettings
            ? toScreenShareEncoding(
                clientMediaSettings.screenShareResolution,
                clientMediaSettings.screenShareFps,
                clientMediaSettings.screenShareBitrateKbps,
              )
            : undefined
        }
        onScreenShareStarted={() => void pipRef.current?.open()}
        onScreenShareStopped={() => pipRef.current?.close()}
      />
    ) : null;

  const drawerIconButton = (mode: DrawerMode, label: string, Icon: LucideIcon, badge?: ReactNode) => (
    <SimpleTooltip content={mode === "chat" && hotkeysOn ? `${label} · C` : label} side="top">
      <button
        type="button"
        data-hotkey={mode === "chat" ? "C" : undefined}
        onClick={() => toggleDrawer(mode)}
        aria-pressed={drawer === mode}
        aria-label={label}
        className={cn(ICON_BTN, drawer === mode && "bg-[rgb(var(--c-overlay)/.06)] text-foreground")}
      >
        <Icon aria-hidden />
        {badge}
      </button>
    </SimpleTooltip>
  );

  // Пункты меню урока — общие для шапки телефона и колонки альбомной раскладки.
  const lessonMenuItems = (
    <>
      <DropdownMenuLabel className={MENU_LABEL}>Урок</DropdownMenuLabel>
      {!isTeacher ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => setDrawer("people")}>
          <Users aria-hidden />
          <span className="flex-1">Участники</span>
          <span className="text-xs text-text-3">{connectedCount}</span>
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem className={MENU_ITEM} onSelect={() => setDrawer("tools")}>
        <ClipboardList aria-hidden />
        Материалы урока
      </DropdownMenuItem>
      {isTeacher ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={toggleBoard}>
          <PenLine aria-hidden />
          {stageView === "board" ? "Закрыть доску" : "Открыть доску"}
        </DropdownMenuItem>
      ) : null}
      {isTeacher ? recordingItem : null}
      {isTeacher && lessonJoinPath ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={copyJoinLink}>
          <LinkIcon aria-hidden />
          Пригласить
        </DropdownMenuItem>
      ) : null}
      {media ? (
        <DropdownMenuItem className={MENU_ITEM} onSelect={() => openSettings()}>
          <Settings aria-hidden />
          Настройки
        </DropdownMenuItem>
      ) : null}
      {classMenuItems}
    </>
  );

  // ── Телефон в альбомной ориентации ───────────────────────────────────────
  // Сцена во всю высоту, кнопки колонкой справа: шапка и два ряда кнопок
  // снизу оставляли сцене треть экрана высотой 375–390 px.
  const micRail = phoneLandscape && media ? micButton("rail") : null;
  const cameraRail = phoneLandscape && media ? cameraButton("rail") : null;
  const shareRail = phoneLandscape ? shareButton("rail") : null;
  // Люди или рука, чат, меню и выход есть всегда.
  const rail = railLayout(railBox.height, 4 + [micRail, cameraRail, shareRail].filter(Boolean).length);
  const landscapeControls = phoneLandscape ? (
    <nav
      ref={setRailEl}
      aria-label="Управление уроком"
      className="phone-rail shrink-0 pb-[max(8px,env(safe-area-inset-bottom))] pl-1 pr-[max(8px,env(safe-area-inset-right))] pt-2"
      style={
        {
          "--rail-btn": `${rail.btn}px`,
          "--rail-gap": `${rail.gap}px`,
          "--rail-rows": rail.rows,
        } as React.CSSProperties
      }
    >
      {micRail}
      {cameraRail}
      {shareRail}
      {isTeacher ? (
        <RoomControlButton
          variant="rail"
          tone="action"
          active={drawer === "people"}
          activeIcon={Users}
          inactiveIcon={Users}
          activeLabel="Участники"
          inactiveLabel="Участники"
          badge={raisedHands.length || undefined}
          onToggle={() => toggleDrawer("people")}
        />
      ) : (
        <RoomControlButton
          variant="rail"
          tone="action"
          active={self?.handRaised ?? false}
          activeIcon={Hand}
          inactiveIcon={Hand}
          activeLabel="Опустить руку"
          inactiveLabel="Поднять руку"
          hotkey="H"
          onToggle={toggleHand}
        />
      )}
      <RoomControlButton
        variant="rail"
        tone="action"
        active={drawer === "chat"}
        activeIcon={MessageSquare}
        inactiveIcon={MessageSquare}
        activeLabel="Чат"
        inactiveLabel="Чат"
        hotkey="C"
        badge={unreadChat}
        onToggle={() => toggleDrawer("chat")}
      />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Меню урока"
            className="flex size-[var(--rail-btn)] shrink-0 items-center justify-center rounded-2xl border border-border bg-card text-foreground transition-colors hover:bg-surface-2 [&_svg]:size-[21px]"
          >
            <MoreHorizontal aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="left" className={cn(MENU_CONTENT, "max-h-[calc(100dvh-16px)] overflow-y-auto")}>
          {lessonMenuItems}
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        onClick={leaveRoom}
        aria-label="Выйти из урока"
        title="Выйти из урока"
        className="flex size-[var(--rail-btn)] shrink-0 items-center justify-center rounded-2xl bg-destructive text-destructive-foreground transition-colors hover:bg-destructive/90 [&_svg]:size-5"
      >
        <LogOut aria-hidden />
      </button>
    </nav>
  ) : null;

  const content = (
    <div className="room-icons relative flex h-dvh flex-col overflow-hidden bg-[var(--c-room)] text-foreground">
      {/* Ход игры: на широком экране — в свободной середине шапки, на телефоне — под ней. */}
      {phoneLandscape ? null : (
      <header className="relative hidden h-16 shrink-0 items-center gap-3 px-3.5 pt-2 md:flex">
        {gamePlaying && gameBarInHeader && lessonId ? (
          <GameBar lessonId={lessonId} selfId={selfId} className="pointer-events-none absolute inset-x-[270px] bottom-[5px] z-10" />
        ) : null}
        <div className={cn("flex min-w-0 items-center gap-3 rounded-2xl py-1.5 pl-2 pr-3", FLOATING)}>
          <BrandMark className="size-[30px] shrink-0 text-primary" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[15px] font-bold leading-tight tracking-[-.02em]">
              {lessonTitle ?? "Урок"}
            </span>
            <span className="truncate text-xs leading-tight text-muted-foreground">{headerMeta}</span>
          </span>
          {/* Долгий обрыв показывает карточка и значок «Нет связи» — вторая метка не нужна. */}
          <StatusPill status={connectionLost ? "connected" : status} />
          <MediaLinkPill hidden={status !== "connected"} />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <NoticeBadges />
          {isTeacher && lessonJoinPath ? (
            <Button
              variant="outline"
              className={cn("h-10 rounded-full border-transparent px-4 text-[13.5px] hover:bg-surface-2", FLOATING)}
              onClick={copyJoinLink}
            >
              <LinkIcon aria-hidden />
              Пригласить
            </Button>
          ) : null}
          {media ? (
            <SimpleTooltip content="Настройки" side="bottom">
              <button
                type="button"
                onClick={() => openSettings()}
                aria-label="Настройки"
                className={cn(
                  "flex size-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground",
                  FLOATING,
                )}
              >
                <Settings className="size-[18px]" aria-hidden />
              </button>
            </SimpleTooltip>
          ) : null}
        </div>
      </header>

      )}

      {/* Шапка — телефон */}
      {phoneLandscape ? null : (
      <header className="flex shrink-0 items-center gap-2 px-3 pb-2.5 pt-[max(8px,env(safe-area-inset-top))] md:hidden">
        <div className={cn("flex min-w-0 items-center gap-2 rounded-full py-1 pl-1 pr-2.5", FLOATING)}>
          <BrandMark className="size-[26px] shrink-0 text-primary" />
          <span className="min-w-0 truncate text-[13.5px] font-bold">{lessonTitle ?? "Урок"}</span>
          <StatusPill status={connectionLost ? "connected" : status} compact />
          <MediaLinkPill hidden={status !== "connected"} compact />
        </div>
        <span className="ml-auto" aria-hidden />
        <NoticeBadges compact />
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Меню урока"
              className={cn(
                "flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-2",
                FLOATING,
              )}
            >
              <MoreHorizontal className="size-[18px]" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={MENU_CONTENT}>
            {lessonMenuItems}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      )}

      {gamePlaying && lessonId && (!gameBarInHeader || phoneLandscape) ? (
        <GameBar
          lessonId={lessonId}
          selfId={selfId}
          className={phoneLandscape ? "pointer-events-none absolute inset-x-16 top-1.5 z-20" : "shrink-0 px-2 pb-2"}
        />
      ) : null}

      <div className="relative flex min-h-0 flex-1">
        {drawer && !phoneLandscape ? (
          <aside className="my-2 ml-2 hidden w-[330px] shrink-0 flex-col overflow-hidden rounded-[24px] bg-card shadow-[0_1px_3px_rgba(16,24,40,.08)] md:flex">
            {drawerBody(false)}
          </aside>
        ) : null}

        {/* `Sheet` затемняет весь экран своим оверлеем независимо от CSS-классов
            содержимого — монтируем его только на узком вьюпорте. */}
        {isNarrowViewport ? (
          <Sheet open={drawer !== null} onOpenChange={(o) => !o && setDrawer(null)}>
            <SheetContent
              side="bottom"
              aria-describedby={undefined}
              className="flex h-[min(560px,80dvh)] flex-col gap-0 rounded-t-3xl border-0 p-0 shadow-[0_-8px_24px_rgba(16,24,40,.18)] [&>button:first-of-type]:hidden"
            >
              {drawerBody(true)}
            </SheetContent>
          </Sheet>
        ) : null}

        <main
          className={cn(
            "relative flex min-h-0 min-w-0 flex-1 flex-col gap-2",
            phoneLandscape
              ? "overflow-hidden pb-[max(8px,env(safe-area-inset-bottom))] pl-[max(8px,env(safe-area-inset-left))] pr-1 pt-2"
              : "overflow-y-auto px-3 md:gap-3 md:p-3.5",
          )}
        >
          {phoneLandscape && !media ? (
            <div className="pointer-events-none absolute left-[max(12px,env(safe-area-inset-left))] top-3 z-30">{linkBadges}</div>
          ) : null}
          <TileMenuContext.Provider value={tileMenu}>{stageArea}</TileMenuContext.Provider>
          {/* Панель лежит поверх рабочей области у самых кнопок: камеры и кнопки не двигаются. */}
          {drawer && phoneLandscape ? (
            <aside
              aria-label="Боковая панель"
              className="absolute bottom-2 right-1 top-2 z-30 flex w-[min(320px,50%)] flex-col overflow-hidden rounded-[24px] bg-card shadow-[0_8px_24px_rgba(16,24,40,.18)]"
            >
              {drawerBody(false)}
            </aside>
          ) : null}
        </main>
        {landscapeControls}
      </div>

      {/* Футер — десктоп */}
      {phoneLandscape ? null : (
      <footer className="hidden h-[76px] shrink-0 items-center justify-between gap-4 px-4 md:flex">
        {/* Слева — кнопки-меню (участники/чат/материалы/⋯): были у кнопки
            «Выйти» справа, пользователь попросил поменять местами с
            таймером (2026-09-23). В отличие от таймера — навигационные,
            видны всегда, а не только от `xl`. */}
        <div className="flex min-w-[200px] shrink-0 items-center gap-1.5">
          {drawerIconButton(
            "people",
            "Участники",
            Users,
            <span className="absolute -right-px -top-px flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-card px-[5px] text-[11px] font-bold text-text-2">
              {connectedCount}
            </span>,
          )}
          {drawerIconButton(
            "chat",
            "Чат",
            MessageSquare,
            unreadChat > 0 ? (
              <span className="absolute -right-px -top-px flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-[5px] text-[11px] font-bold text-primary-foreground">
                {unreadChat}
              </span>
            ) : null,
          )}
          {drawerIconButton("tools", "Материалы урока", ClipboardList)}
          {isTeacher ? drawerIconButton("games", "Мини-игры", Gamepad2) : null}
          <DropdownMenu modal={false}>
            <SimpleTooltip content="Ещё" side="top">
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label="Ещё" className={ICON_BTN}>
                  <MoreHorizontal aria-hidden />
                </button>
              </DropdownMenuTrigger>
            </SimpleTooltip>
            <DropdownMenuContent align="start" side="top" sideOffset={10} className={MENU_CONTENT}>
              <DropdownMenuLabel className={MENU_LABEL}>Урок</DropdownMenuLabel>
              {isTeacher ? recordingItem : null}
              <DropdownMenuItem
                className={MENU_ITEM}
                onSelect={() => setVideoLayout(videoLayout === "grid" ? "speaker" : "grid")}
              >
                <LayoutGrid aria-hidden />
                Вид: {videoLayout === "grid" ? "сетка" : "докладчик"}
              </DropdownMenuItem>
              <DropdownMenuItem className={MENU_ITEM} onSelect={toggleFullscreen}>
                {isFullscreen ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
                {isFullscreen ? "Выйти из полноэкранного" : "На весь экран"}
              </DropdownMenuItem>
              {classMenuItems}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* `overflow-x-auto` — страховка: если кнопки (mic/camera/share/
            board) всё же не помещаются (очень узкий `md`-планшет), группа
            скроллится сама в своих границах вместо наезда на соседние
            секции футера, а не расползается по всей ширине без ограничений. */}
        <div className="-mx-1 -my-3 flex min-w-0 items-center gap-2.5 overflow-x-auto px-1 py-3 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
          {!isTeacher ? (
            <RoomControlButton
              variant="pill"
              tone="action"
              active={self?.handRaised ?? false}
              activeIcon={Hand}
              inactiveIcon={Hand}
              activeLabel="Опустить руку"
              inactiveLabel="Поднять руку"
              hotkey="H"
              onToggle={toggleHand}
            />
          ) : null}
          {media ? micButton("pill") : null}
          {media ? cameraButton("pill") : null}
          {shareVisible || isTeacher ? <span className="mx-0.5 h-8 w-px shrink-0 bg-border" aria-hidden /> : null}
          {shareButton("pill")}
          {isTeacher ? (
            <RoomControlButton
              variant="pill"
              tone="action"
              active={stageView === "board"}
              activeIcon={PenLine}
              inactiveIcon={PenLine}
              activeLabel="Доска"
              inactiveLabel="Доска"
              onToggle={toggleBoard}
            />
          ) : null}
        </div>

        {/* Справа — таймер (был слева, поменялся местами с кнопками-меню
            выше) и «Выйти». Таймер по-прежнему скрыт ниже `xl` — необязательная
            информация, а не навигация. */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="hidden items-center gap-2.5 xl:flex">
            <span className="inline-flex h-8 shrink-0 items-center gap-[7px] text-[12.5px] font-semibold tabular-nums text-text-2">
              <Clock className="size-3.5" aria-hidden />
              <ElapsedClock since={sessionStartedAt} />
            </span>
          </div>
          <Button
            type="button"
            variant="destructive"
            onClick={leaveRoom}
            className={cn("h-11 gap-2 rounded-full px-[18px] text-[15px] font-semibold [&_svg]:size-[19px]", FLOATING_SHADOW)}
          >
            <LogOut aria-hidden />
            Выйти
          </Button>
        </div>
      </footer>

      )}

      {/* Футер — телефон: на экране главное (микрофон, камера, выход), остальное — в «Ещё». */}
      {phoneLandscape ? null : (
      <footer className="flex shrink-0 items-center justify-center gap-2.5 px-3 pb-[max(16px,env(safe-area-inset-bottom))] pt-2.5 md:hidden">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Другие кнопки урока"
              className={cn(
                ICON_BTN,
                FLOATING,
                "rounded-2xl border border-border text-foreground hover:bg-surface-2 data-[state=open]:[&_svg]:rotate-180 [&_svg]:size-[21px] [&_svg]:transition-transform",
              )}
            >
              <ChevronUp aria-hidden />
              {phoneMoreBadge > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-none text-primary-foreground">
                  {phoneMoreBadge}
                </span>
              ) : null}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={10} className={MENU_CONTENT}>
            {shareButton("menu")}
            {isTeacher ? (
              <RoomControlButton
                variant="menu"
                tone="action"
                active={drawer === "people"}
                activeIcon={Users}
                inactiveIcon={Users}
                activeLabel="Участники"
                inactiveLabel="Участники"
                badge={raisedHands.length || undefined}
                onToggle={() => toggleDrawer("people")}
              />
            ) : (
              <RoomControlButton
                variant="menu"
                tone="action"
                active={self?.handRaised ?? false}
                activeIcon={Hand}
                inactiveIcon={Hand}
                activeLabel="Опустить руку"
                inactiveLabel="Поднять руку"
                onToggle={toggleHand}
              />
            )}
            <RoomControlButton
              variant="menu"
              tone="action"
              active={drawer === "chat"}
              activeIcon={MessageSquare}
              inactiveIcon={MessageSquare}
              activeLabel="Чат"
              inactiveLabel="Чат"
              badge={unreadChat || undefined}
              onToggle={() => toggleDrawer("chat")}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        {media ? micButton("rail") : null}
        {media ? cameraButton("rail") : null}
        <SimpleTooltip content="Выйти из урока" side="top">
          <button
            type="button"
            onClick={leaveRoom}
            aria-label="Выйти из урока"
            className={cn(
              "flex size-12 shrink-0 items-center justify-center rounded-2xl bg-destructive text-destructive-foreground transition-colors hover:bg-destructive/90 [&_svg]:size-[21px]",
              FLOATING_SHADOW,
            )}
          >
            <LogOut aria-hidden />
          </button>
        </SimpleTooltip>
      </footer>
      )}

      {media ? (
        <LessonSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          tab={settingsTab}
          onTabChange={setSettingsTab}
          isTeacher={isTeacher}
          schoolNoiseMode={schoolNoiseMode(clientMediaSettings)}
          devices={{ audioinput: micDeviceId, videoinput: camDeviceId, audiooutput: spkDeviceId }}
          onDeviceChange={chooseDevice}
          enableCamera={!selfHidden && (isTeacher || self?.permissions.canPublishVideo) ? restoreOwnCamera : null}
          classControls={
            isTeacher
              ? {
                  entryLocked,
                  chatLocked,
                  drawAll: drawers.length > 0 ? drawers.every((p) => p.permissions.canDraw) : null,
                  toggleEntry: toggleEntryLocked,
                  toggleChat: toggleChatLocked,
                  setDrawAll: toggleDrawForAll,
                }
              : null
          }
        />
      ) : null}

      <AlertDialog open={Boolean(removeTarget)} onOpenChange={(v) => !v && setRemoveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить «{removeTarget?.fullName}» из урока?</AlertDialogTitle>
            <AlertDialogDescription>
              Ученик сразу выйдет из урока и не сможет вернуться с этого устройства. Войти по ссылке
              заново под другим именем он сможет, пока вход не закрыт.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (removeTarget) void removeParticipant(removeTarget.userId);
                setRemoveTarget(null);
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {mediaTakenOver ? (
        <div className="fixed inset-0 z-50 overflow-auto" role="alertdialog" aria-label="Урок открыт в другом окне">
          <LessonMessage
            title="Урок открыт в другом окне"
            text="Здесь звук и видео выключены."
            action={{
              label: "Продолжить здесь",
              onClick: () => {
                setMediaTakenOver(false);
                setMediaResumeSignal((n) => n + 1);
              },
            }}
          />
        </div>
      ) : null}

    </div>
  );

  if (blocked) {
    const joinPath = blocked.relink && isGuest ? (enteredViaPath ?? readJoinPath(lessonId)) : null;
    return (
      <LessonMessage
        title={blocked.title}
        text={blocked.relink && !joinPath ? `${blocked.text} Откройте ссылку на урок ещё раз.` : blocked.text}
        action={joinPath ? { label: "Войти", onClick: () => window.location.assign(joinPath) } : undefined}
      />
    );
  }

  if (leftAsGuest) {
    // Гостевая сессия этого урока (кука) ещё жива: перезагрузка снова
    // проверит её на сервере (удалён, вход закрыт, ссылка сменилась —
    // покажет причину) и откроет проверку устройств. Чужой урок так не
    // открыть: доступ решает кука, а не id в адресе.
    return <LessonMessage title="Вы вышли из урока" action={{ label: "Вернуться", onClick: () => window.location.reload() }} />;
  }

  if (!deviceCheckDone) {
    return (
      <DeviceCheckScreen
        lessonTitle={lessonTitle}
        peoplePath={lessonId ? `/lessons/${lessonId}/people` : undefined}
        defaultCameraOn={joinDefaults?.cam ?? isTeacher}
        defaultMicOn={joinDefaults?.mic ?? true}
        saved={joinDefaults}
        allowInvisible={isAdmin}
        onContinue={(r: DeviceCheckResult) => {
          invisibleRef.current = r.invisible === true;
          writeJoinDefaults({
            mic: r.micToggle,
            cam: r.camToggle,
            micId: r.micChoice,
            camId: r.camChoice,
            spkId: r.spkDeviceId,
            micGranted: r.micGranted,
            camGranted: r.camGranted,
          });
          // Выбранные устройства — и для выключенных: их потом включают кнопкой в уроке.
          setMicDeviceId(r.micChoice);
          setCamDeviceId(r.camChoice);
          setMicPermitted(r.micGranted);
          setSpkDeviceId(r.spkDeviceId);
          setJoinMicEnabled(r.micEnabled);
          setJoinCamEnabled(r.camEnabled);
          writeRejoinState(lessonId, {
            mic: r.micEnabled,
            cam: r.camEnabled,
            micId: r.micChoice,
            camId: r.camChoice,
            spkId: r.spkDeviceId,
          });
          setDeviceCheckDone(true);
        }}
      />
    );
  }

  if (!media) return <TooltipProvider>{content}</TooltipProvider>;

  return (
    <TooltipProvider>
      <LiveKitRoom
        serverUrl={media.url}
        token={media.token}
        connect
        options={roomOptions}
        connectOptions={MEDIA_CONNECT_OPTIONS}
        audio={
          !selfHidden && self?.permissions.canSpeak && joinMicEnabled
            ? {
                deviceId: micDeviceId ?? undefined,
                // Параметры школы (§10.10 ТЗ) — мягкий дефолт «высокое
                // качество звука» (стерео); участник не переопределяет
                // явно, но выбор устройства (deviceId) остаётся его.
                channelCount: clientMediaSettings?.micHighQuality ? 2 : undefined,
                // Шумоподавление по силе устройства (`noise-suppression.ts`):
                // встроенный фильтр браузера — только в режиме «обычное».
                noiseSuppression: effectiveNoise(schoolNoiseMode(clientMediaSettings)) === "standard",
              }
            : false
        }
        // Э5.1/Э5.4/Э6.1 — см. историю в git; логика неизменна. joinCamEnabled —
        // Э11: с каким состоянием камеры участник нажал «Присоединиться».
        // Ученику — если учитель разрешил камеру (настройка урока): включённая
        // на экране проверки камера раньше молча оставалась выключенной.
        video={
          !selfHidden && joinCamEnabled && (isTeacher || self?.permissions.canPublishVideo)
            ? {
                // Слабое устройство (определено ещё до проверки устройств) —
                // сразу лёгкий захват: на уроке камеру не переоткрываем.
                resolution: !isTeacher
                  ? deviceProfile?.weak
                    ? WEAK_CAMERA_RESOLUTION
                    : STUDENT_CAPTURE_RESOLUTION
                  : deviceProfile?.weak
                    ? WEAK_CAMERA_RESOLUTION
                    : clientMediaSettings
                    ? toVideoResolution(clientMediaSettings.cameraResolution, clientMediaSettings.cameraFps)
                    : VideoPresets.h720.resolution,
                deviceId: camDeviceId ?? undefined,
              }
            : false
        }
        // Разрыв аудио не показываем баннером — состояние видно на самой
        // кнопке микрофона, плюс индикатор связи в шапке. Обрыв, который
        // LiveKit не пережил сам, чинит `MediaRecovery` ниже.
        onError={handleLiveKitError}
      >
        {lessonId ? <MediaTelemetry lessonId={lessonId} /> : null}
        <ParticipantStatsResponder />
        <MediaDeviceErrorNotice retryCamera={restoreOwnCamera} />
        {!selfHidden ? (
          <LocalDeviceRecovery
            restoreCamera={restoreOwnCamera}
            restoreMicrophone={(participant) =>
              // Говорить сейчас не разрешено — микрофон не возвращаем.
              self?.permissions.canSpeak ? setOwnMicrophone(participant, true) : Promise.reject(new Error("not allowed"))
            }
          />
        ) : null}
        {lessonId && self && !selfHidden ? (
          <DeviceHelp
            lessonId={lessonId}
            participants={participants}
            selfId={selfId}
            isTeacher={isTeacher}
            canSpeak={self.permissions.canSpeak}
            canShowVideo={isTeacher || self.permissions.canPublishVideo}
            handRaised={self.handRaised}
            micId={micDeviceId}
            speakerId={spkDeviceId}
            onRaiseHand={toggleHand}
            restoreCamera={restoreOwnCamera}
            chooseDevice={chooseDevice}
            openSettings={openSettings}
          />
        ) : null}
        <RoomHotkeys />
        <ApplyDeviceChoice micId={micDeviceId} camId={camDeviceId} speakerId={spkDeviceId} />
        <ApplyParticipantVolumes />
        <AudioLagGuard />
        <MicSync enabled={self?.permissions.canSpeak ?? false} />
        <MicPrewarm
          enabled={(self?.permissions.canSpeak ?? false) && !joinMicEnabled && micPermitted}
          deviceId={micDeviceId}
        />
        <VideoSubscriptionManager participants={participants} mode={lessonMode} />
        <PoorLinkMediaAdapter />
        <CpuLoadAdapter cameraCeiling={isTeacher ? null : STUDENT_CAMERA_CEILING} />
        <NoiseSuppressionController schoolMode={schoolNoiseMode(clientMediaSettings)} />
        <ScreenShareStopSweep />
        <PrefetchStageWhenMediaUp />
        {lessonId && !selfHidden ? (
          <MediaRecovery
            lessonId={lessonId}
            restoreCamera={restoreOwnCamera}
            onRejoined={(data) => setParticipants(data.participants)}
            onBlocked={(err) => {
              const screen = blockedScreenFor(err);
              if (screen) setBlocked(screen);
              return screen !== null;
            }}
            onTakenOver={() => {
              if (isGuest) {
                setMediaTakenOver(true);
                return;
              }
              // Наш слот занял дубликат этой вкладки — входим своим слотом.
              renewTabId();
              setMediaResumeSignal((n) => n + 1);
            }}
            resumeSignal={mediaResumeSignal}
            initialWanted={rejoin ? { camera: rejoin.cam, microphone: rejoin.mic } : undefined}
            onWantedChange={(w) => {
              writeRejoinState(lessonId, { cam: w.camera, mic: w.microphone });
              // `audio`/`video` у `<LiveKitRoom>` применяются при каждом новом
              // подключении (вход заново в `MediaRecovery`, «Продолжить
              // здесь»). С выбором экрана проверки там выключенный за урок
              // микрофон или камера включались сами.
              setJoinMicEnabled(w.microphone);
              setJoinCamEnabled(w.camera);
            }}
          />
        ) : null}
        {isTeacher && lessonId ? (
          <KnockRequests lessonId={lessonId} entryLocked={entryLocked} signal={knockSignal} />
        ) : null}
        {clientMediaSettings?.pipEnabled !== false ? (
          <ScreenShareAutoPip
            ref={pipRef}
            participants={participants}
            selfId={selfId}
            lessonId={lessonId}
            isTeacher={isTeacher}
            handRaised={self?.handRaised ?? false}
            onToggleHand={toggleHand}
            onLeave={leaveRoom}
          />
        ) : null}
        {content}
        <RoomAudioRenderer />
      </LiveKitRoom>
    </TooltipProvider>
  );
}

/**
 * Метка связи — только когда со связью что-то не так. «На связи» не
 * показываем: это обычное состояние, метка лишь мозолила глаза.
 */
function StatusPill({ status, compact = false }: { status: SocketStatusLike; compact?: boolean }) {
  if (status === "connected") return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full font-semibold",
        compact ? "h-[22px] gap-[5px] px-2 text-[11px]" : "ml-2 h-[26px] gap-1.5 px-2.5 text-xs",
        STATUS_TONE[status],
      )}
    >
      <span
        className={cn(
          "rounded-full bg-current",
          compact ? "size-[5px]" : "size-1.5",
        )}
      />
      {STATUS_LABEL[status]}
    </span>
  );
}

/** Сколько медиа должно быть без связи, чтобы показать метку (короткий джиттер — не повод). */
const MEDIA_PILL_DELAY_MS = 4000;
/** Первое подключение медиа на нормальной сети — 1–3 с; дольше — пора сказать. */
const MEDIA_FIRST_CONNECT_PILL_DELAY_MS = 12_000;

/**
 * Доска и задания докачиваются заранее (`prefetchLessonStage`), но только когда
 * звук и видео уже подключились: на медленной сети ~575 КБ кусков иначе
 * делили канал с `/join`, подключением LiveKit и первыми секундами медиа.
 * Только наблюдение за состоянием комнаты — на подключение LiveKit не
 * влияет. Если доска или задание уже на экране, их кусок грузится сам, не
 * дожидаясь этого. Если медиа так и не подключилось, куски загрузятся по
 * требованию при показе.
 */
function PrefetchStageWhenMediaUp() {
  const room = useMaybeRoomContext();
  useEffect(() => {
    if (!room) return;
    const update = () => {
      if (room.state !== ConnectionState.Connected) return;
      room.off(RoomEvent.ConnectionStateChanged, update);
      prefetchLessonStage();
    };
    room.on(RoomEvent.ConnectionStateChanged, update);
    update();
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, update);
    };
  }, [room]);
  return null;
}

/**
 * Звук и видео сейчас не идут: LiveKit переподключается или отключился, а
 * канал урока при этом жив. Раньше в этом состоянии не было видно ничего —
 * кнопка «Микрофон» горела, а собеседника не было слышно до ~50 с
 * (E2E 2026-10-04, профиль 64 кбит/с). Метка — только по фактическому
 * состоянию комнаты LiveKit; когда канал урока тоже рвётся, место занимает
 * `StatusPill`. Если медиа не подключилось с самого входа (UDP закрыт,
 * медленная сеть), метка появляется позже и говорит «подключаем», а не
 * «восстанавливаем» — плитки с аватарами без звука иначе выглядели как урок,
 * в котором просто все молчат.
 */
function MediaLinkPill({ hidden, compact = false }: { hidden: boolean; compact?: boolean }) {
  const room = useMaybeRoomContext();
  const [down, setDown] = useState<null | "connecting" | "restoring">(null);
  useEffect(() => {
    if (!room) return;
    let everConnected = room.state === ConnectionState.Connected;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const update = () => {
      if (room.state === ConnectionState.Connected) {
        everConnected = true;
        if (timer) clearTimeout(timer);
        timer = null;
        setDown(null);
        return;
      }
      if (timer) return;
      const kind = everConnected ? "restoring" : "connecting";
      timer = setTimeout(
        () => setDown(kind),
        everConnected ? MEDIA_PILL_DELAY_MS : MEDIA_FIRST_CONNECT_PILL_DELAY_MS,
      );
    };
    room.on(RoomEvent.ConnectionStateChanged, update);
    update();
    return () => {
      room.off(RoomEvent.ConnectionStateChanged, update);
      if (timer) clearTimeout(timer);
    };
  }, [room]);
  if (!down || hidden) return null;
  return (
    <span
      role="status"
      className={cn(
        "inline-flex shrink-0 items-center rounded-full font-semibold",
        compact ? "h-[22px] gap-[5px] px-2 text-[11px]" : "ml-2 h-[26px] gap-1.5 px-2.5 text-xs",
        STATUS_TONE.reconnecting,
      )}
    >
      <span className={cn("rounded-full bg-current", compact ? "size-[5px]" : "size-1.5")} />
      {down === "connecting" ? "Подключаем звук и видео…" : "Восстанавливаем звук и видео…"}
    </span>
  );
}

/** Минуты:секунды с `since`; тикает сам, не перерисовывая страницу урока. */
function ElapsedClock({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  return <>{`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`}</>;
}

/** С этой ширины окна у ученика с заданием камеры стоят рейлом справа от учебника. */
const STUDENT_RAIL_MIN_WIDTH = 1360;

/**
 * Э12.7 §6.2 — контент стейджа при активном LiveKit (использует `useTracks`).
 *  - активная демонстрация экрана показывается поверх плиток И доски;
 *  - материал и демонстрация: сверху то, что включили последним, участник
 *    переключает у себя кнопками «К материалу» и «К демонстрации»;
 *  - плитки: рядом с демонстрацией/доской/заданием — лентой, иначе сеткой.
 */
function StageContent({
  materialOverShare,
  onSharingChange,
  onShareStarted,
  ...props
}: Omit<StageLayoutProps, "screenSharing" | "showActivity" | "ownScreen"> & {
  materialOverShare: boolean;
  onSharingChange: (sharing: boolean) => void;
  onShareStarted: (own: boolean) => void;
}) {
  // Опубликованная, а не только подписанная: сцена сразу переключается на
  // демонстрацию, и пока она грузится, `ScreenShareTile` показывает лоадер.
  const shares = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
  const screenSharing = shares.length > 0;
  const ownScreen = useOwnFullScreenShare();
  const showActivity = props.view === "activity" && props.activityId !== null && (!screenSharing || materialOverShare);

  useEffect(() => onSharingChange(screenSharing), [screenSharing, onSharingChange]);
  useEffect(() => () => onSharingChange(false), [onSharingChange]);

  // Началась новая демонстрация — она сверху. Уже шедшую при входе LiveKit
  // событием не присылает: что сверху, тогда говорит снимок урока. После
  // полного переподключения та же демонстрация приходит «новой» — узнаём по id.
  const room = useRoomContext();
  const shareSid = useRef<string | undefined>(undefined);
  const currentSid = shares[0]?.publication?.trackSid;
  if (currentSid) shareSid.current ??= currentSid;
  useEffect(() => {
    const onRemote = (pub: { source: Track.Source; trackSid: string }) => {
      if (pub.source !== Track.Source.ScreenShare || pub.trackSid === shareSid.current) return;
      shareSid.current = pub.trackSid;
      onShareStarted(false);
    };
    const onLocal = (pub: { source: Track.Source; trackSid: string }) => {
      if (pub.source !== Track.Source.ScreenShare) return;
      shareSid.current = pub.trackSid;
      onShareStarted(true);
    };
    room.on(RoomEvent.TrackPublished, onRemote);
    room.on(RoomEvent.LocalTrackPublished, onLocal);
    return () => {
      room.off(RoomEvent.TrackPublished, onRemote);
      room.off(RoomEvent.LocalTrackPublished, onLocal);
    };
  }, [room, onShareStarted]);

  return (
    <>
      {/* Вне раскладки: переключение «материал ↔ демонстрация» не повторяет уведомление. */}
      {screenSharing ? (
        <ScreenShareNotice
          lessonId={props.lessonId}
          participants={props.participants}
          onStopped={props.onScreenShareStopped}
          quiet={ownScreen.hidden && !showActivity}
        />
      ) : null}
      <StageLayout {...props} screenSharing={screenSharing} showActivity={showActivity} ownScreen={ownScreen} />
    </>
  );
}

interface StageLayoutProps {
  view: "people" | "board" | "activity";
  activityId: string | null;
  participants: ParticipantSnapshot[];
  reconnectingIds: ReadonlySet<string>;
  selfId: string | undefined;
  mode: LessonMode;
  lessonId: string | undefined;
  canDraw: boolean;
  invisible?: boolean;
  decks: Deck[];
  isTeacher: boolean;
  reviewSignal: number;
  gradedSignal: number;
  videoLayout?: "grid" | "speaker";
  onLayoutChange: (layout: "grid" | "speaker") => void;
  onShowAll: () => void;
  /** Блок «Вы пока один» рядом с плиткой. */
  solo: ReactNode;
  onScreenShareStopped: () => void;
  onActivityClose: () => void;
  onBoardClose: (() => void) | undefined;
  /** Связь доски с боковой панелью: показать презентацию, отметить «На доске». */
  boardLink?: BoardPanelLink;
  /** Метки связи и записи — телефон горизонтально, под окнами камер. */
  linkBadges: ReactNode;
  screenSharing: boolean;
  /** Материал на экране прямо сейчас (не закрыт демонстрацией). */
  showActivity: boolean;
  onMaterialOverShare: (over: boolean) => void;
  ownScreen: ReturnType<typeof useOwnFullScreenShare>;
}

function StageLayout({
  view,
  activityId,
  participants,
  reconnectingIds,
  selfId,
  mode,
  lessonId,
  canDraw,
  invisible = false,
  decks,
  isTeacher,
  reviewSignal,
  gradedSignal,
  videoLayout = "grid",
  onLayoutChange,
  onShowAll,
  solo,
  onScreenShareStopped,
  onActivityClose,
  onBoardClose,
  boardLink,
  linkBadges,
  screenSharing,
  showActivity,
  onMaterialOverShare,
  ownScreen,
}: StageLayoutProps) {
  // До любых return — правило хуков React.
  const liveParticipants = useParticipants();
  const tileCount = withExtraSessions(participants, liveParticipants).filter((p) => p.connected).length;
  const stopOwnShare = useStopOwnShare(lessonId, onScreenShareStopped);
  const studentRail = useMinViewportWidth(STUDENT_RAIL_MIN_WIDTH);
  const phoneLandscape = useIsPhoneLandscape();
  const viewportH = useViewportHeight();
  const camsCollapsed = useSecondCameraStore((s) => s.collapsed);
  const selfView = useLessonPrefs((s) => s.selfView);
  // Игра занимает окно доски (камеры сбоку), а на ходах — обычная сетка камер.
  const gameStage = useGameStore((s) => (s.game === null ? null : inGameWindow(s.game) ? "window" : "grid"));
  const hasWork = gameStage !== null ? gameStage === "window" : Boolean(showActivity || screenSharing || (view === "board" && lessonId));
  const cams = phoneLandscape && hasWork ? floatingCams(viewportH, Math.min(2, selfView ? tileCount : Math.max(1, tileCount - 1)), camsCollapsed) : undefined;

  const content =
    gameStage === "window" && lessonId ? (
      <GameStage lessonId={lessonId} />
    ) : gameStage === "grid" ? (
      <RoomVideoGrid
        participants={participants}
        reconnectingIds={reconnectingIds}
        selfId={selfId}
        mode="discussion"
        layout="grid"
        onShowAll={onShowAll}
      />
    ) : showActivity && activityId ? (
      <ActivityStage
        activityId={activityId}
        isTeacher={isTeacher}
        reviewSignal={reviewSignal}
        gradedSignal={gradedSignal}
        roomBelow={phoneLandscape && screenSharing}
        onClose={screenSharing ? () => onMaterialOverShare(false) : onActivityClose}
      />
    ) : screenSharing ? (
      <div className="h-full min-h-0">
        {/* Телефон горизонтально — кадр к правому краю: слева сверху камеры. */}
        {ownScreen.hidden ? (
          <OwnScreenStub onStop={() => void stopOwnShare()} onReveal={ownScreen.reveal} />
        ) : (
          <ScreenShareTile className={phoneLandscape ? "object-right" : undefined} />
        )}
      </div>
    ) : view === "board" && lessonId ? (
      <Board lessonId={lessonId} canDraw={canDraw} invisible={invisible} leadIds={boardLeadIds(participants)} decks={decks} teacher={Boolean(onBoardClose)} onClose={onBoardClose} keepAlive cams={cams} {...boardLink} />
    ) : (
      <RoomVideoGrid
        participants={participants}
        reconnectingIds={reconnectingIds}
        selfId={selfId}
        mode={mode}
        layout={videoLayout}
        onLayoutChange={onLayoutChange}
        onShowAll={onShowAll}
      />
    );

  // Учитель показывает — ученик отвечает у себя: и демонстрация, и материал в
  // одном нажатии. Кнопка на одном месте; слева — справа ложатся уведомления.
  const main =
    gameStage === null && view === "activity" && activityId && screenSharing ? (
      <div className="relative flex h-full min-h-0 flex-col gap-2">
        <button
          type="button"
          onClick={() => onMaterialOverShare(!showActivity)}
          className={cn(
            "inline-flex h-11 shrink-0 items-center gap-2 self-start rounded-full bg-primary px-5 text-[14.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
            phoneLandscape && "absolute bottom-2 right-2 z-20",
          )}
        >
          {showActivity ? <MonitorUp className="size-[18px]" aria-hidden /> : <BookOpen className="size-[18px]" aria-hidden />}
          {showActivity ? "К демонстрации" : "К материалу"}
        </button>
        <div className="min-h-0 flex-1">{content}</div>
      </div>
    ) : (
      content
    );

  // Телефон горизонтально: одна раскладка для доски, задания и демонстрации —
  // рабочая область целиком, две камеры поверх неё. Дерево одно и то же, так
  // что при смене режима камеры не пересоздаются и не прыгают.
  if (cams) {
    return (
      <div
        className="phone-stage relative min-h-0 flex-1"
        style={{ "--cams-w": `${cams.w}px`, "--cams-h": `${cams.h}px` } as React.CSSProperties}
      >
        <div className="absolute inset-0 isolate">{main}</div>
        <RoomVideoGrid participants={participants} reconnectingIds={reconnectingIds} selfId={selfId} variant="float" cams={cams} />
        <div className="pointer-events-none absolute left-2 top-[var(--cams-h)] z-20">{linkBadges}</div>
      </div>
    );
  }

  // Ученик с заданием: учебник на весь стейдж (разворот), как в макете
  // «Учебник ученика». Камера учителя — в рейле справа, если окно не уже
  // 1360px; иначе — плавающим окном поверх угла учебника (и на телефоне
  // вместо ленты плиток под ним, которая съедала высоту страницы).
  if (gameStage === null && showActivity && !isTeacher) {
    return (
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="relative min-h-0 min-w-0 flex-1">
          {main}
          {studentRail ? null : (
            <RoomVideoGrid participants={participants} reconnectingIds={reconnectingIds} selfId={selfId} variant="pip" />
          )}
        </div>
        {studentRail ? (
          <RoomVideoGrid participants={participants} reconnectingIds={reconnectingIds} selfId={selfId} mode={mode} variant="rail" onShowAll={onShowAll} />
        ) : null}
      </div>
    );
  }

  if (!hasWork) {
    // «Один в уроке» — только когда плитка одна: второе устройство того же
    // сотрудника (`<id>~2`) или ещё не отвалившаяся прежняя вкладка — это
    // вторая плитка, и нужна обычная сетка, а не карточка рядом с двумя
    // плитками, зажатыми в половину стейджа.
    if (solo && tileCount <= 1 && gameStage === null) {
      // Как у Толка: карточка со ссылкой — вторая плитка того же размера и формы.
      return <SoloStage main={main} card={solo} />;
    }
    return (
      <div className="relative min-h-0 flex-1">
        {main}
        {phoneLandscape ? <div className="pointer-events-none absolute left-2 top-2 z-20">{linkBadges}</div> : null}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 md:flex-row md:gap-3">
      <div className="min-h-0 min-w-0 flex-1">{main}</div>
      <RoomVideoGrid participants={participants} reconnectingIds={reconnectingIds} selfId={selfId} mode={mode} variant="rail" onShowAll={onShowAll} />
    </div>
  );
}

/**
 * Выбранные устройства — комнате LiveKit. Динамики: `setSinkId` под капотом,
 * браузеры без поддержки его тихо игнорируют; сбой выбора не должен ронять
 * урок (§1.2 ТЗ). Микрофон и камера — дефолтом комнаты: кто вошёл с
 * выключенными, включает их кнопкой, а она устройство не передаёт — и
 * открывалось системное вместо выбранного.
 */
function ApplyDeviceChoice({ micId, camId, speakerId }: { micId: string | null; camId: string | null; speakerId: string | null }) {
  const room = useRoomContext();
  useEffect(() => {
    setSignalOutput(speakerId);
    if (speakerId) void room.switchActiveDevice("audiooutput", speakerId).catch(() => undefined);
  }, [room, speakerId]);
  useEffect(() => {
    room.options.audioCaptureDefaults = { ...room.options.audioCaptureDefaults, deviceId: micId ?? { ideal: "default" } };
  }, [room, micId]);
  useEffect(() => {
    room.options.videoCaptureDefaults = { ...room.options.videoCaptureDefaults, deviceId: camId ?? { ideal: "default" } };
  }, [room, camId]);
  return null;
}
