import { create } from "zustand";
import type { ClientRoomMessage, DeviceIssue, ServerRoomMessage } from "@school/shared";

/**
 * Неполадки участников для списка у учителя: ученик сам сообщает причину, а
 * «Помочь» снова открывает подсказку у него. Включить чужой микрофон нельзя.
 */
export const ISSUE_TEXT: Record<DeviceIssue, string> = {
  mic_denied: "Нет доступа к микрофону",
  mic_missing: "Нет микрофона",
  mic_busy: "Микрофон занят",
  mic_silent: "Микрофон молчит",
  mic_lost: "Микрофон отключился",
  cam_denied: "Нет доступа к камере",
  cam_missing: "Нет камеры",
  cam_busy: "Камера не отвечает",
  cam_black: "Камера ничего не видит",
  cam_lost: "Камера отключилась",
  sound_blocked: "Не слышит урок",
};

interface PeerIssue {
  issue: DeviceIssue;
  helped: boolean;
}
export const usePeerIssues = create<{ byUser: Readonly<Record<string, PeerIssue>> }>(() => ({ byUser: {} }));

let send: ((message: ClientRoomMessage) => void) | null = null;
export function setDeviceSocketSender(next: ((message: ClientRoomMessage) => void) | null): void {
  send = next;
}
export function sendDeviceState(to: string, issue: DeviceIssue | null): void {
  send?.({ type: "device_state", to, issue });
}

export function helpParticipant(userId: string): void {
  send?.({ type: "device_help", to: userId });
  usePeerIssues.setState((s) => {
    const known = s.byUser[userId];
    return known ? { byUser: { ...s.byUser, [userId]: { ...known, helped: true } } } : s;
  });
}

let onHelp: ((from: string) => void) | null = null;
export function setHelpListener(listener: ((from: string) => void) | null): void {
  onHelp = listener;
}

/** Сообщения `/ws` урока, которые предназначены подсказкам. */
export function handleDeviceMessage(message: ServerRoomMessage): boolean {
  if (message.type === "device_help") {
    onHelp?.(message.from);
    return true;
  }
  if (message.type !== "device_state") return false;
  const { from, issue } = message;
  usePeerIssues.setState((s) => {
    const byUser = { ...s.byUser };
    // Та же неполадка пришла повторно — «Подсказка уже у ученика» не сбрасываем.
    if (issue) byUser[from] = { issue, helped: byUser[from]?.issue === issue && byUser[from].helped };
    else delete byUser[from];
    return { byUser };
  });
  return true;
}
