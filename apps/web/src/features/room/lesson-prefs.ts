import { create } from "zustand";
import type { NoiseSuppressionMode } from "@school/shared";

/**
 * Личные настройки урока на этом устройстве (окно «Настройки урока»,
 * 2026-12-22): вид, сигналы, шумоподавление. Живут между уроками.
 * ИСКЛЮЧЕНИЕ из правила «без localStorage» (CLAUDE.md) — решение владельца
 * 2026-12-22: только настройки интерфейса, ни токенов, ни данных урока.
 * Выбранные устройства — отдельно, в `rejoin-state.ts` (`JoinDefaults`).
 */
export interface LessonPrefs {
  /** Свою камеру человек видит как в зеркале; остальные — без отражения. */
  mirror: boolean;
  /** Своя плитка в сетке камер (пока в уроке есть кто-то ещё). */
  selfView: boolean;
  layout: "grid" | "speaker";
  hotkeys: boolean;
  /** Громкость сигналов, 0–100. Звук начала записи не трогаем: это предупреждение. */
  signalVolume: number;
  /** `null` — человек не выбирал: у учителя включено, у ученика выключено (как было до настроек). */
  joinSound: boolean | null;
  chatSound: boolean | null;
  handSound: boolean;
  /** `null` — как решила школа. */
  noise: NoiseSuppressionMode | null;
}

const DEFAULTS: LessonPrefs = {
  mirror: true,
  selfView: true,
  layout: "grid",
  hotkeys: true,
  signalVolume: 100,
  joinSound: null,
  chatSound: null,
  handSound: true,
  noise: null,
};

const KEY = "matis.room.prefs";

const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const boolOrNull = (v: unknown) => (typeof v === "boolean" ? v : null);

/** Чужое, старое или испорченное значение поля — берём обычное, остальные поля не теряем. */
export function parseLessonPrefs(raw: string | null): LessonPrefs {
  let v: Partial<Record<keyof LessonPrefs, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed === "object" && parsed !== null) v = parsed;
  } catch {
    // Испорченная запись — обычные настройки.
  }
  const volume = v.signalVolume;
  const noise = v.noise;
  return {
    mirror: bool(v.mirror, DEFAULTS.mirror),
    selfView: bool(v.selfView, DEFAULTS.selfView),
    layout: v.layout === "speaker" ? "speaker" : "grid",
    hotkeys: bool(v.hotkeys, DEFAULTS.hotkeys),
    signalVolume:
      typeof volume === "number" && volume >= 0 && volume <= 100 ? volume : DEFAULTS.signalVolume,
    joinSound: boolOrNull(v.joinSound),
    chatSound: boolOrNull(v.chatSound),
    handSound: bool(v.handSound, DEFAULTS.handSound),
    noise: noise === "auto" || noise === "strong" || noise === "standard" || noise === "off" ? noise : null,
  };
}

function load(): LessonPrefs {
  try {
    return parseLessonPrefs(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULTS;
  }
}

export const useLessonPrefs = create<LessonPrefs>(() => load());

export function setLessonPrefs(patch: Partial<LessonPrefs>): void {
  useLessonPrefs.setState(patch);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(useLessonPrefs.getState()));
  } catch {
    // Нет хранилища — настройки живут до закрытия страницы.
  }
}
