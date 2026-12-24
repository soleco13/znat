/** Список устройств с настоящими именами. Без LiveKit: этим пользуется и лёгкий экран входа. */

export type DeviceKind = "audioinput" | "videoinput" | "audiooutput";

export interface DeviceOption {
  id: string;
  name: string;
  /** Его берёт система, пока человек не выбрал сам. */
  system: boolean;
  /** Что отдавать LiveKit: у системного — `default`, чтобы шёл за выбором в системе. */
  switchId: string;
}

const FALLBACK_NAME: Record<DeviceKind, string> = {
  audioinput: "Микрофон",
  videoinput: "Камера",
  audiooutput: "Динамики",
};

/** «HD Webcam (046d:0825)» → «HD Webcam»: номер производителя человеку ничего не говорит. */
const cleanName = (label: string) => label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, "").trim();

/**
 * Chrome кроме самих устройств отдаёт ещё «По умолчанию – <имя>» и «Связь –
 * <имя>». Это те же устройства: в списке их не повторяем, а настоящее
 * помечаем системным. Где таких записей нет — системное первое в списке.
 */
export function deviceOptions(list: readonly MediaDeviceInfo[], kind: DeviceKind): DeviceOption[] {
  const all = list.filter((d) => d.kind === kind && d.deviceId !== "");
  const byDefault = all.find((d) => d.deviceId === "default");
  const real = all.filter((d) => d.deviceId !== "default" && d.deviceId !== "communications");
  const system = byDefault
    ? (real.find((d) => d.label !== "" && byDefault.label.endsWith(d.label)) ??
      real.find((d) => d.groupId !== "" && d.groupId === byDefault.groupId))
    : real[0];
  const options = real.map((d) => ({
    id: d.deviceId,
    name: cleanName(d.label) || FALLBACK_NAME[kind],
    system: d === system,
    switchId: d === system && byDefault ? "default" : d.deviceId,
  }));
  if (byDefault && !system) {
    const name = cleanName(byDefault.label.replace(/^[^–-]+\s[–-]\s/, "")) || FALLBACK_NAME[kind];
    options.unshift({ id: "default", name, system: true, switchId: "default" });
  }
  return options.sort((a, b) => Number(b.system) - Number(a.system));
}

/** Нужного нет (отключили) или выбора не было — работает системное. */
export function findDevice(options: readonly DeviceOption[], id: string | null | undefined): DeviceOption | null {
  return options.find((o) => o.id === id) ?? options.find((o) => o.system) ?? options[0] ?? null;
}
