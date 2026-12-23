import type { ParticipantSnapshot } from "@school/shared";

/** Кто может вести доску: персонал и внешний участник с правами учителя. Невидимый администратор — зритель. */
export function boardLeadIds(participants: readonly ParticipantSnapshot[]): string[] {
  return participants.filter((p) => (p.kind === "staff" || p.cohost === true) && !p.hidden).map((p) => p.userId);
}
