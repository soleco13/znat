import type {
  ActivityAnalytics,
  ActivityDto,
  ActivityProgress,
  ActivityReview,
  ActivityStudentAttempt,
  CreateActivityRequest,
  GradeManualResponseRequest,
  GradeManualResponseResult,
  GradingQueueItem,
  MyActivity,
  PushAnswerToBoardRequest,
  ReviewQuestionResponses,
  SaveResponseRequest,
  SaveResponseResult,
  StartReviewResult,
  SubmitActivityResult,
} from "@school/shared";
import { apiFetch } from "../../shared/api-client.js";

/**
 * Клиент выдачи заданий (Э8.6, §8 ТЗ). Материал и ответы ходят по этим
 * индивидуальным HTTP-эндпоинтам — НЕ через Y.Doc урока: у каждого ученика
 * своя копия (`/my`), свой `attemptId`, свой порядок вариантов.
 */

/** Учитель: запустить материал для класса текущего урока. */
export function createActivity(lessonId: string, body: CreateActivityRequest): Promise<ActivityDto> {
  return apiFetch<ActivityDto>(`/lessons/${lessonId}/activities`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Список выдач урока — фолбэк-поллинг, если WS-сигнал `activity_started` пропущен. */
export function listLessonActivities(lessonId: string): Promise<{ items: ActivityDto[] }> {
  return apiFetch<{ items: ActivityDto[] }>(`/lessons/${lessonId}/activities`);
}

/** Учитель: живая картина класса по заданию (Э8.8). Опрашивается панелью прогресса раз в несколько секунд. */
export function getActivityProgress(activityId: string): Promise<ActivityProgress> {
  return apiFetch<ActivityProgress>(`/activities/${activityId}/progress`);
}

/** Учитель: агрегированная аналитика по вопросам — гистограмма ответов (Э8.9). */
export function getActivityAnalytics(activityId: string): Promise<ActivityAnalytics> {
  return apiFetch<ActivityAnalytics>(`/activities/${activityId}/analytics`);
}

/** Учитель: полная попытка одного ученика — материал с ключами + его текущие ответы (§7.3 ТЗ). */
export function getStudentAttempt(
  activityId: string,
  participantId: string,
): Promise<ActivityStudentAttempt> {
  return apiFetch<ActivityStudentAttempt>(
    `/activities/${activityId}/students/${encodeURIComponent(participantId)}`,
  );
}

/** Ученик/учитель: своя копия задания без ключей ответов + ранее сохранённые черновики. */
export function getMyActivity(activityId: string): Promise<MyActivity> {
  return apiFetch<MyActivity>(`/activities/${activityId}/my`);
}

/**
 * Ученик: автосохранение черновика одного ответа (Э8.7). Идемпотентно —
 * повтор той же отправки безопасен. `keepalive` — для отправки при выгрузке
 * вкладки (`visibilitychange`/`beforeunload`), чтобы браузер не оборвал запрос.
 */
export function saveResponse(
  activityId: string,
  body: SaveResponseRequest,
  keepalive = false,
): Promise<SaveResponseResult> {
  return apiFetch<SaveResponseResult>(`/activities/${activityId}/responses`, {
    method: "POST",
    body: JSON.stringify(body),
    keepalive,
  });
}

/**
 * Ученик: сообщить, на каком слайде материала он сейчас (доп. Э13). Вызывается
 * при смене слайда, debounced. Ошибку глотаем на месте вызова — позиция это
 * удобство, не критичный путь.
 */
export function saveActivityPosition(activityId: string, blockId: string): Promise<void> {
  return apiFetch<void>(`/activities/${activityId}/my/position`, {
    method: "PUT",
    body: JSON.stringify({ blockId }),
  });
}

/** Ученик: сдать текущую попытку (Э8.12, §8 ТЗ). После этого черновики (`saveResponse`) больше не принимаются. */
export function submitActivity(activityId: string): Promise<SubmitActivityResult> {
  return apiFetch<SubmitActivityResult>(`/activities/${activityId}/submit`, { method: "POST" });
}

/** Учитель: очередь ручной проверки — сданные, ещё не оценённые ответы `open_answer` (Э8.12). */
export function getGradingQueue(): Promise<{ items: GradingQueueItem[] }> {
  return apiFetch<{ items: GradingQueueItem[] }>(`/grading/queue`);
}

/** Учитель: поставить баллы за один ответ ручной проверки (Э8.12). */
export function gradeManualResponse(
  responseId: string,
  body: GradeManualResponseRequest,
): Promise<GradeManualResponseResult> {
  return apiFetch<GradeManualResponseResult>(`/grading/${responseId}`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Учитель: начать разбор задания (Э8.10) — открывает правильные ответы всем участникам урока. */
export function startActivityReview(activityId: string): Promise<StartReviewResult> {
  return apiFetch<StartReviewResult>(`/activities/${activityId}/review`, { method: "POST" });
}

/** Учитель: открыть выданный материал всему классу ещё раз. */
export function showActivityToClass(activityId: string): Promise<void> {
  return apiFetch<void>(`/activities/${activityId}/show`, { method: "POST" });
}

/** Ученик/учитель: полный материал с правильными ответами — только после начала разбора (иначе 409). */
export function getActivityReview(activityId: string): Promise<ActivityReview> {
  return apiFetch<ActivityReview>(`/activities/${activityId}/review`);
}

/** Учитель: ответы класса на один вопрос, с именами — выбрать, чей вынести на доску. */
export function getReviewQuestionResponses(
  activityId: string,
  questionId: string,
): Promise<ReviewQuestionResponses> {
  return apiFetch<ReviewQuestionResponses>(
    `/activities/${activityId}/review/questions/${encodeURIComponent(questionId)}/responses`,
  );
}

/** Учитель: вынести ответ одного ученика на доску урока — анонимно или с именем (§7.3 ТЗ). */
export function pushAnswerToBoard(activityId: string, body: PushAnswerToBoardRequest): Promise<void> {
  return apiFetch<void>(`/activities/${activityId}/review/board`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}
