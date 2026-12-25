import { useEffect, useState } from "react";
import type { LessonPeople as People } from "@school/shared";

import { apiFetch } from "@/shared/api-client";
import { RoleMark, type MarkRole } from "@/shared/ui/role-mark";
import "./lesson-people.css";

const REFRESH_MS = 15_000;
const ROLES: Record<string, MarkRole> = { t: "teacher", a: "admin", s: "student" };
const plural = new Intl.PluralRules("ru");

/**
 * Кто уже на уроке — кружки под названием на экране входа (макет
 * docs/mockups/lesson-entry-people, 2026-12-25): до десяти картинок и «+N».
 *
 * Украшение, а не часть входа: грузится последним (`DeviceCheckScreen`),
 * спрашивает сервер с низким приоритетом и только пока страница на виду.
 * Не ответил — прежние кружки остаются, об ошибке не сообщаем.
 */
export default function LessonPeople({ path }: { path: string }) {
  const [people, setPeople] = useState<People | null>(null);

  useEffect(() => {
    let stopped = false;
    let busy = false;
    let askedAt = 0;
    const ask = async () => {
      if (busy || document.hidden) return;
      busy = true;
      askedAt = Date.now();
      try {
        const next = await apiFetch<People>(path, { priority: "low" }, false);
        if (!stopped) setPeople(next);
      } catch {
        // спросим в следующий раз
      } finally {
        busy = false;
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), REFRESH_MS);
    const onVisible = () => {
      if (Date.now() - askedAt >= REFRESH_MS) void ask();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path]);

  if (!people?.n) return null;
  const more = people.n - people.p.length;
  return (
    <div className="le-here">
      <div className="le-people" role="img" aria-label={`На уроке ${people.n} ${plural.select(people.n) === "few" ? "человека" : "человек"}`}>
        {people.p.map((person, i) => (
          <span key={i} style={{ background: `var(--tint-${person[1]})` }}>
            {/* Высота — от размера кружка: `fit` 72.8 % даёт диск 47,5 %, как у `UserAvatar`. */}
            <RoleMark role={ROLES[person[0]!] ?? "student"} disc={100} fit={72.8} />
          </span>
        ))}
        {more > 0 ? <span className="more">+{more}</span> : null}
      </div>
    </div>
  );
}
