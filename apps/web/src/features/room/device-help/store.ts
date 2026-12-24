import { create } from "zustand";
import type { DeviceIssue } from "@school/shared";

import type { AccessFailure } from "./access.js";

/**
 * Подсказки про устройства (макет docs/mockups/device-help, 2026-12-24).
 * `troubles` — что не работает сейчас: живёт, пока не починится, и держит
 * отметку «!» на кнопке. `tip` — разовая подсказка без неполадки. На экране
 * всегда не больше одной.
 */
export type HelpSlot = "mic" | "cam" | "snd" | "scr";
export type TroubleCode = AccessFailure | "lost" | "silent" | "black" | "call" | "blocked";
export interface Trouble {
  code: TroubleCode;
  /** Сами починить не смогли — предлагаем другое устройство. */
  gaveUp?: boolean;
}

export type Tip =
  | { code: "talking" }
  | { code: "floor"; slot: "mic" | "cam" }
  | { code: "hand-raised" }
  | { code: "quiet" }
  | { code: "unplugged"; name: string | null; headphones: boolean }
  | { code: "plugged"; name: string; inputId: string | null; outputId: string }
  | { code: "ok"; slot: HelpSlot; text: string };

export type HelpDialog = { reason: "browser" | "system"; slots: ("mic" | "cam" | "scr")[] };

/** Микрофон важнее камеры, камера важнее остального. */
const RANK: Record<HelpSlot, number> = { mic: 3, cam: 2, snd: 1, scr: 0 };

interface HelpState {
  troubles: Partial<Record<HelpSlot, Trouble>>;
  open: HelpSlot | null;
  tip: Tip | null;
  picking: boolean;
  dialog: HelpDialog | null;
  /** Растёт с каждым показом — для анимации и отсчёта времени. */
  shown: number;
}

const EMPTY: HelpState = { troubles: {}, open: null, tip: null, picking: false, dialog: null, shown: 0 };

export const useDeviceHelp = create<HelpState>(() => EMPTY);
const set = useDeviceHelp.setState;
const get = useDeviceHelp.getState;

/** `quiet` — только отметка на кнопке, без подсказки. */
export function raiseTrouble(slot: HelpSlot, trouble: Trouble, quiet = false): void {
  set((s) => {
    const troubles = { ...s.troubles, [slot]: trouble };
    const current = s.open;
    const outranked = current !== null && current !== slot && s.troubles[current] !== undefined && RANK[current] > RANK[slot] && slot !== "scr";
    if (quiet || outranked) return { troubles };
    return { troubles, open: slot, tip: null, picking: false, shown: s.shown + 1 };
  });
}

export function clearTrouble(slot: HelpSlot): boolean {
  const had = get().troubles[slot] !== undefined;
  if (!had) return false;
  set((s) => {
    const troubles = { ...s.troubles };
    delete troubles[slot];
    const mine = s.open === slot;
    const dialog = s.dialog?.slots.some((d) => d === slot) ? null : s.dialog;
    return { troubles, dialog, open: mine ? null : s.open, picking: mine ? false : s.picking };
  });
  return true;
}

/** Починилось: подсказка уходит, на три секунды — «Вас слышно». */
export function fixed(slot: HelpSlot, text: string): void {
  if (clearTrouble(slot)) showTip({ code: "ok", slot, text });
}

export function showTip(tip: Tip): void {
  set((s) => {
    // Человек сейчас разбирается с неполадкой — мелочь не перебивает.
    if ((s.open || s.dialog) && tip.code !== "ok" && tip.code !== "floor" && tip.code !== "hand-raised") return s;
    return { tip, open: null, picking: false, shown: s.shown + 1 };
  });
}

export function hideTip(code?: Tip["code"]): void {
  if (!code || get().tip?.code === code) set((s) => (s.tip ? { tip: null, picking: false } : s));
}

/** Свернуть: неполадка остаётся отметкой на кнопке. */
export const foldHint = (): void => set({ open: null, tip: null, picking: false });
export const openHint = (slot: HelpSlot): void =>
  set((s) => (s.troubles[slot] ? { open: slot, tip: null, picking: false, shown: s.shown + 1 } : s));
export const startPicking = (): void => set((s) => ({ picking: true, shown: s.shown + 1 }));
export const openHelpDialog = (dialog: HelpDialog | null): void => set({ dialog });
export const resetDeviceHelp = (): void => set({ ...EMPTY });

const ISSUE: Partial<Record<HelpSlot, Partial<Record<TroubleCode, DeviceIssue>>>> = {
  mic: { denied: "mic_denied", dismissed: "mic_denied", system: "mic_denied", missing: "mic_missing", busy: "mic_busy", call: "mic_busy", failed: "mic_busy", lost: "mic_lost", silent: "mic_silent" },
  cam: { denied: "cam_denied", dismissed: "cam_denied", system: "cam_denied", missing: "cam_missing", busy: "cam_busy", failed: "cam_busy", lost: "cam_lost", black: "cam_black" },
  snd: { blocked: "sound_blocked" },
};

/** Что сказать учителю: одна, самая важная неполадка. */
export function mainIssue(troubles: HelpState["troubles"]): { slot: HelpSlot; issue: DeviceIssue } | null {
  for (const slot of ["mic", "cam", "snd"] as const) {
    const code = troubles[slot]?.code;
    const issue = code && ISSUE[slot]?.[code];
    if (issue) return { slot, issue };
  }
  return null;
}
