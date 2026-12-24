import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { QuestionResponse } from "@school/shared";
import { ApiError } from "@/shared/api-client";
import { saveResponse } from "./activity-api.js";

/** `rejected` — сервер больше не примет ответы (время вышло, дедлайн, работа сдана). */
export type AutosaveStatus = "idle" | "saving" | "saved" | "error" | "rejected";

/**
 * Отказ, который повтором не исправить: 409 (время вышло, дедлайн прошёл,
 * работа уже сдана), 400/404 (вопроса нет в материале). Сеть, 5xx, 408/429
 * и 401/403 (сессия) — временное, повторяем.
 */
function isFinalRejection(err: unknown): err is ApiError {
  return err instanceof ApiError && (err.status === 409 || err.status === 400 || err.status === 404);
}

/** Пауза после последнего изменения перед автосохранением (§8 ТЗ: «каждые 5 сек»). */
const DEBOUNCE_MS = 5_000;
/** Повтор после неудачного сохранения. */
const RETRY_MS = 10_000;

/**
 * Очередь ответов — на задание, а не на открытый плеер: материал закрывается
 * демонстрацией или доской и открывается снова, пока последние ответы ещё в
 * пути. Новый плеер продолжает ту же очередь, а не теряет её.
 */
interface AutosaveQueue {
  pending: Map<string, QuestionResponse>;
  /** Последние ответы, которые сервер ещё не подтвердил (в очереди или в пути). */
  unsaved: Map<string, QuestionResponse>;
  inFlight: Promise<boolean> | null;
}
const queues = new Map<string, AutosaveQueue>();

function queueOf(activityId: string | null): AutosaveQueue {
  const existing = activityId ? queues.get(activityId) : undefined;
  if (existing) return existing;
  const created: AutosaveQueue = { pending: new Map(), unsaved: new Map(), inFlight: null };
  if (activityId) queues.set(activityId, created);
  return created;
}

/** Ответы, которых в загруженном с сервера материале может ещё не быть. */
export function unsavedResponses(activityId: string): Record<string, QuestionResponse> {
  return Object.fromEntries(queues.get(activityId)?.unsaved ?? []);
}

/**
 * Автосохранение ответов задания (Э8.7, DoD: «обрыв связи не теряет ответы»).
 *
 * - `queue(questionId, response)` — ставит ответ в очередь; таймер на 5 сек
 *   от последнего изменения (сбрасывается при каждом новом).
 * - при `visibilitychange → hidden` и `beforeunload` — немедленный сброс
 *   очереди с `keepalive`, чтобы уход со страницы не потерял несохранённое.
 * - неотправленное после ошибки возвращается в очередь и уходит повтором через
 *   `RETRY_MS` или со следующим изменением/сбросом; сервер идемпотентен по
 *   `(attemptId, questionId)`. `flush()` сообщает, всё ли сохранилось, —
 *   сдача без этого оценивала бы несохранённые ответы как пустые.
 *
 * Ключи очереди — `questionId`, поэтому копятся только ПОСЛЕДНИЕ значения
 * каждого вопроса, а не история промежуточных.
 */
export function useActivityAutosave(activityId: string | null) {
  const store = useMemo(() => queueOf(activityId), [activityId]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<AutosaveStatus>("idle");
  /** Текст сервера при `rejected` («Время на задание вышло — сдайте работу»). */
  const [rejection, setRejection] = useState<string | null>(null);

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  /**
   * Отправляет очередь. `true` — всё, что было в очереди, сохранено на сервере.
   * Не бросает: вызывающие с `void` (таймер, уход со страницы) не должны
   * получать необработанный reject, а сдача проверяет результат явно.
   */
  const flush = useCallback(
    async (keepalive = false): Promise<boolean> => {
      clearTimer();
      // Неудачная предыдущая отправка вернула свои ответы в очередь — они уйдут сейчас.
      // Идущее сохранение ждёт и сдача: иначе «очередь пуста» выглядела бы успехом.
      if (store.inFlight) await store.inFlight;
      clearTimer();
      if (!activityId || store.pending.size === 0) return true;
      const batch = [...store.pending.entries()];
      store.pending.clear();
      const settle = () => {
        for (const [q, r] of batch) if (store.unsaved.get(q) === r) store.unsaved.delete(q);
      };
      setStatus("saving");
      const run = (async () => {
        try {
          await Promise.all(
            batch.map(([questionId, response]) => saveResponse(activityId, { questionId, response }, keepalive)),
          );
          settle();
          setStatus((s) => (store.pending.size === 0 && s === "saving" ? "saved" : s));
          return true;
        } catch (err) {
          // Время вышло: раньше отказ возвращал ответы в очередь, повтор шёл
          // каждые 10 с вечно, а «Сдать работу» упиралась в несохранённое и
          // просила проверить интернет — сдать работу было нельзя. Сохранять
          // больше нечего: сдача решит сервер (после таймера она разрешена).
          if (isFinalRejection(err)) {
            settle();
            setRejection(err.message);
            setStatus("rejected");
            return true;
          }
          for (const [q, r] of batch) if (!store.pending.has(q)) store.pending.set(q, r);
          setStatus("error");
          // Ученик может больше ничего не менять — без повтора ответ жил бы
          // только в памяти вкладки до сдачи или ухода со страницы.
          if (!timer.current) timer.current = setTimeout(() => void flush(), RETRY_MS);
          return false;
        }
      })();
      store.inFlight = run;
      try {
        return await run;
      } finally {
        if (store.inFlight === run) store.inFlight = null;
      }
    },
    [activityId, store],
  );

  const queue = useCallback(
    (questionId: string, response: QuestionResponse) => {
      store.pending.set(questionId, response);
      store.unsaved.set(questionId, response);
      setStatus("idle");
      clearTimer();
      timer.current = setTimeout(() => void flush(), DEBOUNCE_MS);
    },
    [flush, store],
  );

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void flush(true);
    };
    const onBeforeUnload = () => void flush(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("beforeunload", onBeforeUnload);
      void flush(true);
    };
  }, [flush]);

  return { queue, flush, status, rejection };
}
