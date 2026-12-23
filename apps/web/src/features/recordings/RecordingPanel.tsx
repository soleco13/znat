import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import type { RecordingStatus, RecordingWithDownload } from "@school/shared";

import { cn } from "@/lib/utils";
import { ApiError } from "@/shared/api-client";
import { useAuthStore } from "@/shared/auth-store";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";
import { formatBytes, formatDate, formatDuration } from "./format.js";
import {
  getLessonRecordings,
  startLessonRecording,
  stopLessonRecording,
} from "./recordings-api.js";

const STATUS_LABEL: Record<RecordingStatus, string> = {
  starting: "запускается",
  recording: "идёт запись",
  processing: "обрабатывается",
  ready: "готова",
  failed: "сбой",
  aborted: "прервана",
  deleted: "удалена по сроку хранения",
};

/** Сколько после старта нельзя нажать «Остановить» (защита от двойного клика). */
const STOP_LOCK_MS = 5000;

export function RecordingPanel({
  lessonId,
  recordingActive,
  onActiveChange,
}: {
  lessonId: string;
  recordingActive: boolean;
  onActiveChange: (active: boolean) => void;
}) {
  // Учителю сервер отдаёт только записи, которые начал он сам.
  const isAdmin = useAuthStore((s) => s.user?.role) === "admin";
  const [recordings, setRecordings] = useState<RecordingWithDownload[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeSince, setActiveSince] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disabled, setDisabled] = useState(false); // RECORDING_ENABLED=false → 503
  // Школе разрешена экспериментальная запись — в диалоге есть «Тестовая запись».
  const [experimentalAvailable, setExperimentalAvailable] = useState(false);
  const [busyMode, setBusyMode] = useState<"normal" | "test" | null>(null);
  // «Остановить» появляется на месте «Начать запись»: повторный клик сразу
  // после старта останавливал запись за секунду (2026-10-12, дважды) — Egress
  // при этом прерывается без файла. Остановка в первые секунды ждёт конца запуска.
  const [stopLockedUntil, setStopLockedUntil] = useState(0);

  const disabledRef = useRef(false);
  disabledRef.current = disabled;

  const refresh = useCallback(async () => {
    if (disabledRef.current) return;
    try {
      const res = await getLessonRecordings(lessonId);
      setRecordings(res.recordings);
      setActiveId(res.active?.id ?? null);
      setActiveSince(res.active?.startedAt ?? null);
      setExperimentalAvailable(res.experimentalAvailable === true);
      onActiveChange(res.active != null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) setDisabled(true);
    }
  }, [lessonId, onActiveChange]);

  useEffect(() => {
    void refresh();
  }, [refresh, recordingActive]);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    const t = setInterval(() => void refreshRef.current(), 20_000);
    return () => clearInterval(t);
  }, []);

  async function handleStart(test = false) {
    setBusy(true);
    setBusyMode(test ? "test" : "normal");
    setError(null);
    try {
      const rec = await startLessonRecording(lessonId, { test });
      setStopLockedUntil(Date.now() + STOP_LOCK_MS);
      setActiveId(rec.id);
      setActiveSince(rec.startedAt);
      onActiveChange(true);
      setConfirming(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 503) {
        setDisabled(true);
      } else if (e instanceof ApiError && e.status === 403) {
        setError(e.message);
      } else {
        setError("Не удалось начать запись");
      }
    } finally {
      setBusy(false);
      setBusyMode(null);
    }
  }

  async function handleStop() {
    if (!activeId || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Сразу после старта запись ещё запускается — остановка в этот момент
      // прерывала её без файла. Кнопка не блокируется (серая выглядела
      // некликабельной, 2026-12-11): нажатие ждёт конца запуска.
      const wait = stopLockedUntil - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      await stopLessonRecording(lessonId, activeId);
      onActiveChange(false);
      setActiveId(null);
      void refresh();
    } catch {
      setError("Не удалось остановить запись");
    } finally {
      setBusy(false);
    }
  }

  const past = recordings.filter((r) => r.id !== activeId);

  return (
    <section aria-labelledby="sp-recording" className="flex flex-col gap-2">
      <h3 id="sp-recording" className="px-1 text-[13px] font-semibold text-text-2">
        Запись урока
      </h3>
      {disabled ? (
        <p className="px-1 text-[13px] text-text-3">Запись пока недоступна — сервис записи не подключён</p>
      ) : (
        <div
          className={cn(
            "flex min-h-[60px] items-center gap-3 rounded-[20px] py-2 pl-4 pr-2",
            recordingActive ? "bg-destructive/[.07]" : "bg-surface-2",
          )}
        >
          {recordingActive ? <span className="sp-pulse size-2.5 shrink-0 rounded-full bg-destructive" aria-hidden /> : null}
          <span className="min-w-0 flex-1 whitespace-nowrap text-[14.5px] font-semibold text-foreground">
            {recordingActive ? (
              <>
                Идёт запись
                {activeSince ? (
                  <span className="font-normal tabular-nums text-text-2">
                    {" · "}
                    <Elapsed since={activeSince} />
                  </span>
                ) : null}
              </>
            ) : (
              "Записывать урок"
            )}
          </span>
          {recordingActive ? (
            <button
              type="button"
              onClick={() => void handleStop()}
              disabled={busy}
              className="h-10 shrink-0 rounded-full bg-destructive px-4 text-[13.5px] font-semibold text-white transition-colors hover:bg-destructive/90 active:scale-[.97] disabled:cursor-wait"
            >
              {busy ? "Останавливаем…" : "Остановить"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="h-10 shrink-0 rounded-full bg-card px-4 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-border"
            >
              Начать
            </button>
          )}
        </div>
      )}
      {error ? <p className="px-1 text-[13px] font-medium text-destructive">{error}</p> : null}

      {past.length > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex h-9 items-center gap-1 self-start rounded-full px-1 text-[13px] font-semibold text-text-2 transition-colors hover:text-foreground"
        >
          {isAdmin ? "Записи этого урока" : "Ваши записи этого урока"} · {past.length}
          <ChevronDown className={cn("size-4 transition-transform", expanded && "rotate-180")} aria-hidden />
        </button>
      ) : null}
      {expanded && past.length > 0 ? (
        <ul className="sp-fade flex flex-col gap-1">
          {past.map((r) => (
            <li key={r.id} className="flex min-h-[52px] items-center gap-3 rounded-[16px] px-3 hover:bg-surface-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[14px] font-semibold text-foreground">
                  {formatDate(r.startedAt)}
                  {r.method === "experimental" ? <span className="font-normal text-text-3"> · эксперимент</span> : null}
                </span>
                <span className="text-[12.5px] text-text-2">
                  {r.status === "ready" ? `${formatDuration(r.durationSec)} · ${formatBytes(r.sizeBytes)}` : STATUS_LABEL[r.status]}
                </span>
              </span>
              {r.url ? (
                <a
                  href={r.url}
                  download
                  aria-label={`Скачать запись от ${formatDate(r.startedAt)}`}
                  className="flex size-9 shrink-0 items-center justify-center rounded-full text-primary transition-colors hover:bg-primary-light"
                >
                  <Download className="size-4" aria-hidden />
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Э10.4: двухшаговое подтверждение старта (152-ФЗ). */}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Начать запись урока?</AlertDialogTitle>
            <AlertDialogDescription>
              Все участники урока, включая учеников, увидят баннер «Идёт запись урока» (152-ФЗ).
            </AlertDialogDescription>
            {experimentalAvailable ? (
              <p className="text-sm text-muted-foreground">
                «Тестовая запись» — запись новым способом вместо обычной. В списке записей она
                помечена «эксперимент», файл появится после обработки.
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            {experimentalAvailable ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void handleStart(true)}
              >
                {busyMode === "test" ? "Запускаем…" : "Тестовая запись"}
              </Button>
            ) : null}
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void handleStart();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busyMode === "normal" ? "Запускаем…" : "Да, начать запись"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function Elapsed({ since }: { since: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const ss = String(sec % 60).padStart(2, "0");
  return <>{h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`}</>;
}
