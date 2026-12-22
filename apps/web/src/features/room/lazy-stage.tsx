import { Suspense, useRef, type ComponentProps } from "react";

import { warmChunk } from "@/shared/chunk-warmup";
import { lazyNamed } from "@/shared/lazy-retry";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { MediaLoader } from "@/shared/ui/media-loader";

/**
 * Тяжёлые части урока — отдельными кусками сборки. Доска тянет Excalidraw,
 * задания — KaTeX/mathlive/редактор: вместе мегабайты, а для входа в урок
 * (видео, звук, участники) они не нужны. Раньше всё приложение было одним
 * файлом 4,9 МБ (1,5 МБ gzip), и на мобильной сети с потерями страница урока
 * не открывалась вовсе. Куски начинают качаться сразу при входе в урок
 * (`prefetchLessonStage`), так что к моменту показа доски они обычно уже есть.
 *
 * Своя `ErrorBoundary` на каждый кусок: если он не догрузился, ошибка остаётся
 * в его области, а видео и звук урока продолжают работать. Раньше сбой
 * загрузки доски ронял всю страницу урока, и ученик вылетал с урока.
 *
 * Перед `import()` файлы куска докачиваются с повторами (`warmChunk`): один
 * оборванный `import()` браузер запоминает до перезагрузки страницы, и на
 * слабой связи доска падала с ошибкой, хотя сеть уже восстановилась.
 */

const BOARD = "src/features/canvas/Board.tsx";
const LIBRARY_DIALOG = "src/features/materials/MaterialLibraryDialog.tsx";
const ACTIVITY_STAGE = "src/features/room/ActivityStage.tsx";
const SETTINGS_DIALOG = "src/features/room/LessonSettingsDialog.tsx";

async function loadBoard() {
  await warmChunk(BOARD);
  return import("../canvas/Board.js");
}
async function loadLibraryDialog() {
  await warmChunk(LIBRARY_DIALOG);
  return import("../materials/MaterialLibraryDialog.js");
}
async function loadActivityStage() {
  await warmChunk(ACTIVITY_STAGE);
  return import("./ActivityStage.js");
}

async function loadSettingsDialog() {
  await warmChunk(SETTINGS_DIALOG);
  return import("./LessonSettingsDialog.js");
}

const LazyBoard = lazyNamed(loadBoard, "Board");
const LazyLibraryDialog = lazyNamed(loadLibraryDialog, "MaterialLibraryDialog");
const LazyActivityStage = lazyNamed(loadActivityStage, "ActivityStage");
const LazySettingsDialog = lazyNamed(loadSettingsDialog, "LessonSettingsDialog");

/**
 * Докачивает куски урока заранее. Только `fetch`, без `import()`: оборванный
 * здесь `import()` сломал бы кусок до перезагрузки страницы.
 */
export function prefetchLessonStage(): void {
  for (const module of [SETTINGS_DIALOG, BOARD, ACTIVITY_STAGE, LIBRARY_DIALOG]) void warmChunk(module);
}

function StageFallback({ label }: { label: string }) {
  return (
    <div className="relative size-full min-h-40 overflow-hidden rounded-2xl border border-border bg-card">
      <MediaLoader label={label} tone="light" size="lg" />
    </div>
  );
}

type BoardProps = ComponentProps<typeof import("../canvas/Board.js").Board>;
type LibraryDialogProps = ComponentProps<typeof import("../materials/MaterialLibraryDialog.js").MaterialLibraryDialog>;
type ActivityStageProps = ComponentProps<typeof import("./ActivityStage.js").ActivityStage>;

export function Board(props: BoardProps) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<StageFallback label="Загружаем доску…" />}>
        <LazyBoard {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

/** Окно библиотеки: грузится при первом открытии, до этого — ничего (диалог вне потока). */
export function MaterialLibraryDialog(props: LibraryDialogProps) {
  if (!props.open) return null;
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <LazyLibraryDialog {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

/** «Настройки урока»: грузятся при первом открытии, дальше живут рядом — закрытие с анимацией. */
export function LessonSettingsDialog(props: ComponentProps<typeof import("./LessonSettingsDialog.js").LessonSettingsDialog>) {
  const opened = useRef(false);
  if (props.open) opened.current = true;
  if (!opened.current) return null;
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <LazySettingsDialog {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}

export function ActivityStage(props: ActivityStageProps) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<StageFallback label="Загружаем задание…" />}>
        <LazyActivityStage {...props} />
      </Suspense>
    </ErrorBoundary>
  );
}
