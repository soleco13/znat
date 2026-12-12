import { useEffect, useRef, useState, type DragEvent } from "react";
import { AlertTriangle, AudioLines, Check, Image as ImageIcon, RotateCcw, Upload, Video, X } from "lucide-react";
import type { MediaAsset, MediaAssetKind } from "@school/shared";

import { cn } from "@/lib/utils";
import { listMediaAssets, uploadMediaWithProgress } from "../materials/materials-api.js";
import { Chip, MDialog, Pill, Spinner } from "./kit.js";

const MB = 1024 * 1024;

const KIND: Record<MediaAssetKind, { title: string; accept: string; types: string[]; limit: number; hint: string; Icon: typeof ImageIcon; noun: string }> = {
  image: { title: "Картинка", accept: "image/png,image/jpeg,image/webp", types: ["image/png", "image/jpeg", "image/webp"], limit: 25 * MB, hint: "JPG, PNG или WebP — до 25 МБ", Icon: ImageIcon, noun: "картинка" },
  audio: {
    title: "Аудио",
    accept: "audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/webm,audio/x-m4a",
    types: ["audio/mpeg", "audio/wav", "audio/ogg", "audio/mp4", "audio/webm", "audio/x-m4a", "audio/x-wav"],
    limit: 25 * MB,
    hint: "MP3, M4A, WAV или OGG — до 25 МБ",
    Icon: AudioLines,
    noun: "аудио",
  },
  video: { title: "Видео", accept: "video/mp4,video/webm", types: ["video/mp4", "video/webm"], limit: 300 * MB, hint: "MP4 или WebM — до 300 МБ", Icon: Video, noun: "видео" },
};

const mb = (n: number) => (n / MB).toLocaleString("ru-RU", { maximumFractionDigits: 1 });

type Phase = { step: "pick" } | { step: "upload"; file: File; fraction: number } | { step: "process"; file: File } | { step: "error"; file: File | null; message: string };

/**
 * Загрузка файла в материал — только на наш сервер, без ссылок на чужие
 * сайты (решение владельца 2026-12-12). Видно, что происходит: этапы
 * «Загрузка → Обработка → Готово», процент и мегабайты, отмена; понятная
 * ошибка, если файл не тот или слишком большой.
 */
export function UploadDialog({
  kind,
  open,
  onOpenChange,
  onUploaded,
}: {
  kind: MediaAssetKind;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onUploaded: (asset: MediaAsset) => void;
}) {
  const k = KIND[kind];
  const [phase, setPhase] = useState<Phase>({ step: "pick" });
  const [over, setOver] = useState(false);
  const [tab, setTab] = useState<"upload" | "library">("upload");
  const [library, setLibrary] = useState<MediaAsset[] | null>(null);
  const abort = useRef<AbortController | null>(null);
  const inputId = `upload-${kind}`;

  useEffect(() => {
    if (!open || tab !== "library" || library) return;
    listMediaAssets(kind).then((r) => setLibrary(r.items), () => setLibrary([]));
  }, [open, tab, kind, library]);

  useEffect(() => {
    if (open) {
      setPhase({ step: "pick" });
      setTab("upload");
    } else abort.current?.abort();
  }, [open]);

  function check(file: File): string | null {
    if (!k.types.includes(file.type)) return `«${file.name}» — не ${k.noun}. Выберите файл: ${k.hint}.`;
    if (file.size > k.limit) return `Файл ${mb(file.size)} МБ — больше ${mb(k.limit)} МБ. Сожмите его или выберите другой.`;
    return null;
  }

  async function take(file: File) {
    const bad = check(file);
    if (bad) {
      setPhase({ step: "error", file: null, message: bad });
      return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ step: "upload", file, fraction: 0 });
    try {
      const asset = await uploadMediaWithProgress(file, {
        signal: ctrl.signal,
        onProgress: (fraction) => setPhase(fraction >= 1 ? { step: "process", file } : { step: "upload", file, fraction }),
      });
      onUploaded(asset);
      onOpenChange(false);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setPhase({ step: "error", file, message: e instanceof Error && e.message ? e.message : "Не удалось загрузить файл — попробуйте ещё раз" });
    }
  }

  const busy = phase.step === "upload" || phase.step === "process";
  const stages = ["Загрузка", kind === "image" ? "Обработка" : "Проверка", "Готово"];
  const current = phase.step === "upload" ? 0 : phase.step === "process" ? 1 : 0;

  return (
    <MDialog open={open} onOpenChange={onOpenChange} first={k.title} second="с вашего компьютера" dismissable={!busy}>
      {busy ? (
        <div className="flex flex-col gap-5" aria-live="polite">
          <div className="flex items-center gap-3.5">
            <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-secondary">
              <k.Icon className="size-6" aria-hidden />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[16px] font-bold text-foreground">{phase.file.name}</span>
              <span className="text-sm text-muted-foreground">{mb(phase.file.size)} МБ</span>
            </span>
          </div>
          <ol className="flex flex-wrap gap-2">
            {stages.map((s, i) => {
              const done = i < current;
              const now = i === current;
              return (
                <li
                  key={s}
                  className={cn(
                    "inline-flex h-[34px] items-center gap-2 rounded-full pl-2 pr-3.5 text-[13.5px] font-semibold transition-colors duration-300",
                    done ? "bg-success/10 text-success" : now ? "bg-accent text-primary" : "bg-secondary text-muted-foreground",
                  )}
                >
                  <span className={cn("flex size-5 items-center justify-center rounded-full text-[11px]", done ? "bg-success text-white" : now ? "" : "bg-card")}>
                    {done ? <Check className="size-3.5" aria-hidden /> : now ? <Spinner className="size-3.5 border-2" /> : i + 1}
                  </span>
                  {s}
                </li>
              );
            })}
          </ol>
          <div
            role="progressbar"
            aria-label={stages[current]}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={phase.step === "upload" ? Math.round(phase.fraction * 100) : undefined}
            className="h-2 overflow-hidden rounded-full bg-surface-3"
          >
            {phase.step === "upload" ? (
              <span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.max(2, phase.fraction * 100)}%` }} />
            ) : (
              <span className="block h-full w-1/3 animate-[mth-indet_1.1s_cubic-bezier(.2,.8,.2,1)_infinite] rounded-full bg-primary" />
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground">
              {phase.step === "upload"
                ? `Загружено ${Math.round(phase.fraction * 100)}% · ${mb(phase.file.size * phase.fraction)} из ${mb(phase.file.size)} МБ`
                : "Файл на сервере, ещё секунда"}
            </span>
            <Pill variant="soft" size="sm" onClick={() => onOpenChange(false)} disabled={phase.step === "process"}>
              <X className="size-4" aria-hidden />
              Отменить
            </Pill>
          </div>
        </div>
      ) : tab === "library" ? (
        <>
          <div role="group" aria-label="Откуда файл" className="flex gap-2">
            <Chip tone="soft" pressed={false} onClick={() => setTab("upload")}>С компьютера</Chip>
            <Chip tone="soft" pressed onClick={() => setTab("library")}>Загруженные ранее</Chip>
          </div>
          {library === null ? (
            <p className="flex items-center gap-2 text-[15px] text-muted-foreground"><Spinner className="size-4 border-2" />Загружаем список…</p>
          ) : library.length === 0 ? (
            <p className="rounded-[18px] bg-secondary px-4 py-6 text-center text-[15px] text-muted-foreground">Здесь пока пусто — загрузите файл с компьютера.</p>
          ) : (
            <ul className={cn("grid max-h-[46vh] gap-2 overflow-y-auto", kind === "image" ? "grid-cols-3 sm:grid-cols-4" : "grid-cols-1")}>
              {library.map((a) => (
                <li key={a.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onUploaded(a);
                      onOpenChange(false);
                    }}
                    className="flex w-full items-center gap-3 overflow-hidden rounded-[16px] bg-secondary p-2 text-left transition-[background-color,transform] hover:bg-accent active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {kind === "image" ? (
                      <img src={a.url} alt={a.originalName} className="aspect-square w-full rounded-[12px] object-cover" loading="lazy" />
                    ) : (
                      <>
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-card"><k.Icon className="size-[18px]" aria-hidden /></span>
                        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-foreground">{a.originalName}</span>
                        <span className="shrink-0 text-[13px] text-muted-foreground">{mb(a.sizeBytes)} МБ</span>
                      </>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <div role="group" aria-label="Откуда файл" className="flex gap-2">
            <Chip tone="soft" pressed onClick={() => setTab("upload")}>С компьютера</Chip>
            <Chip tone="soft" pressed={false} onClick={() => setTab("library")}>Загруженные ранее</Chip>
          </div>
          {phase.step === "error" ? (
            <div role="alert" className="flex items-start gap-3 rounded-[18px] bg-destructive/10 px-4 py-3.5 text-[14.5px] font-semibold text-destructive">
              <AlertTriangle className="mt-0.5 size-[18px] shrink-0" aria-hidden />
              <span className="flex-1">{phase.message}</span>
              {phase.file ? (
                <button type="button" onClick={() => void take(phase.file!)} className="inline-flex shrink-0 items-center gap-1.5 underline-offset-2 hover:underline">
                  <RotateCcw className="size-4" aria-hidden />
                  Ещё раз
                </button>
              ) : null}
            </div>
          ) : null}
          <label
            htmlFor={inputId}
            onDragOver={(e: DragEvent) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              setOver(false);
              const f = e.dataTransfer.files[0];
              if (f) void take(f);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-3.5 rounded-[22px] px-6 py-10 text-center transition-[background-color,box-shadow] duration-200 focus-within:ring-2 focus-within:ring-ring",
              over ? "bg-accent shadow-[inset_0_0_0_2px_hsl(var(--primary))]" : "bg-secondary shadow-[inset_0_0_0_2px_hsl(var(--border))] hover:bg-surface-3",
            )}
          >
            <span className="flex size-14 items-center justify-center rounded-full bg-card">
              <Upload className="size-6" aria-hidden />
            </span>
            <span className="text-[17px] font-bold text-foreground">Перетащите файл сюда</span>
            <span className="text-sm text-muted-foreground">
              или <span className="font-bold text-primary">выберите на компьютере</span>
            </span>
            <span className="text-sm text-muted-foreground">{k.hint}</span>
            <input
              id={inputId}
              type="file"
              accept={k.accept}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void take(f);
              }}
            />
          </label>
          <p className="text-sm text-muted-foreground">Файл хранится на сервере Матиса — ссылки на сторонние сайты не используем, чтобы материал не ломался.</p>
        </>
      )}
    </MDialog>
  );
}
