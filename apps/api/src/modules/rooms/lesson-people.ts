import { LESSON_PEOPLE_MAX, type LessonPeople, type ParticipantSnapshot } from "@school/shared";

/**
 * Цвета — как у плиток урока: то же правило, что `assignTints` в
 * apps/web/src/shared/ui/role-mark.tsx. Меняете там — меняйте здесь. Считает
 * сервер, чтобы не отдавать до входа имена и id, из которых цвет получается.
 */
const TINT_COUNT = 8;

function preferredTint(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % TINT_COUNT;
}

function colorKey(p: ParticipantSnapshot, lessonId: string): string {
  if (p.kind === "staff") return p.userId;
  return `guest:${lessonId}:${p.fullName.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ")}`;
}

/** Кружки экрана входа: сотрудники первыми, дальше в порядке прихода. `participants` — без невидимок. */
export function toLessonPeople(participants: readonly ParticipantSnapshot[], lessonId: string): LessonPeople {
  const here = participants
    .filter((p) => p.connected && !p.hidden)
    .sort((a, b) => Number(a.kind === "guest") - Number(b.kind === "guest") || a.joinedAt.localeCompare(b.joinedAt) || a.userId.localeCompare(b.userId));
  const used = new Array<number>(TINT_COUNT).fill(0);
  const p = here.slice(0, LESSON_PEOPLE_MAX).map((person) => {
    let best = preferredTint(colorKey(person, lessonId));
    for (let n = 1, i = best; person.kind === "guest" && n < TINT_COUNT; n++) {
      i = (i + 3) % TINT_COUNT;
      if (used[i]! < used[best]!) best = i;
    }
    used[best]! += 1;
    return `${person.kind === "guest" ? "s" : person.role === "admin" ? "a" : "t"}${best}`;
  });
  return { n: here.length, p };
}
