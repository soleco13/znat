import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { LESSON_JOIN_CODE_PATTERN, type MeResponse } from "@school/shared";

import { useLockPageZoom } from "@/shared/hooks/use-lock-page-zoom";
import { ApiError, apiFetch, hasStaffSession, setGuestMode } from "@/shared/api-client";
import { useAuthStore } from "@/shared/auth-store";
import { useAsync } from "@/shared/hooks/use-async";
import { LessonMessage } from "@/shared/ui/lesson-screen";
import { warmChunk } from "@/shared/chunk-warmup";
import { isReloadOf, shouldRejoinViaLink, writeJoinDefaults, readJoinDefaults, writeRejoinState } from "@/features/room/rejoin-state";
import { useFreshApp } from "@/shared/app-freshness";
import { DeviceCheckScreen, type DeviceCheckResult } from "@/features/room/DeviceCheckScreen";
import { enterGuestLesson, fetchGuestLessonInfo, fetchKnockStatus, knockGuestLesson, restoreGuestSession } from "./guest-api.js";
import { useGuestSessionStore } from "./guest-session-store.js";

// Только докачка, без `import()`: оборванный `import()` браузер запоминает,
// и страница урока потом не открылась бы до перезагрузки.
const prefetchRoom = () => warmChunk("src/features/room/RoomPage.tsx");

const NAME_MAX = 80;

/** Ссылка точно не годится — сервер урок по ней не нашёл. Всё остальное (сеть, 502 на деплое, 429) — временный сбой. */
const isDeadLink = (err: unknown) => err instanceof ApiError && err.status === 404;

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

/** Карточка урока с тихими повторами: на сбое связи или перезапуске сервера ученик не должен видеть «ссылка недействительна». */
async function fetchLessonInfoWithRetry(token: string, deadLink: { current: boolean }) {
  deadLink.current = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchGuestLessonInfo(token);
    } catch (err) {
      if (isDeadLink(err)) {
        deadLink.current = true;
        throw err;
      }
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) throw err;
      console.warn("guest join: lesson info failed, retrying", err);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

/**
 * Учитель или админ этого урока, уже вошедший в браузере, — id урока; иначе
 * `null` и обычный гостевой вход. Ошибки (сеть, чужой урок) тоже ведут к
 * гостевой форме: она работает и без аккаунта.
 */
async function resolveStaffLesson(token: string): Promise<string | null> {
  if (!(await hasStaffSession())) return null;
  const user = useAuthStore.getState().user;
  if (!user || (user.role !== "admin" && user.role !== "teacher")) return null;
  try {
    setGuestMode(false);
    const res = await apiFetch<{ lessonId: string; schoolId: string }>(`/j/${encodeURIComponent(token)}/staff`);
    // Супер-админ открыл урок чужого пространства — сессия переходит в школу урока.
    if (res.schoolId !== user.schoolId) {
      const r = await apiFetch<{ accessToken: string; user: MeResponse }>("/auth/switch", {
        method: "POST",
        body: JSON.stringify({ schoolId: res.schoolId }),
      });
      useAuthStore.getState().setAuth(r.accessToken, r.user);
    }
    return res.lessonId;
  } catch {
    return null;
  }
}

/**
 * Короткая ссылка урока `/<код>` (2026-10-11). Маршрут `/:token` в корне
 * ловит любой одиночный сегмент, которого нет среди статических маршрутов
 * (их React Router ставит выше динамических), поэтому экран входа — только
 * для строки в формате кода; прочие адреса, как и раньше, ничего не рисуют.
 */
export function ShortJoinPage() {
  const { token = "" } = useParams<{ token: string }>();
  return token && LESSON_JOIN_CODE_PATTERN.test(token) ? <GuestJoinPage /> : null;
}

/**
 * Э12.6 — экран входа ученика по прямой ссылке (`/<код>` или `/j/:token`). Вне `AppShell`
 * и `RequireAuth`: у ученика аккаунта нет (§0 план-ТЗ). Поток: карточка
 * урока → имя и проверка камеры на одном экране (`DeviceCheckScreen`,
 * 2026-12-24) → комната.
 */
export function GuestJoinPage() {
  useLockPageZoom();
  // Экран только открылся: устаревшую страницу можно обновить молча.
  useFreshApp();
  const { token = "" } = useParams<{ token: string }>();
  // Ссылка, по которой вошли (`/<код>` или `/j/<token>`): комната покажет её
  // в адресной строке вместо `/lessons/<uuid>/room`.
  const { pathname: linkPath } = useLocation();
  const navigate = useNavigate();
  const deadLink = useRef(false);
  const info = useAsync(() => fetchLessonInfoWithRetry(token, deadLink), [token]);
  const [checkingStaff, setCheckingStaff] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // F5 на уроке: в адресной строке комната держит эту ссылку (RoomPage).
      // Гость этого урока уже вошёл (кука) — сразу обратно в комнату, без
      // повторного ввода имени. Гость — раньше staff, как в RequireRoomAccess.
      if (isReloadOf(linkPath)) {
        const restored = await restoreGuestSession();
        if (cancelled) return;
        if (restored && restored !== "unavailable") {
          if (shouldRejoinViaLink(restored.lessonId, linkPath)) {
            navigate(`/lessons/${restored.lessonId}/room`, { replace: true, state: { joinPath: linkPath } });
            return;
          }
          // Сессия другого урока — к этой ссылке не относится.
          useGuestSessionStore.getState().clearSession();
          setGuestMode(false);
        }
      }
      // Учитель открыл ссылку своего урока вне приложения — входит учителем, а не учеником.
      const lessonId = await resolveStaffLesson(token);
      if (cancelled) return;
      if (lessonId) {
        useGuestSessionStore.getState().clearSession();
        navigate(`/lessons/${lessonId}/room`, { replace: true, state: { joinPath: linkPath } });
      } else {
        setCheckingStaff(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, linkPath, navigate]);

  // Пока ученик вводит имя, в фоне качаем только сам урок (страница урока,
  // LiveKit). Доску и задания — уже в уроке, после подключения звука и видео
  // (`RoomPage`): на медленной сети их ~575 КБ делили канал со входом и
  // стартом медиа — на 3G вход по «Войти» шёл 4–6 с вместо ~2 с (замер
  // 2026-10-05). Если доска или задание уже на экране, их кусок грузится сразу.
  useEffect(() => {
    void prefetchRoom();
  }, []);

  // Обновили страницу, чтобы Safari снова спросил про микрофон, — имя уже ввели.
  const [name, setName] = useState(() => (window.history.state as { guestName?: string } | null)?.guestName ?? "");
  // Имя с прошлого входа (любой урок, этот браузер) — в поле, его можно поменять.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !info.data) return;
    prefilled.current = true;
    if (info.data.rememberedName) setName((cur) => cur || info.data!.rememberedName!);
  }, [info.data]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Комната ожидания: вход закрыт — ждём, пока учитель впустит. */
  const [waiting, setWaiting] = useState<"pending" | "denied" | null>(null);
  const knockRef = useRef<{ id: string; name: string } | null>(null);

  const checkedRef = useRef<DeviceCheckResult | null>(null);
  const [joinDefaults, setJoinDefaults] = useState(readJoinDefaults);

  /** В комнату — сразу в урок: проверка устройств уже пройдена. */
  function goToRoom(lessonId: string, result: DeviceCheckResult) {
    writeRejoinState(lessonId, {
      mic: result.micEnabled,
      cam: result.camEnabled,
      micId: result.micChoice,
      camId: result.camChoice,
      spkId: result.spkDeviceId,
    });
    navigate(`/lessons/${lessonId}/room`, {
      replace: true,
      state: { joinPath: linkPath, deviceCheck: { at: Date.now(), result } },
    });
  }

  async function onDevicesChecked(result: DeviceCheckResult) {
    // Имя необязательно (2026-10-15): пустое — сервер подпишет «Ученик N».
    const trimmed = name.trim();
    if (!info.data) return;
    checkedRef.current = result;
    writeJoinDefaults({
      mic: result.micToggle,
      cam: result.camToggle,
      micId: result.micChoice,
      camId: result.camChoice,
      spkId: result.spkDeviceId,
      micGranted: result.micGranted,
      camGranted: result.camGranted,
    });
    setJoinDefaults(readJoinDefaults());
    setError(null);
    setSubmitting(true);
    try {
      const session = await enterGuestLesson(token, trimmed, info.data.lessonTitle);
      goToRoom(session.lessonId, result);
    } catch (err) {
      // Вход закрыт — не отказ, а комната ожидания: учитель увидит запрос.
      if (err instanceof ApiError && err.code === "lesson_entry_locked") {
        await askToEnter(trimmed);
        return;
      }
      setError(err instanceof ApiError ? err.message : "Не удалось войти. Проверьте интернет и попробуйте ещё раз");
      setSubmitting(false);
    }
  }

  async function askToEnter(trimmed: string) {
    setSubmitting(true);
    try {
      const { knockId } = await knockGuestLesson(token, trimmed);
      knockRef.current = { id: knockId, name: trimmed };
      setWaiting("pending");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось попросить учителя впустить");
      setWaiting(null);
    } finally {
      setSubmitting(false);
    }
  }

  // Ждём решения: опрос раз в 2 с (он же — «страница ещё открыта» для сервера).
  // Закрыл страницу — запрос у учителя пропадёт сам.
  useEffect(() => {
    if (waiting !== "pending" || !info.data) return;
    const lessonTitle = info.data.lessonTitle;
    let stopped = false;
    const tick = async () => {
      const knock = knockRef.current;
      if (stopped || !knock) return;
      try {
        const { status } = await fetchKnockStatus(token, knock.id);
        if (stopped) return;
        if (status === "denied") {
          setWaiting("denied");
          return;
        }
        if (status === "admitted") {
          stopped = true;
          const session = await enterGuestLesson(token, knock.name, lessonTitle, knock.id);
          // Устройства проверены до ожидания — впущенный сразу попадает в урок.
          if (checkedRef.current) goToRoom(session.lessonId, checkedRef.current);
          else navigate(`/lessons/${session.lessonId}/room`, { replace: true, state: { joinPath: linkPath } });
        }
      } catch (err) {
        // Запроса больше нет (сервер перезапустился) — попросим заново.
        if (err instanceof ApiError && err.status === 404 && knockRef.current) {
          await askToEnter(knockRef.current.name);
        }
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [waiting, info.data, token, navigate, linkPath]);

  if (info.loading || checkingStaff) return <LessonMessage loading text="Открываем урок…" />;
  if (info.error && !deadLink.current) {
    return (
      <LessonMessage
        title="Нет связи"
        text="Проверьте интернет и попробуйте ещё раз."
        action={{ label: "Повторить", onClick: info.reload }}
      />
    );
  }
  if (info.error) return <LessonMessage title="Ссылка не работает" text="Попросите у учителя новую." />;
  if (!info.data) return null;
  if (waiting === "pending") {
    return (
      <LessonMessage loading title="Ждём учителя" text="Он видит, что вы пришли. Как только впустит, урок откроется сам." />
    );
  }
  if (waiting === "denied") {
    return (
      <LessonMessage
        title="Учитель не впустил вас"
        text="Если это ошибка, попросите ещё раз."
        action={{
          label: "Попросить ещё раз",
          busy: submitting,
          onClick: () => void askToEnter(knockRef.current?.name ?? name.trim()),
        }}
      />
    );
  }
  // Закрыт ли урок, узнаём уже после нажатия «Войти в урок».
  return (
    <DeviceCheckScreen
      lessonTitle={info.data.lessonTitle}
      peoplePath={`/j/${encodeURIComponent(token)}/people`}
      defaultCameraOn={joinDefaults?.cam ?? false}
      defaultMicOn={joinDefaults?.mic ?? true}
      saved={joinDefaults}
      onContinue={(r) => void onDevicesChecked(r)}
      guest={{ name, onNameChange: setName, maxLength: NAME_MAX, busy: submitting, error, linkPath }}
    />
  );
}
