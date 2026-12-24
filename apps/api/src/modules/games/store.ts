import { redis } from "../../db/redis.js";
import type { GameState } from "./engine.js";

/**
 * Состояние игры в Redis. Меняется сравнением версии: два нажатия в одну
 * миллисекунду не затрут друг друга.
 */

const TTL_SECONDS = 6 * 60 * 60;
const ACTIVE_KEY = "games:active";

const key = (lessonId: string): string => `room:${lessonId}:game`;

const SAVE_SCRIPT = `
local raw = redis.call("GET", KEYS[1])
if ARGV[1] == "" then
  if raw then return 0 end
else
  if not raw or tostring(cjson.decode(raw).version) ~= ARGV[1] then return 0 end
end
redis.call("SET", KEYS[1], ARGV[2], "EX", ARGV[3])
redis.call("SADD", KEYS[2], ARGV[4])
return 1
`;

/**
 * cjson не различает пустой объект и пустой список, поэтому Redis читает
 * JSON только ради номера версии, а разбирает его приложение.
 */
export async function load(lessonId: string): Promise<GameState | null> {
  const raw = await redis.get(key(lessonId));
  return raw ? (JSON.parse(raw) as GameState) : null;
}

/** `expected === null` — создать, только если игры ещё нет. */
export async function save(lessonId: string, expected: number | null, state: GameState): Promise<boolean> {
  const ok = await redis.eval(
    SAVE_SCRIPT,
    2,
    key(lessonId),
    ACTIVE_KEY,
    expected === null ? "" : String(expected),
    JSON.stringify(state),
    TTL_SECONDS,
    lessonId,
  );
  return ok === 1;
}

export async function remove(lessonId: string): Promise<void> {
  await redis.multi().del(key(lessonId)).srem(ACTIVE_KEY, lessonId).exec();
}

export async function activeLessons(): Promise<string[]> {
  return redis.smembers(ACTIVE_KEY);
}

export async function forget(lessonId: string): Promise<void> {
  await redis.srem(ACTIVE_KEY, lessonId);
}
