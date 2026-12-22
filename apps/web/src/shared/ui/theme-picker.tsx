import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";

import { cn } from "@/lib/utils";
import { setThemeMode, useThemeMode, type ThemeMode } from "../theme.js";

const TITLE: Record<ThemeMode, string> = { auto: "Авто", dark: "Тёмная", light: "Светлая" };

/** «Авто / Тёмная / Светлая»: меняется сразу. «Авто» — как в системе. */
export function ThemePicker({ label, labelledBy, className }: { label?: string; labelledBy?: string; className?: string }) {
  const mode = useThemeMode((s) => s.mode);
  return (
    <RadioGroupPrimitive.Root
      aria-label={label}
      aria-labelledby={labelledBy}
      value={mode}
      onValueChange={(v) => setThemeMode(v as ThemeMode)}
      className={cn("grid w-full grid-cols-3 gap-1 rounded-full bg-secondary p-1", className)}
    >
      {(Object.keys(TITLE) as ThemeMode[]).map((m) => (
        <RadioGroupPrimitive.Item
          key={m}
          value={m}
          title={m === "auto" ? "Как в системе" : undefined}
          className="h-11 rounded-full text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:bg-ink data-[state=checked]:text-white md:h-10"
        >
          {TITLE[m]}
        </RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
