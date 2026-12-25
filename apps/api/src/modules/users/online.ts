import { redis } from "../../db/redis.js";
import * as repo from "./repo.js";

/**
 * «Кто сейчас в сети» (раздел «Платформа»). Отметка живёт в Redis и гаснет
 * сама; открытая вкладка подтверждает её раз в минуту (`GET /auth/ping`),
 * любой другой запрос с токеном — тоже. Заодно не чаще раза в минуту
 * обновляется `users.last_seen_at`: по продлению сессии он отставал на 15 минут.
 */
const ONLINE_TTL_SECONDS = 150;
const SAVE_EVERY_SECONDS = 60;
const key = (userId: string) => `online:${userId}`;

export async function touchOnline(userId: string): Promise<void> {
  await redis.set(key(userId), "1", "EX", ONLINE_TTL_SECONDS);
  if ((await redis.set(`online-saved:${userId}`, "1", "EX", SAVE_EVERY_SECONDS, "NX")) === "OK") {
    await repo.touchLastSeen(userId);
  }
}

export async function listOnlineIds(): Promise<string[]> {
  const ids: string[] = [];
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", key("*"), "COUNT", 500);
    cursor = next;
    ids.push(...keys.map((k) => k.slice(key("").length)));
  } while (cursor !== "0");
  return [...new Set(ids)];
}
