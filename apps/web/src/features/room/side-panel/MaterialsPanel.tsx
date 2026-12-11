import { useEffect, useState } from "react";
import { BookOpen, ChevronRight } from "lucide-react";
import type { Deck, DeckProgressEvent, LessonMode, ParticipantSnapshot } from "@school/shared";

import { cn } from "@/lib/utils";
import { Switch } from "@/shared/ui/switch";
import { DeckPanel } from "../../decks/DeckPanel.js";
import { getActivityProgress, listLessonActivities, startActivityReview } from "../../materials/activity-api.js";
import { getMaterial } from "../../materials/materials-api.js";
import { RecordingPanel } from "../../recordings/RecordingPanel.js";
import { MaterialLibraryDialog } from "../lazy-stage.js";

/** Режимы урока — как их видит учитель: что произойдёт, а не термин. */
const MODES: { mode: LessonMode; label: string; hint: string }[] = [
  { mode: "lecture", label: "Лекция", hint: "говорит учитель" },
  { mode: "discussion", label: "Обсуждение", hint: "видно всех" },
  { mode: "spotlight", label: "У доски", hint: "учитель и ученик" },
  { mode: "assignment", label: "Задание", hint: "класс решает" },
];

/** Как часто обновлять «Сдали X из N», пока вкладка открыта. */
const PROGRESS_POLL_MS = 5000;

type Stage = "people" | "board" | "activity";

export type MaterialsPanelProps = {
  lessonId: string;
  isTeacher: boolean;
  participants: ParticipantSnapshot[];
  stageView: Stage;
  lessonMode: LessonMode;
  decks: Deck[];
  deckStatuses: Record<string, DeckProgressEvent>;
  decksOnBoard: ReadonlySet<string>;
  activeActivityId: string | null;
  recordingActive: boolean;
  onRecordingActiveChange: (active: boolean) => void;
  onStage: (stage: Stage) => void;
  onShowDeck: (deckId: string) => void;
  onDecksChanged: () => void;
  onMode: (mode: LessonMode) => void;
  onDrawAll: (canDraw: boolean) => void;
  onNotice: (text: string, undo?: () => void) => void;
  onError: (text: string) => void;
};

/**
 * Вкладка «Материалы» боковой панели (макет одобрен 2026-12-11). Учителю —
 * что на экране, презентации, материал на уроке, режим и запись; ученику —
 * только открыть материал урока.
 */
export function MaterialsPanel(props: MaterialsPanelProps) {
  const { lessonId, isTeacher, activeActivityId, stageView, onStage } = props;

  if (!isTeacher) {
    return (
      <div className="flex h-full flex-col gap-2 overflow-y-auto px-4 pb-5 pt-1">
        {activeActivityId ? (
          <button
            type="button"
            onClick={() => onStage("activity")}
            className="flex min-h-[64px] items-center gap-3 rounded-[20px] bg-primary-light px-4 text-left transition-colors hover:bg-primary-muted/50"
          >
            <BookOpen className="size-5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-foreground">
              {stageView === "activity" ? "Материал урока открыт" : "Открыть материал урока"}
            </span>
            <ChevronRight className="size-[18px] shrink-0 text-text-3" aria-hidden />
          </button>
        ) : (
          <p className="px-1 pt-6 text-center text-sm text-text-2">Когда учитель выдаст материал, он откроется здесь</p>
        )}
      </div>
    );
  }

  return <TeacherMaterials {...props} key={lessonId} />;
}

function TeacherMaterials({
  lessonId,
  participants,
  stageView,
  lessonMode,
  decks,
  deckStatuses,
  decksOnBoard,
  activeActivityId,
  recordingActive,
  onRecordingActiveChange,
  onStage,
  onShowDeck,
  onDecksChanged,
  onMode,
  onDrawAll,
  onNotice,
  onError,
}: MaterialsPanelProps) {
  const [libraryOpen, setLibraryOpen] = useState(false);
  const activity = useActivitySummary(lessonId, activeActivityId);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [reviewBusy, setReviewBusy] = useState(false);

  // Ученики — гости без прав учителя, в уроке сейчас.
  const students = participants.filter((p) => p.kind === "guest" && !p.cohost && p.connected);
  const drawAll = students.length > 0 && students.every((p) => p.permissions.canDraw);

  const stages: { key: Stage; label: string }[] = [
    { key: "people", label: "Камеры" },
    { key: "board", label: "Доска" },
    ...(activeActivityId ? [{ key: "activity" as const, label: "Материал" }] : []),
  ];

  const title = (activeActivityId && titles[activeActivityId]) ?? activity.title;

  async function startReview() {
    if (!activeActivityId) return;
    setReviewBusy(true);
    try {
      await startActivityReview(activeActivityId);
      activity.markReviewed();
      onStage("activity");
    } catch {
      onError("Не удалось начать разбор");
    } finally {
      setReviewBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-7 overflow-y-auto px-4 pb-5 pt-1 [scrollbar-width:thin]">
      <section aria-labelledby="sp-stage" className="flex flex-col gap-2">
        <h3 id="sp-stage" className="px-1 text-[13px] font-semibold text-text-2">
          На экране у учеников
        </h3>
        <div role="radiogroup" aria-labelledby="sp-stage" className="flex rounded-full bg-surface-3 p-1">
          {stages.map((s) => (
            <button
              key={s.key}
              type="button"
              role="radio"
              aria-checked={stageView === s.key}
              onClick={() => onStage(s.key)}
              className={cn(
                "h-9 min-w-0 flex-1 truncate rounded-full px-2 text-[13.5px] font-semibold transition-colors",
                stageView === s.key
                  ? "bg-card text-foreground shadow-[0_1px_3px_rgba(16,24,40,.12)]"
                  : "text-text-2 hover:text-foreground",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </section>

      <DeckPanel
        lessonId={lessonId}
        decks={decks}
        statuses={deckStatuses}
        onBoard={decksOnBoard}
        onShow={onShowDeck}
        onChanged={onDecksChanged}
        onNotice={onNotice}
      />

      <section aria-labelledby="sp-activity" className="flex flex-col gap-2">
        <h3 id="sp-activity" className="px-1 text-[13px] font-semibold text-text-2">
          Материал на уроке
        </h3>
        {activeActivityId ? (
          <div className="flex flex-col gap-3 rounded-[20px] bg-surface-2 p-4">
            <div className="flex flex-col gap-0.5">
              <span className="text-[15px] font-semibold text-foreground [overflow-wrap:anywhere]">{title ?? "Материал выдан"}</span>
              {activity.total > 0 ? (
                <span className="text-[13px] text-text-2">
                  Сдали {activity.submitted} из {activity.total}
                </span>
              ) : (
                <span className="text-[13px] text-text-2">Ученики ещё не открыли</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {activity.reviewed ? (
                <button
                  type="button"
                  onClick={() => onStage("activity")}
                  className="h-10 rounded-full bg-primary-light px-4 text-[13.5px] font-semibold text-primary transition-colors hover:bg-primary-muted/50"
                >
                  Идёт разбор
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startReview()}
                  disabled={reviewBusy}
                  className="h-10 rounded-full bg-primary px-4 text-[13.5px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover disabled:opacity-60"
                >
                  Начать разбор
                </button>
              )}
              <button
                type="button"
                onClick={() => setLibraryOpen(true)}
                className="h-10 rounded-full bg-card px-4 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-border"
              >
                Выдать другой
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            className="flex min-h-[60px] items-center gap-3 rounded-[20px] bg-surface-2 px-4 text-left transition-colors hover:bg-surface-3"
          >
            <BookOpen className="size-5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 text-[14.5px] font-semibold text-foreground">Выдать из библиотеки</span>
            <ChevronRight className="size-[18px] shrink-0 text-text-3" aria-hidden />
          </button>
        )}
      </section>

      <section aria-labelledby="sp-mode" className="flex flex-col gap-2">
        <h3 id="sp-mode" className="px-1 text-[13px] font-semibold text-text-2">
          Режим урока
        </h3>
        <div role="radiogroup" aria-labelledby="sp-mode" className="grid grid-cols-2 gap-1.5">
          {MODES.map((m) => {
            const on = lessonMode === m.mode;
            return (
              <button
                key={m.mode}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onMode(m.mode)}
                className={cn(
                  "flex min-h-[60px] flex-col justify-center rounded-[18px] px-3.5 py-2 text-left transition-colors",
                  on ? "bg-primary text-primary-foreground" : "bg-surface-2 text-foreground hover:bg-surface-3",
                )}
              >
                <span className="text-[14px] font-semibold">{m.label}</span>
                <span className={cn("text-[12.5px]", on ? "text-white/80" : "text-text-2")}>{m.hint}</span>
              </button>
            );
          })}
        </div>
        <label className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-[18px] px-1">
          <span className="min-w-0 flex-1 text-[14.5px] text-foreground">Ученики рисуют на доске</span>
          <Switch
            checked={drawAll}
            disabled={students.length === 0}
            onCheckedChange={(v) => {
              onDrawAll(v);
              onNotice(v ? "Все ученики могут рисовать" : "Рисовать может только учитель");
            }}
            aria-label="Ученики рисуют на доске"
          />
        </label>
      </section>

      <RecordingPanel lessonId={lessonId} recordingActive={recordingActive} onActiveChange={onRecordingActiveChange} />

      <MaterialLibraryDialog
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        lessonId={lessonId}
        onLaunched={(id, t) => {
          setTitles((prev) => ({ ...prev, [id]: t }));
          onNotice(`«${t}» выдан классу`);
        }}
      />
    </div>
  );
}

/** Название выданного материала, начат ли разбор и «сдали X из N» — опросом, пока вкладка на экране. */
function useActivitySummary(lessonId: string, activityId: string | null) {
  const [title, setTitle] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [counts, setCounts] = useState({ submitted: 0, total: 0 });

  useEffect(() => {
    setTitle(null);
    setReviewed(false);
    setCounts({ submitted: 0, total: 0 });
    if (!activityId) return;
    let stop = false;
    // Название — необязательная часть карточки: не загрузилось — «Материал выдан».
    listLessonActivities(lessonId)
      .then(async ({ items }) => {
        const dto = items.find((a) => a.id === activityId);
        if (!dto || stop) return;
        setReviewed(dto.reviewedAt !== null);
        const material = await getMaterial(dto.materialId);
        if (!stop) setTitle(material.material.title);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [lessonId, activityId]);

  useEffect(() => {
    if (!activityId) return;
    let stop = false;
    const load = () =>
      getActivityProgress(activityId)
        .then((p) => {
          if (stop) return;
          setCounts({ submitted: p.students.filter((s) => s.status === "submitted").length, total: p.students.length });
        })
        .catch(() => undefined);
    void load();
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, PROGRESS_POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [activityId]);

  return { title, reviewed, markReviewed: () => setReviewed(true), ...counts };
}
