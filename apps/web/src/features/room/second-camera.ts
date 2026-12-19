import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { ParticipantSnapshot } from "@school/shared";

/**
 * Две камеры на телефоне в горизонтальном положении. Первая — учитель, всегда
 * на месте. Вторая — своя; пока отвечает другой ученик, на её месте он, потом
 * своя возвращается сама. Третьей нет при любом числе участников.
 */

/** Столько нужно говорить, чтобы занять окно: кашель и скрип стула не в счёт. */
export const CONFIRM_MS = 600;
/** Столько тишины, чтобы освободить окно: пауза между фразами не в счёт. */
export const RELEASE_MS = 2_500;
/** Меньше этого ответившего не показываем, чтобы окно не мелькало. */
export const MIN_SHOW_MS = 3_000;
/** LiveKit обновляет список говорящих раз в ~400 мс — такой провал речь не прерывает. */
const GAP_MS = 450;

export interface AnswerState {
  /** Кто отвечает; `null` — в окне своя камера. */
  shownId: string | null;
  shownSince: number;
  /** С какого момента показанный молчит. */
  quietSince: number | null;
  /** Начало речи каждого и когда он замолчал (`null` — говорит сейчас). */
  heard: ReadonlyMap<string, { since: number; stoppedAt: number | null }>;
}

export const NO_ANSWER: AnswerState = { shownId: null, shownSince: 0, quietSince: null, heard: new Map() };

/**
 * Один шаг: кто говорит сейчас → кого показывать. Первый подтверждённый держит
 * окно, пока не замолчит; заговорившие вместе с ним ждут. `wakeAt` — когда
 * пересчитать, если список говорящих не изменится.
 */
export function stepAnswer(
  prev: AnswerState,
  speaking: readonly string[],
  now: number,
): { state: AnswerState; wakeAt: number | null } {
  const heard = new Map<string, { since: number; stoppedAt: number | null }>();
  for (const [id, h] of prev.heard) {
    const stoppedAt = h.stoppedAt ?? now;
    if (now - stoppedAt < GAP_MS) heard.set(id, { since: h.since, stoppedAt });
  }
  for (const id of speaking) heard.set(id, { since: heard.get(id)?.since ?? now, stoppedAt: null });

  let { shownId, shownSince, quietSince } = prev;
  const wakes: number[] = [];
  if (shownId !== null) {
    quietSince = speaking.includes(shownId) ? null : (quietSince ?? now);
    if (quietSince !== null) {
      const freeAt = Math.max(quietSince + RELEASE_MS, shownSince + MIN_SHOW_MS);
      if (now >= freeAt) {
        shownId = null;
        quietSince = null;
      } else wakes.push(freeAt);
    }
  }
  if (shownId === null) {
    let first: { id: string; since: number } | null = null;
    for (const id of speaking) {
      const since = heard.get(id)!.since;
      if (now - since < CONFIRM_MS) wakes.push(since + CONFIRM_MS);
      else if (!first || since < first.since) first = { id, since };
    }
    if (first) {
      shownId = first.id;
      shownSince = now;
    }
  }
  return { state: { shownId, shownSince, quietSince, heard }, wakeAt: wakes.length ? Math.min(...wakes) : null };
}

/** Кто из учеников отвечает. `speaking` — только те, кому можно занять окно. */
export function useAnsweringId(speaking: readonly string[], enabled: boolean): string | null {
  const state = useRef<AnswerState>(NO_ANSWER);
  const [shownId, setShownId] = useState<string | null>(null);
  const key = enabled ? speaking.join("|") : "";
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ids = key ? key.split("|") : [];
    const run = () => {
      const { state: next, wakeAt } = stepAnswer(state.current, ids, Date.now());
      state.current = next;
      setShownId(next.shownId);
      timer = wakeAt === null ? null : setTimeout(run, Math.max(20, wakeAt - Date.now()));
    };
    run();
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [key]);
  return shownId;
}

/** Ручной выбор ученика — память вкладки: переживает поворот экрана и смену режима. */
export const useSecondCameraStore = create<{
  pinnedId: string | null;
  collapsed: boolean;
  setPinned: (id: string | null) => void;
  setCollapsed: (collapsed: boolean) => void;
}>((set) => ({
  pinnedId: null,
  collapsed: false,
  setPinned: (pinnedId) => set({ pinnedId }),
  setCollapsed: (collapsed) => set({ collapsed }),
}));

const isStaff = (p: ParticipantSnapshot) => p.kind === "staff" || p.cohost === true;

/** Учитель в первом окне: у самого учителя — он сам, у ученика — учитель урока. */
export function teacherOf(tiles: ParticipantSnapshot[], selfId: string | undefined): ParticipantSnapshot | undefined {
  const self = tiles.find((p) => p.userId === selfId);
  if (self && isStaff(self)) return self;
  const staff = tiles.filter((p) => isStaff(p));
  return staff.find((p) => p.role === "teacher") ?? staff[0];
}

/** Кто может занять второе окно, заговорив: другие ученики. */
export const canAnswer = (p: ParticipantSnapshot, selfId: string | undefined) => !isStaff(p) && p.userId !== selfId;

export type SecondReason = "pinned" | "shared-pin" | "answering" | "default";

/**
 * Второе окно: закреплённый самим человеком → закреплённый учителем для всех →
 * отвечающий → своя камера. Учителю «своей» во втором окне показывать незачем
 * (она в первом), поэтому остаётся последний отвечавший или первый ученик.
 */
export function pickSecond(
  tiles: ParticipantSnapshot[],
  selfId: string | undefined,
  ids: { pinnedId: string | null; answeringId: string | null; lastAnswerId: string | null },
): { participant: ParticipantSnapshot; reason: SecondReason } | null {
  const teacher = teacherOf(tiles, selfId);
  const rest = tiles.filter((p) => p.userId !== teacher?.userId);
  const by = (id: string | null) => (id ? rest.find((p) => p.userId === id) : undefined);
  const pinned = by(ids.pinnedId);
  if (pinned) return { participant: pinned, reason: "pinned" };
  const shared = rest.find((p) => p.pinned);
  if (shared) return { participant: shared, reason: "shared-pin" };
  const answering = by(ids.answeringId);
  if (answering) return { participant: answering, reason: "answering" };
  const fallback = rest.find((p) => p.userId === selfId) ?? by(ids.lastAnswerId) ?? rest[0];
  return fallback ? { participant: fallback, reason: "default" } : null;
}
