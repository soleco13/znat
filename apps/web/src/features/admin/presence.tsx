import { seenText } from "./format.js";

/** «● в сети» или когда был в последний раз — справа в строке списка. */
export function Seen({ online, at, count }: { online: boolean; at: string | null; count?: number }) {
  return online ? (
    <span className="net">{count && count > 1 ? `в сети ${count}` : "в сети"}</span>
  ) : (
    <span className="s m seen">{seenText(at)}</span>
  );
}
