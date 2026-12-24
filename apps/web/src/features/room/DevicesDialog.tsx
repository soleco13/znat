import { useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { SoundCheck } from "./device-help/SoundCheck.js";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

type DeviceFieldProps = {
  id: string;
  label: string;
  devices: MediaDeviceInfo[];
  value: string;
  onChange: (deviceId: string) => void;
  disabled?: boolean;
};

/** Окно «Устройства» на входе в урок: камера, микрофон, звук и две проверки (`children`). */
export function DevicesDialog({
  open,
  onOpenChange,
  fields,
  outputs,
  outputId,
  onOutput,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fields: DeviceFieldProps[];
  /** Куда может играть звук — для «Проверить звук». */
  outputs: readonly { id: string; name: string }[];
  outputId: string | null;
  onOutput: (id: string) => void;
  children: ReactNode;
}) {
  const [checking, setChecking] = useState(false);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-scrim/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="lesson-entry le-dlg" aria-describedby={undefined}>
          <div className="le-dlg-head">
            <DialogPrimitive.Title>Устройства</DialogPrimitive.Title>
            <DialogPrimitive.Close className="le-x" aria-label="Закрыть">
              <X className="size-5" aria-hidden />
            </DialogPrimitive.Close>
          </div>
          <div className="le-fields">
            {fields.map((field) => (
              <DeviceField key={field.id} {...field} />
            ))}
          </div>
          <div className="le-two">
            {children}
            <button type="button" className="le-btn soft" onClick={() => setChecking(true)} disabled={checking} aria-busy={checking}>
              {checking ? "Играет…" : "Проверить звук"}
            </button>
          </div>
          {checking ? (
            <div className="le-check">
              <SoundCheck outputs={outputs} currentId={outputId} onPick={onOutput} onDone={() => setChecking(false)} />
            </div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Выбор устройства. До разрешения браузер отдаёт устройства без id — таких в списке не показываем. */
function DeviceField({ id, label, devices, value, onChange, disabled = false }: DeviceFieldProps) {
  const known = devices.filter((d) => d.deviceId);
  return (
    <div className="le-field">
      <label htmlFor={id}>{label}</label>
      <Select value={value} onValueChange={onChange} disabled={disabled || known.length === 0}>
        <SelectTrigger id={id} className="le-select">
          <SelectValue placeholder={known.length ? "По умолчанию" : "Не найдено"} />
        </SelectTrigger>
        <SelectContent>
          {known.map((d) => (
            <SelectItem key={d.deviceId} value={d.deviceId}>
              {d.label || label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
