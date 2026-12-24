import { useLessonPrefs } from "./lesson-prefs.js";

/**
 * Звуковые сигналы урока: вход и выход участника, сообщение в чате, поднятая
 * рука. Файлы лежат в `public/sounds` (правило CLAUDE.md — никаких чужих CDN,
 * всё в бандле). Какие включены и насколько громкие — «Настройки урока».
 */

type Signal = "joined" | "left" | "chat" | "hand";

const SOUND_URL: Record<Signal, string> = {
  joined: "/sounds/participant-joined.mp3",
  left: "/sounds/participant-left.mp3",
  chat: "/sounds/chat-message.mp3",
  hand: "/sounds/hand-raised.mp3",
};

/** Не чаще одного сигнала за этот срок: при массовом входе класса — один звук, а не 30. */
const MIN_GAP_MS = 3_000;
const lastPlayedAt = { presence: 0, chat: 0, hand: 0 };

/** Динамики, выбранные в уроке: сигналы идут туда же, куда голоса. */
let sinkId = "";
export function setSignalOutput(deviceId: string | null): void {
  sinkId = deviceId ?? "";
}

/** Сыграть звук сейчас, без ограничения частоты, — для сигналов и проверок в настройках. */
export async function playSound(url: string, volume = 1, output = sinkId): Promise<HTMLAudioElement> {
  const audio = new Audio(url) as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  audio.volume = Math.min(1, Math.max(0, volume));
  if (output && typeof audio.setSinkId === "function") await audio.setSinkId(output).catch(() => undefined);
  // Автоплей может быть заблокирован браузером вне жеста пользователя —
  // тогда просто нет звука, урок это не должно ронять.
  await audio.play().catch(() => undefined);
  return audio;
}

export function playSignalSample(): Promise<HTMLAudioElement> {
  return playSound(SOUND_URL.joined, useLessonPrefs.getState().signalVolume / 100);
}

/** Проверка динамиков — на полной громкости, она не зависит от громкости сигналов. */
export function playSpeakerTest(output?: string): Promise<HTMLAudioElement> {
  return playSound(SOUND_URL.joined, 1, output);
}

/** Сигнал урока, если человек его не выключил. */
export function playLessonSignal(signal: Signal, isTeacher: boolean): void {
  const prefs = useLessonPrefs.getState();
  const on =
    signal === "chat"
      ? (prefs.chatSound ?? isTeacher)
      : signal === "hand"
        ? isTeacher && prefs.handSound
        : (prefs.joinSound ?? isTeacher);
  if (!on || prefs.signalVolume === 0) return;
  const group = signal === "joined" || signal === "left" ? "presence" : signal;
  const now = Date.now();
  if (now - lastPlayedAt[group] < MIN_GAP_MS) return;
  lastPlayedAt[group] = now;
  void playSound(SOUND_URL[signal], prefs.signalVolume / 100);
}
