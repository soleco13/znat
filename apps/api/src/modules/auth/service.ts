import { randomUUID, randomBytes, createHash, createCipheriv, createDecipheriv } from "node:crypto";
import argon2 from "argon2";
import { SignJWT, jwtVerify } from "jose";
import { accessTokenPayloadSchema, type AccessTokenPayload, type Role } from "@school/shared";
import { redis } from "../../db/redis.js";
import { env } from "../../plugins/env.js";
import * as mailService from "../mail/service.js";
import * as membershipsService from "../memberships/service.js";
import { AppError } from "../../plugins/errors.js";
import * as repo from "./repo.js";
import { logTaskFailure } from "../../plugins/logger.js";

const ACCESS_TOKEN_TTL = "15m";
const REFRESH_TOKEN_TTL_DAYS = 30;
/** Окно, в которое повторное предъявление только что ротированного refresh-токена считается гонкой вкладок, а не кражей. */
const REFRESH_REUSE_GRACE_MS = 30_000;
/**
 * Окно, в которое повторное предъявление ротированного токена отдаёт уже
 * выданного преемника, пока тот ещё не использован. Ответ на refresh может
 * потеряться на плохой сети: сервер ротировал, клиент об этом не узнал и
 * через минуту-другую приходит со старым токеном. Раньше это считалось
 * кражей — цепочку отзывали, учителя выбрасывало из урока.
 */
const REFRESH_REPLAY_WINDOW_MS = 5 * 60_000;

const accessSecret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function issueAccessToken(payload: AccessTokenPayload): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(accessSecret);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, accessSecret);
  return accessTokenPayloadSchema.parse(payload);
}

const replayKey = (oldHash: string) => `auth:rt-replay:${oldHash}`;

/**
 * Преемник хранится зашифрованным ключом из самого старого токена: в БД
 * лежит только его хэш, так что расшифровать запись может лишь тот, кто
 * предъявил старый токен, — утечка Redis токенов не раскрывает.
 */
function replayCipherKey(oldToken: string): Buffer {
  return createHash("sha256").update(`rt-replay|${oldToken}`).digest();
}

async function rememberSuccessor(oldToken: string, oldHash: string, successor: string): Promise<void> {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", replayCipherKey(oldToken), iv);
  const ct = Buffer.concat([cipher.update(successor, "utf8"), cipher.final()]);
  const value = [iv, cipher.getAuthTag(), ct].map((b) => b.toString("base64url")).join(".");
  try {
    await redis.set(replayKey(oldHash), value, "PX", REFRESH_REPLAY_WINDOW_MS);
  } catch {
    // Без записи повтор старым токеном пойдёт прежним путём (окно гонки).
  }
}

async function recallSuccessor(oldToken: string, oldHash: string, successorHash: string): Promise<string | null> {
  let value: string | null;
  try {
    value = await redis.get(replayKey(oldHash));
  } catch {
    return null;
  }
  if (!value) return null;
  const [iv, tag, ct] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  if (!iv || !tag || !ct) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", replayCipherKey(oldToken), iv);
    decipher.setAuthTag(tag);
    const successor = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    return hashOpaqueToken(successor) === successorHash ? successor : null;
  } catch {
    return null;
  }
}

async function issueRefreshToken(userId: string, familyId: string, schoolId: string | null) {
  const token = randomBytes(48).toString("base64url");
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  await repo.insertRefreshToken({
    userId,
    familyId,
    tokenHash: hashOpaqueToken(token),
    expiresAt,
    schoolId,
  });
  return { token, expiresAt };
}

/**
 * Э15.1: пространство сессии — запрошенное, если членство в нём действует,
 * иначе последнее использованное. До переноса в членство (или если его
 * нет) — домашнее `users.school_id/role`, как раньше.
 */
/** Э15.4: супер-админ — адрес из `SUPER_ADMIN_EMAILS` (тот же список, что у раздела «Платформа»). */
function isSuperAdmin(user: { email?: string | null }): boolean {
  return Boolean(user.email && env.SUPER_ADMIN_EMAILS.includes(user.email.toLowerCase()));
}

async function spaceFor(user: { id: string; schoolId: string; role: string; email?: string | null }, preferred: string | null | undefined) {
  const superAdmin = isSuperAdmin(user);
  const found = await membershipsService.resolveSpace(user.id, preferred, superAdmin);
  if (found) return superAdmin ? { ...found, superAdmin: true as const } : found;
  // Членство было, но везде прекращено — доступа нет; в «домашнюю» школу не откатываемся.
  if (!user.schoolId || (await membershipsService.hasAnyMembership(user.id))) {
    throw new AppError(401, "invalid_credentials", "Нет доступных пространств: членство прекращено или пространство заблокировано");
  }
  const role = user.role as Role;
  return { schoolId: user.schoolId, role, roles: [role] };
}

/** Пользователь в ответах `/auth/*`: школа и роли — выбранного пространства. */
function inSpace<T extends object>(user: T, space: { schoolId: string; role: Role; roles: Role[] }) {
  return { ...user, schoolId: space.schoolId, role: space.role, roles: space.roles };
}

/** Поля пространства в access-токене (без лишнего из объекта пространства). */
const claims = (space: { schoolId: string; role: Role; roles: Role[]; superAdmin?: true }) => ({
  schoolId: space.schoolId,
  role: space.role,
  roles: space.roles,
  ...(space.superAdmin ? { superAdmin: true } : {}),
});

/**
 * Э14.1 — минт новой сессии (access + refresh, новая `familyId`) для уже
 * аутентифицированного пользователя. Общая точка для `login()` и
 * подтверждения почты при self-signup (`registration` модуль) — токены не
 * дублируются в двух местах.
 */
export async function issueSessionForUser<T extends { id: string; schoolId: string; role: string; isActive: boolean; email?: string | null }>(
  user: T,
  preferredSchoolId?: string | null,
) {
  // Последний рубеж для всех путей входа: подтверждение почты раньше
  // выдавало сессию отключённому админом аккаунту.
  if (!user.isActive) {
    throw new AppError(401, "invalid_credentials", "Пользователь недоступен");
  }
  await repo.touchLastLogin(user.id);

  const familyId = randomUUID();
  const space = await spaceFor(user, preferredSchoolId);
  await membershipsService.touch(user.id, space.schoolId);
  const accessToken = await issueAccessToken({ sub: user.id, ...claims(space) });
  const refresh = await issueRefreshToken(user.id, familyId, space.schoolId);

  return { accessToken, refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt, user: inSpace(user, space) };
}

/**
 * Подбор пароля к одному аккаунту с разных IP лимит по IP не сдерживает —
 * считаем неудачи на сам email: 10 за 15 минут, дальше 429 до конца окна.
 * Проверка до argon2: перебор ещё и не жжёт CPU на хэширование.
 */
const LOGIN_FAILURES_LIMIT = 10;
const LOGIN_FAILURES_WINDOW_SECONDS = 15 * 60;

function loginFailuresKey(email: string): string {
  return `login:fail:${email}`;
}

async function assertLoginNotThrottled(email: string): Promise<void> {
  let failures = 0;
  try {
    failures = Number(await redis.get(loginFailuresKey(email))) || 0;
  } catch {
    return;
  }
  if (failures >= LOGIN_FAILURES_LIMIT) {
    throw new AppError(429, "too_many_login_attempts", "Слишком много неудачных попыток входа — попробуйте через 15 минут");
  }
}

async function recordLoginFailure(email: string): Promise<void> {
  try {
    const n = await redis.incr(loginFailuresKey(email));
    if (n === 1) await redis.expire(loginFailuresKey(email), LOGIN_FAILURES_WINDOW_SECONDS);
  } catch {
    // учёт попыток — не критичный путь
  }
}

export async function login(email: string, password: string) {
  await assertLoginNotThrottled(email);
  try {
    return await loginUnthrottled(email, password);
  } catch (err) {
    if (err instanceof AppError && err.code === "invalid_credentials") await recordLoginFailure(email);
    throw err;
  }
}

async function loginUnthrottled(email: string, password: string) {
  const user = await repo.findUserByEmail(email);
  if (!user || !user.isActive) {
    throw new AppError(401, "invalid_credentials", "Неверный email или пароль");
  }
  // Э14.1: passwordHash nullable (задел под OAuth-only аккаунты, Э14.3) —
  // без этой проверки argon2.verify(null, ...) кинул бы сырой TypeError.
  if (!user.passwordHash) {
    throw new AppError(401, "invalid_credentials", "Неверный email или пароль");
  }
  const valid = await argon2.verify(user.passwordHash, password);
  if (!valid) {
    throw new AppError(401, "invalid_credentials", "Неверный email или пароль");
  }
  // Проверка после пароля: иначе ответ выдавал бы, что аккаунт с таким
  // email существует. Без неё подтверждение почты ничего не значило —
  // зарегистрироваться на чужой адрес и сразу войти мог кто угодно.
  if (!user.emailVerifiedAt) {
    throw new AppError(403, "email_not_verified", "Почта не подтверждена — перейдите по ссылке из письма");
  }
  await redis.del(loginFailuresKey(email)).catch(() => undefined);
  return issueSessionForUser(user);
}

export async function refresh(presentedToken: string) {
  const presentedHash = hashOpaqueToken(presentedToken);
  const record = await repo.findRefreshTokenByHash(presentedHash);

  if (!record) {
    throw new AppError(401, "invalid_refresh_token", "Недействительный refresh-токен");
  }
  if (record.revokedAt && record.replacedByHash !== null) {
    const replay = await replaySuccessor(presentedToken, presentedHash, record.revokedAt, record.replacedByHash);
    if (replay) return replay;
  }
  if (record.revokedAt) {
    // Только что ротирован (есть преемник, прошло меньше окна) — это вторая
    // вкладка или проснувшийся ноутбук, отправившие тот же токен почти
    // одновременно, а не кража. Раньше такая гонка отзывала всю цепочку и
    // выбрасывала учителя из всех вкладок посреди урока.
    const justRotated =
      record.replacedByHash !== null && Date.now() - record.revokedAt.getTime() < REFRESH_REUSE_GRACE_MS;
    if (!justRotated) {
      // Повторное предъявление давно использованного токена — возможный
      // признак кражи. Отзываем всю цепочку токенов.
      await repo.revokeFamily(record.familyId);
      throw new AppError(401, "refresh_token_reused", "Обнаружено повторное использование токена");
    }
    // Окно прощает только гонку ротации. Если после неё цепочку отозвали
    // (выход, сброс или смена пароля), последний токен цепочки отозван без
    // преемника — иначе украденный токен переживал бы отзыв всех сессий.
    if (!(await isChainStillActive(record.replacedByHash))) {
      throw new AppError(401, "refresh_token_reused", "Обнаружено повторное использование токена");
    }
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw new AppError(401, "refresh_token_expired", "Срок действия токена истёк");
  }

  const user = await repo.findUserById(record.userId);
  if (!user || !user.isActive) {
    throw new AppError(401, "invalid_credentials", "Пользователь недоступен");
  }

  const space = await spaceFor(user, record.schoolId);
  const nextRefresh = await issueRefreshToken(user.id, record.familyId, space.schoolId);
  await repo.touchLastSeen(user.id);
  if (!record.revokedAt) {
    await repo.rotateRefreshToken({
      oldTokenHash: presentedHash,
      newTokenHash: hashOpaqueToken(nextRefresh.token),
    });
    await rememberSuccessor(presentedToken, presentedHash, nextRefresh.token);
  }

  return sessionFor(user, nextRefresh, space);
}

async function sessionFor(
  user: NonNullable<Awaited<ReturnType<typeof repo.findUserById>>>,
  refreshToken: { token: string; expiresAt: Date },
  space: { schoolId: string; role: Role; roles: Role[] },
) {
  const accessToken = await issueAccessToken({ sub: user.id, ...claims(space) });
  return {
    accessToken,
    refreshToken: refreshToken.token,
    refreshExpiresAt: refreshToken.expiresAt,
    user: inSpace(user, space),
  };
}

/**
 * Повтор refresh, ответ на который потерялся: тот же преемник, что уже
 * выдан, — новой ветки цепочки не появляется. Только пока преемник ещё
 * не использован: если клиент им уже ротировал, старый токен — либо
 * отставшая вкладка (окно гонки ниже), либо кража.
 */
async function replaySuccessor(presentedToken: string, presentedHash: string, revokedAt: Date, successorHash: string) {
  if (Date.now() - revokedAt.getTime() >= REFRESH_REPLAY_WINDOW_MS) return null;
  const successor = await recallSuccessor(presentedToken, presentedHash, successorHash);
  if (!successor) return null;
  const successorRecord = await repo.findRefreshTokenByHash(successorHash);
  if (!successorRecord || successorRecord.revokedAt || successorRecord.expiresAt.getTime() < Date.now()) return null;
  const user = await repo.findUserById(successorRecord.userId);
  if (!user || !user.isActive) {
    throw new AppError(401, "invalid_credentials", "Пользователь недоступен");
  }
  const space = await spaceFor(user, successorRecord.schoolId);
  return sessionFor(user, { token: successor, expiresAt: successorRecord.expiresAt }, space);
}

const REFRESH_CHAIN_MAX_HOPS = 10;

async function isChainStillActive(successorHash: string | null): Promise<boolean> {
  let hash = successorHash;
  for (let hop = 0; hash && hop < REFRESH_CHAIN_MAX_HOPS; hop++) {
    const next = await repo.findRefreshTokenByHash(hash);
    if (!next) return false;
    if (!next.revokedAt) return true;
    hash = next.replacedByHash;
  }
  return false;
}

export async function logout(presentedToken: string) {
  const presentedHash = hashOpaqueToken(presentedToken);
  const record = await repo.findActiveRefreshToken(presentedHash);
  if (record) {
    await repo.revokeFamily(record.familyId);
  }
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export async function getUserOrThrow(userId: string) {
  const user = await repo.findUserById(userId);
  if (!user) {
    throw new AppError(404, "not_found", "Пользователь не найден");
  }
  return user;
}

const REFRESH_TOKEN_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
let refreshTokenCleanupTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Ротация добавляет строку `refresh_tokens` на каждое обновление токена
 * (раз в ~15 минут на вкладку), а удаления не было вовсе — таблица росла
 * бесконечно. Чистим истёкшие раз в час.
 */
export async function runRefreshTokenCleanupOnce(): Promise<number> {
  return repo.deleteExpiredRefreshTokens(new Date());
}

export function startRefreshTokenCleanup(): void {
  if (refreshTokenCleanupTimer) return;
  refreshTokenCleanupTimer = setInterval(() => {
    runRefreshTokenCleanupOnce().catch((err) => logTaskFailure("auth.refresh_token_cleanup", err));
  }, REFRESH_TOKEN_CLEANUP_INTERVAL_MS);
  refreshTokenCleanupTimer.unref?.();
}

export function stopRefreshTokenCleanup(): void {
  if (refreshTokenCleanupTimer) {
    clearInterval(refreshTokenCleanupTimer);
    refreshTokenCleanupTimer = null;
  }
}

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
/** Не чаще одного письма сброса в минуту на адрес. */
const PASSWORD_RESET_COOLDOWN_SECONDS = 60;

/**
 * «Забыли пароль?». Ответ одинаковый, есть такой аккаунт или нет, — по
 * эндпоинту нельзя перебирать зарегистрированные адреса. Сбой SMTP только
 * логируется по той же причине.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const cooldown = await redis.set(`mail:reset:${email}`, "1", "EX", PASSWORD_RESET_COOLDOWN_SECONDS, "NX");
  if (cooldown !== "OK") return;
  const user = await repo.findUserByEmail(email);
  if (!user || !user.isActive) return;
  const rawToken = randomBytes(32).toString("base64url");
  await repo.insertPasswordResetToken({
    userId: user.id,
    tokenHash: hashOpaqueToken(rawToken),
    expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
  });
  try {
    await mailService.sendPasswordResetEmail(user.email, `${env.PUBLIC_ORIGIN}/reset-password?token=${rawToken}`);
  } catch (err) {
    logTaskFailure("mail.password_reset", err, { integration: "smtp" });
  }
}

/** Новый пароль по ссылке из письма; все прежние сессии отзываются. */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const passwordHash = await hashPassword(newPassword);
  const user = await repo.consumePasswordReset(hashOpaqueToken(token), passwordHash, new Date());
  if (!user) {
    throw new AppError(400, "invalid_reset_token", "Ссылка недействительна, уже использована или истекла — запросите новую");
  }
}

/**
 * Смена пароля вошедшим пользователем. Остальные сессии (другие устройства,
 * возможно — чужие) отзываются, текущей выдаётся новая.
 */
export async function changePassword(userId: string, currentPassword: string, newPassword: string, schoolId?: string) {
  const user = await repo.findUserById(userId);
  if (!user || !user.isActive) {
    throw new AppError(401, "invalid_credentials", "Пользователь недоступен");
  }
  if (!user.passwordHash || !(await argon2.verify(user.passwordHash, currentPassword))) {
    throw new AppError(400, "wrong_current_password", "Текущий пароль указан неверно");
  }
  await repo.updatePasswordHash(user.id, await hashPassword(newPassword));
  await repo.revokeAllForUser(user.id);
  return issueSessionForUser(user, schoolId);
}

/**
 * Э15.1 — переключение пространства: проверка членства, новое пространство
 * запоминается в текущей сессии (refresh-токене) и выдаётся новый access.
 */
export async function switchSpace(presentedToken: string, userId: string, schoolId: string) {
  const presentedHash = hashOpaqueToken(presentedToken);
  const record = await repo.findActiveRefreshToken(presentedHash);
  if (!record || record.userId !== userId) {
    throw new AppError(401, "invalid_refresh_token", "Сессия истекла — войдите заново");
  }
  const user = await repo.findUserById(userId);
  if (!user || !user.isActive) throw new AppError(401, "invalid_credentials", "Пользователь недоступен");
  const superAdmin = isSuperAdmin(user);
  const member = await membershipsService.getActive(userId, schoolId, superAdmin);
  const found = member ?? (superAdmin ? await membershipsService.superAdminSpace(schoolId) : null);
  if (!found) throw new AppError(403, "not_a_member", "Вы не состоите в этом пространстве или оно заблокировано");
  const space = superAdmin ? { ...found, superAdmin: true as const } : found;
  await repo.setRefreshTokenSchool(presentedHash, schoolId);
  await membershipsService.touch(userId, schoolId);
  const accessToken = await issueAccessToken({ sub: user.id, ...claims(space) });
  return { accessToken, user: inSpace(user, space) };
}

export async function listSpaces(userId: string, activeSchoolId: string, superAdmin = false) {
  return membershipsService.listSpaces(userId, activeSchoolId, superAdmin);
}

/** Э15.4: заблокированный аккаунт — все сессии отзываются. */
export async function revokeAllSessions(userId: string): Promise<void> {
  await repo.revokeAllForUser(userId);
}
