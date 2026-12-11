import { VideoPreset, VideoPresets, type VideoResolution } from "livekit-client";
import type { Framerate, MediaQualityPreset } from "@school/shared";

/**
 * Параметры школы (§10.10 ТЗ, запрос 2026-09-14) — мягкие дефолты качества
 * камеры/демонстрации, включая явный битрейт (запрос «более гибкие
 * настройки ... выставить битрейт»). `MediaQualityPreset` даёт только
 * разрешение, fps/битрейт — отдельные поля из настроек школы, поэтому
 * берём ширину/высоту готового `VideoPresets.*`, остальное — своё.
 * 480p у LiveKit нет — ближайший `h540`.
 */
const RESOLUTION_BASE: Record<MediaQualityPreset, VideoResolution> = {
  "360p": VideoPresets.h360.resolution,
  "480p": VideoPresets.h540.resolution,
  "720p": VideoPresets.h720.resolution,
  "1080p": VideoPresets.h1080.resolution,
};

/**
 * Потолок качества (решение владельца 2026-12-12): камера не больше 720p и
 * 24 кадр/с, демонстрация не чаще 24 кадр/с — даже если в настройках школы
 * выбрано 1080p или 30 кадр/с. Выше на уроке разницы не видно, а канал и
 * процессор (особенно у телефонов учеников) платят за неё заметно.
 * Демонстрация остаётся до 1080p: на 720p мелкий текст документа нечитаем.
 */
const MAX_FPS = 24;
const MAX_CAMERA_PRESET: MediaQualityPreset = "720p";

function cappedFps(fps: Framerate): number {
  return Math.min(fps, MAX_FPS);
}

export function toVideoResolution(preset: MediaQualityPreset, fps: Framerate): VideoResolution {
  const base = preset === "1080p" ? RESOLUTION_BASE[MAX_CAMERA_PRESET] : RESOLUTION_BASE[preset];
  return { ...base, frameRate: cappedFps(fps) };
}

/**
 * `VideoEncoding` (публикация камеры) — `maxBitrate` у LiveKit в бит/с,
 * настройки школы хранят Кбит/с (человекопонятнее в UI) — конвертация тут,
 * в одном месте.
 */
export function toVideoEncoding(fps: Framerate, bitrateKbps: number): { maxBitrate: number; maxFramerate: number } {
  return { maxBitrate: bitrateKbps * 1000, maxFramerate: cappedFps(fps) };
}

/**
 * Демонстрация экрана — свой `VideoPreset` с битрейтом ИЗ настроек школы
 * (не из таблицы-заглушки — запрос 2026-09-14 «выставить битрейт»),
 * приоритет `"medium"` как у `ScreenSharePresets`/прежнего
 * `DOCUMENT_SCREEN_SHARE_PRESET`. `simulcast: false` при публикации
 * (задаётся в `ScreenShareControls.tsx`, не здесь) — см. коммит-фикс
 * «публикация демонстрации виснет на первой попытке»: пусть даже
 * произвольный битрейт, лишние вычисляемые слои симулкаста не нужны и
 * были источником зависания негоциации.
 */
export function toScreenShareEncoding(
  preset: MediaQualityPreset,
  fps: Framerate,
  bitrateKbps: number,
): VideoPreset {
  const { width, height } = RESOLUTION_BASE[preset];
  return new VideoPreset(width, height, bitrateKbps * 1000, cappedFps(fps), "medium");
}
