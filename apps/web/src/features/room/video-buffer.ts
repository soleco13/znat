import { type Room, Track } from "livekit-client";

/**
 * Запас видеобуфера на неровном приёме (стенд 2026-12-19, `series-hint.sh`).
 *
 * Урок 2026-12-17 (Елена): сеть в среднем ровная (RTT 40 мс, потери 0,3 %),
 * но приём раз в несколько секунд замирает на ~350 мс и пакеты приходят
 * пачкой. Звук это переживает: буфер NetEq сам вырастает до ~350 мс. Видео
 * таких редких заторов «не запоминает», держит короткий буфер и замирает —
 * 24 раза в минуту и ~90 выброшенных кадров. На стенде тот же профиль дал
 * 13 и 24 замирания/мин, а с запасом видео 400 мс — 0 и 0. Задержка звука не
 * выросла: он и так ждал столько же. Нижний слой камер (`PoorLinkMedia`) тут
 * не помогает — дело не в ширине канала.
 *
 * Поэтому запас видео берём у звука того же собеседника. Сигнал —
 * `jitterBufferMinimumDelay`: сколько буферу нужно только из-за сети. Обычная
 * задержка и `jitterBufferTargetDelay` не годятся: браузер подтягивает звук к
 * задержанному видео, и запас держал бы сам себя вечно.
 *
 * Собеседник молчит — мерить нечего: берём наименьшую потребность остальных.
 * Если заторы в своём приёме, она велика у всех; если у одного отправителя —
 * чужие камеры зря не задерживаем.
 *
 * Молча, без уведомлений. Нет поля в статистике или свойства у приёмника
 * (старый браузер) — ничего не меняется.
 */
/** Звуку нужно столько — включаем запас; ниже `OFF_MS` — приём снова ровный. */
const ON_MS = 200;
const OFF_MS = 150;
/** Столько подряд, чтобы не реагировать на разовый всплеск. */
const ON_FOR_MS = 3_000;
/**
 * Ровный приём столько — запас снимаем. Дольше держать нельзя: буфер звука
 * сдувается сам, и видео отставало бы от голоса на ~0,3 с (стенд, 60 с — видно).
 * Заторы раз в несколько секунд потребность звука не опускают, дребезга нет.
 */
const OFF_FOR_MS = 15_000;
/** Сразу после подписки буфер звука ещё устанавливается. */
const WARMUP_MS = 12_000;
/** Видео чуть дольше звука: кадр собирается из многих пакетов. */
const MARGIN_MS = 50;
const STEP_MS = 50;
/**
 * Предел. Выше нельзя: звук подтянется за видео и перешагнёт порог
 * «застрявшего» буфера (`AudioLagGuard`, 400 мс).
 */
export const VIDEO_BUFFER_MAX_MS = 400;
/** Замер звука старше — собеседник молчит, своего сигнала нет. */
const FRESH_MS = 60_000;

/** Накопительные счётчики входящего звука одного собеседника. */
export interface AudioBufferSample {
  identity: string;
  sid: string;
  /** `jitterBufferMinimumDelay`, с (сумма по выданным сэмплам); null — браузер не отдаёт. */
  minDelay: number | null;
  emitted: number;
}

interface Need {
  sid: string;
  since: number;
  minDelay: number;
  emitted: number;
  /** Последний замер, мс, и когда. */
  ms: number;
  at: number;
  highSince: number;
  lowSince: number;
  /** Текущий запас видео (0 — нет). */
  target: number;
}

/** Решение «сколько запаса кому» — без WebRTC, чтобы проверять отдельно. */
export class VideoBufferPlan {
  private needs = new Map<string, Need>();

  update(samples: AudioBufferSample[], now: number): void {
    const present = new Set(samples.map((s) => s.identity));
    for (const id of this.needs.keys()) if (!present.has(id)) this.needs.delete(id);
    for (const s of samples) {
      if (s.minDelay === null) continue;
      const n = this.needs.get(s.identity);
      if (!n || n.sid !== s.sid || s.emitted < n.emitted || s.minDelay < n.minDelay) {
        // Новая дорожка или переподписка (`AudioLagGuard`): счётчики с нуля, запас держим.
        this.needs.set(s.identity, {
          sid: s.sid,
          since: now,
          minDelay: s.minDelay,
          emitted: s.emitted,
          ms: n?.ms ?? 0,
          at: n?.at ?? 0,
          highSince: 0,
          lowSince: 0,
          target: n?.target ?? 0,
        });
        continue;
      }
      if (s.emitted === n.emitted) continue;
      const ms = (1000 * (s.minDelay - n.minDelay)) / (s.emitted - n.emitted);
      n.minDelay = s.minDelay;
      n.emitted = s.emitted;
      if (now - n.since < WARMUP_MS) continue;
      n.ms = ms;
      n.at = now;
      n.highSince = ms >= ON_MS ? n.highSince || now : 0;
      n.lowSince = ms < OFF_MS ? n.lowSince || now : 0;
      if (n.highSince && now - n.highSince >= ON_FOR_MS) {
        // Пока приём неровный, запас только растёт: каждое изменение сдвигает картинку.
        const want = Math.min(Math.ceil((ms + MARGIN_MS) / STEP_MS) * STEP_MS, VIDEO_BUFFER_MAX_MS);
        n.target = Math.max(n.target, want);
      } else if (n.lowSince && now - n.lowSince >= OFF_FOR_MS) {
        n.target = 0;
      }
    }
  }

  /** Запас для камеры собеседника, мс; null — решает браузер. */
  target(identity: string, now: number): number | null {
    const own = this.needs.get(identity);
    if (own && own.at && now - own.at < FRESH_MS) return own.target || null;
    let least = Infinity;
    for (const [id, n] of this.needs) {
      if (id !== identity && n.at && now - n.at < FRESH_MS) least = Math.min(least, n.target);
    }
    // Мерить не по кому — оставляем, что было.
    if (least === Infinity) return own?.target || null;
    return least || null;
  }
}

/** Звук догоняет задержанное видео с таким разбросом (замер 21–23.12: 350–450 мс при запасе 400). */
const SYNC_MARGIN_MS = 100;

/**
 * С какой задержки звук собеседника «застрял». Наш запас видео сам
 * подтягивает к себе звук, и при запасе 400 мс задержка вставала ровно на
 * порог 400 мс: половина включений «приём не успевает» (65 из 134 за
 * 19–23.12.2026) и 56 сбросов звука были вызваны им, а не сетью, — камеры
 * зря шли нижним слоем. Поэтому порог — выше того, что объясняет запас.
 */
export function lagLimitMs(baseMs: number, videoBuffer: number | null): number {
  return videoBuffer ? Math.max(baseMs, videoBuffer + SYNC_MARGIN_MS) : baseMs;
}

let currentMax = 0;
/** Наибольший запас сейчас, мс — для телеметрии. */
export function videoBufferMs(): number {
  return currentMax;
}

/**
 * Выставить запас приёмникам камер. Каждый такт и всем: после переподписки
 * приёмник новый, а освободившийся LiveKit отдаёт другому собеседнику вместе
 * с прежним значением.
 */
export function applyVideoBuffer(room: Room, plan: VideoBufferPlan | null, now = Date.now()): void {
  let max = 0;
  for (const participant of room.remoteParticipants.values()) {
    for (const pub of participant.trackPublications.values()) {
      if (pub.kind !== Track.Kind.Video) continue;
      const receiver = pub.track?.receiver;
      if (!receiver || !("jitterBufferTarget" in receiver)) continue;
      const want = plan && pub.source === Track.Source.Camera ? plan.target(participant.identity, now) : null;
      max = Math.max(max, want ?? 0);
      if ((receiver.jitterBufferTarget ?? null) === want) continue;
      try {
        receiver.jitterBufferTarget = want;
      } catch {
        // Приёмник уже закрыт — новый получит значение на следующем такте.
      }
    }
  }
  currentMax = max;
}
