import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { openHint, useDeviceHelp, type HelpSlot } from "./store.js";
import "./device-help.css";

/** Обёртка кнопки урока: место для подсказки, отметка «!» и мягкий пульс. */
export function HelpMark({ slot, radius, className, children }: { slot: HelpSlot; radius: string; className?: string; children: ReactNode }) {
  const marked = useDeviceHelp((s) => s.troubles[slot] !== undefined);
  const pulse = useDeviceHelp((s) => slot === "mic" && (s.tip?.code === "talking" || (s.tip?.code === "floor" && s.tip.slot === "mic")));
  return (
    <span data-help={slot} className={cn("relative inline-flex", className)} style={{ "--dh-r": radius } as React.CSSProperties}>
      {children}
      {pulse ? <span className="dh-pulse" aria-hidden /> : null}
      {marked ? (
        <button type="button" className="dh-mark" aria-label="Что случилось и как починить" onClick={() => openHint(slot)}>
          !
        </button>
      ) : null}
    </span>
  );
}
