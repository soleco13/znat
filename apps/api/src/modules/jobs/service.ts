/**
 * Инфраструктура очередей BullMQ (§4.1.1 ТЗ: `jobs/ queues.ts + обработчики`).
 * Сейчас одна очередь — `deck-convert` (Э4.3): producer здесь, worker в
 * отдельном контейнере `services/converter`.
 *
 * Модуль НЕ знает про decks — персистентность результата делает вызывающий
 * код через переданные колбэки (`startConvertEvents`). Так нет зависимости
 * `jobs → decks` и, значит, цикла.
 *
 * jobId задачи === deckId (задача 1:1 с презентацией): событие QueueEvents
 * несёт только jobId, а так по нему сразу известен deckId без похода за
 * `job.data`.
 *
 * `connection` передаём объектом опций (не готовым ioredis-клиентом) — тогда
 * соединения создаёт и закрывает сам BullMQ на `.close()`, без ручного учёта.
 */
import { Queue, QueueEvents } from "bullmq";
import {
  CHAT_FILE_QUEUE_NAME,
  CONVERT_QUEUE_NAME,
  type ChatFileJobData,
  type ChatFileJobResult,
  type ConvertJobData,
  type ConvertJobProgress,
  type ConvertJobResult,
} from "@school/shared";
import { env } from "../../plugins/env.js";
import { logTaskFailure } from "../../plugins/logger.js";

const connection = { url: env.REDIS_URL, maxRetriesPerRequest: null } as const;

let convertQueue: Queue<ConvertJobData, ConvertJobResult> | null = null;
let convertEvents: QueueEvents<ConvertJobResult> | null = null;

function getConvertQueue(): Queue<ConvertJobData, ConvertJobResult> {
  convertQueue ??= new Queue<ConvertJobData, ConvertJobResult>(CONVERT_QUEUE_NAME, { connection });
  return convertQueue;
}

/**
 * Состояние очереди конвертации: сколько ждёт, сколько ждёт самая старая и
 * сколько воркеров подключено. Конвертер два месяца был выключен, а очередь
 * молча копилась (урок 2026-12-11) — это для оповещения.
 */
export async function convertQueueHealth(): Promise<{ waiting: number; oldestWaitMs: number | null; workers: number }> {
  const queue = getConvertQueue();
  const [waiting, oldest, workers] = await Promise.all([
    queue.getWaitingCount(),
    queue.getJobs(["wait"], 0, 0, true),
    queue.getWorkersCount(),
  ]);
  const first = oldest[0];
  return { waiting, oldestWaitMs: first ? Date.now() - first.timestamp : null, workers };
}

/** Ставит презентацию в очередь конвертации. Идемпотентно по deckId. */
export async function enqueueConvert(data: ConvertJobData): Promise<void> {
  await getConvertQueue().add("convert", data, {
    jobId: data.deckId,
    // Конвертация недоверенного файла: одна попытка, без авторетраев —
    // на битом .pptx повтор упадёт так же, учитель перезаливает сам.
    attempts: 1,
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 86_400 },
  });
}

export type ConvertJobOutcome =
  | { kind: "completed"; result: ConvertJobResult }
  | { kind: "failed"; reason: string }
  | { kind: "in-progress" }
  | { kind: "missing" };

/**
 * Текущий исход задачи по deckId — для reconcile-свипа `decks` (событие
 * `completed`/`failed` могло быть пропущено, если `apps/api` рестартовал
 * ровно в момент завершения). `missing` — задачи в Redis нет вовсе.
 */
export async function getConvertJobOutcome(deckId: string): Promise<ConvertJobOutcome> {
  const job = await getConvertQueue().getJob(deckId);
  if (!job) return { kind: "missing" };
  const state = await job.getState();
  if (state === "completed") return { kind: "completed", result: job.returnvalue };
  if (state === "failed") {
    return { kind: "failed", reason: job.failedReason || "Конвертация завершилась ошибкой" };
  }
  return { kind: "in-progress" };
}

export interface ConvertJobHandlers {
  onProgress(deckId: string, progress: ConvertJobProgress): Promise<void> | void;
  onCompleted(deckId: string, result: ConvertJobResult): Promise<void> | void;
  onFailed(deckId: string, reason: string): Promise<void> | void;
}

/**
 * Подписывается на события очереди и раздаёт их переданным обработчикам.
 * Вызывать один раз из композиционного корня (`server.ts`).
 */
export function startConvertEvents(handlers: ConvertJobHandlers): void {
  if (convertEvents) return;
  const events = new QueueEvents<ConvertJobResult>(CONVERT_QUEUE_NAME, { connection });
  convertEvents = events;

  events.on("progress", ({ jobId, data }) => {
    const progress = data as ConvertJobProgress;
    if (typeof progress?.total !== "number") return;
    void Promise.resolve(handlers.onProgress(jobId, progress)).catch((err: unknown) => {
      logTaskFailure("jobs.on_progress", err, { jobId });
    });
  });

  events.on("completed", ({ jobId, returnvalue }) => {
    void Promise.resolve(handlers.onCompleted(jobId, returnvalue)).catch((err: unknown) => {
      logTaskFailure("jobs.on_completed", err, { jobId });
    });
  });

  events.on("failed", ({ jobId, failedReason }) => {
    void Promise.resolve(handlers.onFailed(jobId, failedReason)).catch((err: unknown) => {
      logTaskFailure("jobs.on_failed", err, { jobId });
    });
  });
}

let chatFileQueue: Queue<ChatFileJobData, ChatFileJobResult> | null = null;
let chatFileEvents: QueueEvents<ChatFileJobResult> | null = null;

/**
 * Обработать файл чата в конвертере и дождаться результата: отправитель ждёт
 * его в том же запросе. Одинаковый `jobId` — одна задача на всех ожидающих
 * (класс разом открыл ту же страницу PDF). Отказ приходит ошибкой с текстом из
 * `CHAT_FILE_REJECTIONS`; конвертер молчит дольше `timeoutMs` — тоже ошибка.
 */
export async function runChatFileJob(jobId: string, data: ChatFileJobData, timeoutMs: number): Promise<ChatFileJobResult> {
  chatFileQueue ??= new Queue<ChatFileJobData, ChatFileJobResult>(CHAT_FILE_QUEUE_NAME, { connection });
  chatFileEvents ??= new QueueEvents<ChatFileJobResult>(CHAT_FILE_QUEUE_NAME, { connection });
  const job = await chatFileQueue.add(data.type, data, {
    jobId,
    attempts: 1,
    // Недолго держим и готовые, и упавшие: повтор той же страницы пойдёт заново.
    removeOnComplete: { age: 60 },
    removeOnFail: { age: 60 },
  });
  try {
    return await job.waitUntilFinished(chatFileEvents, timeoutMs);
  } catch (err) {
    // Ждать перестали — ещё не начатая задача воркеру уже не нужна.
    await job.remove().catch(() => undefined);
    throw err;
  }
}

export async function stopConvertEvents(): Promise<void> {
  await chatFileEvents?.close();
  await chatFileQueue?.close();
  chatFileEvents = null;
  chatFileQueue = null;
  await convertEvents?.close();
  await convertQueue?.close();
  convertEvents = null;
  convertQueue = null;
}
