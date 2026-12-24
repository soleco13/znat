import { useEffect, useRef, useState } from "react";
import { useLocalParticipant, useTracks } from "@livekit/components-react";
import { Track, VideoPreset, type LocalTrack } from "livekit-client";
import type { ClaimScreenShareResponse } from "@school/shared";
import { MonitorUp, MonitorX, VolumeX } from "lucide-react";

import { apiFetch } from "@/shared/api-client";
import { raiseTrouble } from "./device-help/store.js";
import { RoomControlButton, type RoomControlVariant } from "./RoomControlButton.js";
import { notify } from "@/shared/ui/notify";
import { clearStaleScreenShare, stopOwnScreenShare, stopScreenShareAudio } from "./screen-share-stop.js";
import { deviceProfileNow } from "./device-profile.js";

/**
 * Э7.1, §5.2 ТЗ: «1080p@5fps для документов» — дефолт, когда параметры
 * школы (§10.10 ТЗ, запрос 2026-09-14) ещё не загружены или явно не заданы.
 * Битрейт 1 Мбит/с — ОЦЕНКА, не факт из ТЗ/LiveKit: `ScreenSharePresets.
 * h1080fps15` берёт 2.5 Мбит/с на 15 fps, при втрое меньшем fps (5)
 * пропорционально вышло бы ~0.83 Мбит/с, округлено чуть вверх ради чёткости
 * текста документа (низкий fps не должен экономить на резкости кадра).
 *
 * Э12.7 UX: выбор «документ / видео» из панели убран (ученики и пожилые
 * учителя не должны выбирать fps/битрейт вручную на КАЖДОМ показе) — но
 * админ школы теперь может задать разрешение/fps ОДИН раз в «Параметрах»
 * (`toScreenShareEncoding`, `media-quality.ts`), а не за каждым учителем.
 */
const DOCUMENT_SCREEN_SHARE_PRESET = new VideoPreset(1920, 1080, 1_000_000, 5, "medium");

/**
 * Дополнительные слои демонстрации под полным (настройки школы): сервер
 * отдаёт каждому зрителю лучший слой, который пролезает в его канал, и сам
 * переключает их при изменении связи (на ближайшем опорном кадре).
 * - нижний: 360p, 5 кадр/с, 150 кбит/с — экран почти статичный, частота не
 *   важна, а в канал 100–200 кбит/с пролезает;
 * - средний: 540p (для источника 1080p — 720p), до 15 кадр/с, ~30% битрейта
 *   полного (400–1200 кбит/с) — для средней связи. Без него разрыв между
 *   нижним и полным был в 16 раз, и зритель с каналом ~1 Мбит/с всё время
 *   смотрел размытый нижний слой.
 * Если процессор учителя не справляется — демонстрация одним слоем
 * 5 кадр/с (`cpu-load-engine.ts`), пока он не освободится.
 * LiveKit делает третий слой, только если ширина источника ≥ 960 px.
 */
function screenShareExtraLayers(encoding: VideoPreset): VideoPreset[] {
  const { width, height } = encoding.resolution;
  const scaled = (targetHeight: number) => {
    const scale = Math.min(1, targetHeight / height);
    return { w: Math.round(width * scale), h: Math.round(height * scale) };
  };
  const low = scaled(360);
  const layers = [new VideoPreset(low.w, low.h, 150_000, 5, "medium")];
  const midHeight = height >= 1080 ? 720 : 540;
  if (height > midHeight) {
    const mid = scaled(midHeight);
    const midBitrate = Math.min(1_200_000, Math.max(400_000, Math.round(encoding.encoding.maxBitrate * 0.3)));
    layers.push(new VideoPreset(mid.w, mid.h, midBitrate, 15, "medium"));
  }
  return layers;
}

/**
 * Слабый процессор (`device-profile.ts`): экран сразу захватывается в 720p
 * и 5 кадр/с и идёт одним потоком — захват крупного кадра и три слоя сжатия
 * съедали процессор, и у учителя рвался голос (урок 2026-10-13, Pentium N3700).
 */
const WEAK_SCREEN_CAPTURE = { width: 1280, height: 720, frameRate: 5 };
const WEAK_SCREEN_MAX_BITRATE = 600_000;

/**
 * Звук демонстрации: моно, без отправки тишины (DTX). Слабому устройству —
 * ниже битрейт. Приоритет ниже голоса учителя.
 *
 * С избыточностью (RED: в каждом пакете ещё и предыдущий кадр), как голос.
 * Урок 2026-10-19: у зрителя на канале с потерями 15–30 % звук демонстрации
 * заикался — без RED каждый потерянный пакет слышен, а Opus FEC через сервер
 * не включается (о потерях у зрителя кодер учителя не узнаёт). Поток ~×2.
 */
function screenAudioPreset(weak: boolean) {
  return { maxBitrate: weak ? 32_000 : 48_000, priority: "medium" as const };
}

/**
 * Звук «всего экрана» (Windows/ChromeOS) включает и то, что играет сам урок:
 * голоса учеников уходили второй раз через демонстрацию — в записи и у
 * учеников звук задваивался. `restrictOwnAudio` просит браузер вырезать звук
 * своей вкладки; где браузер этого не умеет, звук всего экрана не передаём
 * (вкладку или окно со звуком — передаём как обычно).
 */
function supportsRestrictOwnAudio(): boolean {
  const supported = navigator.mediaDevices?.getSupportedConstraints?.() as Record<string, boolean> | undefined;
  return supported?.restrictOwnAudio === true;
}

/** Сколько ждать публикации демонстрации, прежде чем считать её зависшей. */
const PUBLISH_TIMEOUT_MS = 6000;
/** Сколько ещё ждать, пока зависшая публикация завершится сама. */
const PUBLISH_SETTLE_MS = 15_000;

async function settleWithin(promise: Promise<unknown>, ms: number): Promise<"ok" | "failed" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([
      promise.then(
        () => "ok" as const,
        () => "failed" as const,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Человек закрыл окно выбора экрана. «…by system» — другое: macOS не
 * разрешил браузеру запись экрана, об этом надо сказать.
 */
function isPickerCancel(err: unknown): boolean {
  return err instanceof Error && err.name === "NotAllowedError" && !/system/i.test(err.message);
}

function captureErrorMessage(err: unknown): { title: string; text: string } {
  if (err instanceof Error && err.name === "DeviceUnsupportedError") {
    return { title: "Браузер не умеет показывать экран", text: "Откройте урок в Chrome, Edge или Firefox" };
  }
  return { title: "Не удалось начать демонстрацию", text: "Попробуйте ещё раз" };
}

/**
 * Браузер умеет показывать экран: на компьютере — всегда, на телефоне и
 * планшете — только где есть `getDisplayMedia` (Chrome на Android; Safari на
 * iPhone/iPad его не даёт — кнопку там не показываем).
 */
export function canShareScreenHere(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
}

function releaseScreenShare(lessonId: string) {
  void apiFetch(`/lessons/${lessonId}/screen-share/release`, { method: "POST" }).catch(() => undefined);
}

/**
 * Демонстрация экрана (Э7.1) — со звуком (запрос 2026-10-13): в окне выбора
 * браузер предлагает «Поделиться звуком» (вкладка; весь экран — на Windows и
 * ChromeOS; на macOS только вкладка). Звук идёт отдельным треком
 * `ScreenShareAudio`, без шумоподавления/эхоподавления (это не голос).
 * Не дал звук — демонстрация идёт без него, как раньше.
 * `screenShareEncoding`, не `videoEncoding` — прочитано в типах
 * `TrackPublishDefaults` (`options.d.ts`): `videoEncoding` — это параметры
 * именно КАМЕРЫ, демонстрация экрана кодируется отдельным полем.
 *
 * Право `canShareScreen` одно на учителя (по умолчанию,
 * `presence.ts#defaultPermissions`) и ученика по разрешению (Э7.4) — кнопка
 * одна и та же для обеих ролей, видимость решает вызывающая сторона
 * (`RoomPage.tsx`).
 *
 * **Максимум 1 демонстрация одновременно — пользовательский баг (2026-09-14):
 * «2 участника почти одновременно жмут демонстрацию → оба трека реально
 * публикуются → вся сетка ломается».** Раньше сервер гасил лишнюю ТОЛЬКО
 * ПОСЛЕ публикации (вебхук `track_published`) — окно гонки между «оба уже
 * летят» и «лишний погашен» давало на клиенте на миг 2 живых трека разом.
 * Теперь клиент СНАЧАЛА спрашивает разрешение (`POST /lessons/:id/
 * screen-share/claim`, атомарный Redis-лок на сервере) и публикует трек
 * ТОЛЬКО при `granted: true` — гонки между двумя claim'ами больше нет.
 * Не-учитель: отказ, если лок уже занят (кто угодно). Учитель/админ
 * (`priority`): безусловный перехват — прежний держатель лока получает WS
 * `screen_share_preempted` (`preemptedSignal` проп ниже) и обязан сам
 * остановить СВОЙ трек локально, сервер не может выключить чужую
 * демонстрацию без участия его браузера.
 */
export function SelfScreenShareButton({
  lessonId,
  priority = false,
  encoding = DOCUMENT_SCREEN_SHARE_PRESET,
  /** Меняется (растёт) при получении WS `screen_share_preempted`, адресованного этому участнику — см. `RoomPage.tsx`. */
  preemptedSignal,
  onScreenShareStarted,
  onScreenShareStopped,
  variant,
}: {
  lessonId: string;
  priority?: boolean;
  /** Параметры школы (запрос 2026-09-14) — разрешение/битрейт/fps демонстрации, считается `toScreenShareEncoding` в `RoomPage.tsx`. По умолчанию — профиль «документ» (см. `DOCUMENT_SCREEN_SHARE_PRESET`). */
  encoding?: VideoPreset;
  preemptedSignal?: number;
  /** Доп. — авто-PiP (Толк-кнопка, `PictureInPictureButton`): вызывается
   *  сразу после успешного старта демонстрации, из ТОГО ЖЕ клик-хендлера
   *  (иначе браузер может отказать `requestPictureInPicture()` без
   *  свежего user activation — см. докстринг `PictureInPictureButton`). */
  onScreenShareStarted?: () => void;
  /** Закрыть PiP-окно сразу по клику «Стоп» из ГЛАВНОЙ панели (не только
   *  из тулбара внутри самого PiP, см. `ScreenShareAutoPip`) — не ждать
   *  `isScreenShareEnabled` из LiveKit-негоциации. */
  onScreenShareStopped?: () => void;
  variant?: RoomControlVariant;
}) {
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();
  const othersSharing = useTracks([Track.Source.ScreenShare], { onlySubscribed: false }).some(
    (t) => t.participant.identity !== localParticipant.identity,
  );
  // Мягкая UI-подсказка (без похода на сервер) — реальный гейт ниже, claim().
  const blocked = !isScreenShareEnabled && othersSharing && !priority;

  const isScreenShareEnabledRef = useRef(isScreenShareEnabled);
  isScreenShareEnabledRef.current = isScreenShareEnabled;

  // Учитель/админ перехватил лок — прежний держатель обязан сам погасить
  // СВОЙ трек (сервер не может это сделать за него).
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (!isScreenShareEnabledRef.current) return;
    onScreenShareStopped?.();
    void stopOwnScreenShare(localParticipant);
    notify("Демонстрацию перехватил учитель или администратор", { id: "screen-share-preempted", level: "you", icon: MonitorX });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preemptedSignal]);

  async function claim(): Promise<ClaimScreenShareResponse> {
    return apiFetch<ClaimScreenShareResponse>(`/lessons/${lessonId}/screen-share/claim`, {
      method: "POST",
    });
  }

  /**
   * `withLowLayer` — дополнительные облегчённые слои (`screenShareExtraLayers`):
   * демонстрация одна на урок и шла ОДНИМ потоком по настройкам школы (720p,
   * 30 кадр/с, 2,5 Мбит/с); ученику на мобильной сети с каналом 100–200
   * кбит/с сервер её либо не отдавал вовсе, либо отдавал рывками — а сам
   * пережать поток не умеет. С облегчённым слоем сервер отдаёт каждому то,
   * что пролезет в его канал; у остальных качество прежнее.
   *
   * Без слоёв — запасной путь: параметры школы сделали разрешение/fps
   * настраиваемыми, и при 720p/30fps публикация со слоями однажды зависла
   * («publish time out» в логах LiveKit); одним слоем она проходит.
   */
  function publish(track: LocalTrack, withLowLayer: boolean): Promise<unknown> {
    const profile = deviceProfileNow();
    const weak = profile?.weak ?? false;
    // Картинка демонстрации уступает голосу (у него "high"), но не камере:
    // раньше было "low" — ниже нижнего слоя камеры ("medium"), и при узкой
    // отдаче браузер урезал именно демонстрацию (урок 2026-12-12).
    const screenEncoding = weak
      ? {
          ...encoding.encoding,
          maxBitrate: Math.min(encoding.encoding.maxBitrate, WEAK_SCREEN_MAX_BITRATE),
          maxFramerate: WEAK_SCREEN_CAPTURE.frameRate,
          priority: "medium" as const,
        }
      : { ...encoding.encoding, priority: "medium" as const };
    const codec = profile?.codec === "h264" ? { videoCodec: "h264" as const, backupCodec: false } : {};
    return localParticipant.publishTrack(
      track,
      withLowLayer && !weak
        ? {
            screenShareEncoding: screenEncoding,
            screenShareSimulcastLayers: screenShareExtraLayers(encoding),
            simulcast: true,
            ...codec,
          }
        : { screenShareEncoding: screenEncoding, simulcast: false, ...codec },
    );
  }

  /**
   * Публикация иногда не отклоняется, а зависает (LiveKit: «publish time
   * out»); вторая попытка эмпирически проходит быстро. Окно выбора экрана
   * сюда НЕ входит: раньше таймер 6 с шёл и пока человек выбирал окно — кто
   * выбирал дольше, получал второе окно выбора, а выбранная демонстрация
   * снималась. Теперь сначала экран выбран (`createScreenTracks`), потом
   * публикация того же трека, повтор — без нового окна выбора.
   */
  async function publishScreen(track: LocalTrack): Promise<boolean> {
    const first = publish(track, true);
    let outcome = await settleWithin(first, PUBLISH_TIMEOUT_MS);
    // Зависшая публикация завершится сама (у LiveKit свой предел) — ждём её,
    // а не начинаем вторую параллельно с ней.
    if (outcome === "timeout") outcome = await settleWithin(first, PUBLISH_SETTLE_MS);
    if (outcome === "ok") return true;
    if (outcome === "failed") {
      const second = publish(track, false);
      outcome = await settleWithin(second, PUBLISH_TIMEOUT_MS + PUBLISH_SETTLE_MS);
      if (outcome === "ok") return true;
      if (outcome === "timeout") void second.then(() => localParticipant.unpublishTrack(track)).catch(() => undefined);
    } else {
      void first.then(() => localParticipant.unpublishTrack(track)).catch(() => undefined);
    }
    track.stop();
    return false;
  }

  async function start() {
    const claimResult = await claim().catch(
      (): ClaimScreenShareResponse => ({ granted: true, holderName: null }), // сеть легла — не блокируем демонстрацию из-за этого, старый вебхук-гейт подстрахует
    );
    if (!claimResult.granted) {
      notify(claimResult.holderName ? `Демонстрирует ${claimResult.holderName}` : "Кто-то уже демонстрирует экран", {
        id: "screen-share-error",
        level: "you",
        icon: MonitorX,
        text: "Дождитесь окончания",
      });
      return;
    }
    // Прежняя демонстрация, остановленная во время переподключения, могла
    // остаться на сервере — снять её до новой публикации.
    await clearStaleScreenShare(localParticipant);
    let track: LocalTrack | undefined;
    let audioTrack: LocalTrack | undefined;
    const weak = deviceProfileNow()?.weak ?? false;
    const restrictOwn = supportsRestrictOwnAudio();
    try {
      const tracks = await localParticipant.createScreenTracks({
        // `restrictOwnAudio` — ограничение getDisplayMedia, которого ещё нет в
        // типах; livekit-client передаёт объект `audio` браузеру как есть.
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
          ...(restrictOwn ? { restrictOwnAudio: true } : {}),
        } as MediaTrackConstraints,
        systemAudio: "include",
        // Вкладку самого урока показывать незачем, а её звук — это и есть двоение.
        selfBrowserSurface: "exclude",
        resolution: weak ? WEAK_SCREEN_CAPTURE : encoding.resolution,
        contentHint: "detail",
      });
      track = tracks.find((t) => t.kind === Track.Kind.Video);
      audioTrack = tracks.find((t) => t.kind === Track.Kind.Audio);
      const surface = (track?.mediaStreamTrack.getSettings() as MediaTrackSettings & { displaySurface?: string })
        ?.displaySurface;
      const ownAudioRemoved =
        (audioTrack?.mediaStreamTrack.getSettings() as (MediaTrackSettings & { restrictOwnAudio?: boolean }) | undefined)
          ?.restrictOwnAudio === true;
      if (audioTrack && surface === "monitor" && !ownAudioRemoved) {
        audioTrack.stop();
        audioTrack = undefined;
        // Иначе человек думает, что звук идёт, а его не слышат.
        notify("Звук экрана не передаётся", {
          id: "screen-share-no-system-audio",
          level: "you",
          icon: VolumeX,
          text: "Чтобы был звук, покажите вкладку",
        });
      }
    } catch (e) {
      releaseScreenShare(lessonId);
      // Закрыл окно выбора — передумал, это не ошибка.
      if (!isPickerCancel(e)) {
        // Отмену отсеяли выше: остался запрет самой системы — показываем, где его снять.
        if (e instanceof Error && e.name === "NotAllowedError") raiseTrouble("scr", { code: "system" });
        else {
          const { title, text } = captureErrorMessage(e);
          notify.error(title, { id: "screen-share-error", level: "you", icon: MonitorX, text });
        }
      }
      return;
    }
    if (!track) {
      audioTrack?.stop();
      releaseScreenShare(lessonId);
      return;
    }
    if (await publishScreen(track)) {
      onScreenShareStarted?.();
      // Звук — после картинки и без повторов: не опубликовался — демонстрация
      // идёт без звука, это не повод её снимать.
      if (audioTrack) {
        const sound = audioTrack;
        // Остановили кнопкой браузера «Закрыть доступ» — звук уходит вместе с картинкой.
        track.mediaStreamTrack.addEventListener("ended", () => stopScreenShareAudio(localParticipant), { once: true });
        void localParticipant
          .publishTrack(sound, {
            source: Track.Source.ScreenShareAudio,
            audioPreset: screenAudioPreset(weak),
            forceStereo: false,
            dtx: true,
            red: true,
          })
          .catch(() => {
            sound.stop();
            notify("Экран показывается без звука", { id: "screen-share-no-audio", level: "you", icon: VolumeX, text: "Звук не удалось передать" });
          });
      }
      return;
    }
    audioTrack?.stop();
    releaseScreenShare(lessonId);
    notify.error("Не удалось начать демонстрацию", { id: "screen-share-error", level: "you", text: "Попробуйте ещё раз" });
  }

  async function stop() {
    onScreenShareStopped?.();
    // Как в `ScreenShareNotice`: остановка могла упасть на плохой связи,
    // блокировку на сервере освобождаем всё равно.
    try {
      await stopOwnScreenShare(localParticipant);
    } finally {
      releaseScreenShare(lessonId);
    }
  }

  // Пока идёт запуск (окно выбора, публикация) — повторные нажатия не
  // запускают вторую демонстрацию поверх первой.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  async function toggle() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (isScreenShareEnabled) await stop();
      else await start();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <RoomControlButton
      tone="action"
      active={isScreenShareEnabled}
      activeIcon={MonitorX}
      inactiveIcon={MonitorUp}
      activeLabel="Остановить демонстрацию"
      inactiveLabel="Демонстрация"
      onToggle={() => void toggle()}
      loading={busy}
      disabled={blocked}
      title={blocked ? "Кто-то уже демонстрирует экран" : undefined}
      caption="Экран"
      help="scr"
      variant={variant}
    />
  );
}

/** Остановить свою демонстрацию: из уведомления и из заглушки (`OwnScreenStub.tsx`). */
export function useStopOwnShare(lessonId: string | undefined, onStopped?: () => void): () => Promise<void> {
  const { localParticipant } = useLocalParticipant();
  return async () => {
    onStopped?.();
    // Остановка на плохой связи может упасть по таймауту переговоров LiveKit —
    // блокировку демонстрации на сервере всё равно освобождаем, иначе её
    // не мог начать никто другой.
    try {
      await stopOwnScreenShare(localParticipant);
    } finally {
      if (lessonId) releaseScreenShare(lessonId);
    }
  };
}

/**
 * Кто показывает экран — уведомлением справа сверху, а не строкой над
 * демонстрацией: у себя — «Вы показываете экран» с «Остановить», через 5 с
 * сворачивается в значок и висит, пока идёт показ; у
 * остальных — короткое «Имя показывает экран» при начале.
 */
export function ScreenShareNotice({
  lessonId,
  participants,
  onStopped,
  quiet = false,
}: {
  lessonId: string | undefined;
  participants: { userId: string; fullName: string }[];
  onStopped?: () => void;
  /** Своё уведомление не нужно: то же самое сказано на месте показа. */
  quiet?: boolean;
}) {
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();
  const track = useTracks([Track.Source.ScreenShare], { onlySubscribed: true })[0];
  const isSelf = track?.participant.identity === localParticipant.identity;
  const name =
    participants.find((p) => p.userId === track?.participant.identity)?.fullName ??
    (track?.participant.name || "Участник");

  const stop = useStopOwnShare(lessonId, onStopped);
  const sharerId = track?.participant.identity;
  const ownShare = isSelf && isScreenShareEnabled;
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => {
    if (!sharerId) return;
    if (ownShare) {
      if (quiet) return;
      notify("Вы показываете экран", {
        id: "screen-share-self",
        icon: MonitorUp,
        tone: "blue",
        duration: 5_000,
        badge: { label: "Вы показываете экран", look: "white" },
        actions: [{ label: "Остановить", primary: true, keepOpen: true, onClick: () => void stopRef.current() }],
      });
      return () => notify.dismiss("screen-share-self");
    }
    if (!isSelf) notify(`${name} показывает экран`, { id: "screen-share-other", icon: MonitorUp });
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- имя берём на момент начала
  }, [sharerId, ownShare, quiet]);

  return null;
}
