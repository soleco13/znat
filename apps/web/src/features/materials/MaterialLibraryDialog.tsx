import { useEffect, useMemo, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowUpRight, Check, Eye, Search, X } from "lucide-react";
import type { Material, MaterialSourcesResponse, MaterialSummary, QuestionResponse } from "@school/shared";
import { stripMaterialAnswerKeys } from "@school/shared";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Skeleton } from "@/shared/ui/skeleton";
import { gradesLabel, subjectColor } from "../methodist/kit.js";
import { createActivity } from "./activity-api.js";
import { getMaterial, listMaterials, listMaterialSources } from "./materials-api.js";
import { TextbookView } from "./textbook/TextbookView.js";

const TIMERS = [
  { value: 0, label: "без лимита" },
  { value: 5 * 60, label: "5 минут" },
  { value: 10 * 60, label: "10 минут" },
  { value: 15 * 60, label: "15 минут" },
  { value: 20 * 60, label: "20 минут" },
  { value: 30 * 60, label: "30 минут" },
  { value: 45 * 60, label: "45 минут" },
];

type Source = MaterialSourcesResponse["items"][number];
const keyOf = (s: Source) => (s.source === "space" ? `space:${s.schoolId}` : s.source);
const HINT: Record<Source["source"], string> = {
  platform: "Материалы от команды Матиса",
  school: "Материалы вашего пространства",
  space: "Материалы организации",
};
const NO_TOPIC = "Без темы";

const chip =
  "inline-flex h-[38px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-[15px] text-[14px] font-semibold transition-[background-color,color,transform] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.96]";

/**
 * «Выдать материал» на уроке (макет 2026-12-12, язык библиотеки учителя):
 * вкладки-папки — «Матис», своё пространство и другие организации, где
 * учитель состоит; карточки с цветной обложкой; «Посмотреть» — прямо в окне;
 * внизу — время, баллы и «Выдать классу».
 */
export function MaterialLibraryDialog({
  open,
  onOpenChange,
  lessonId,
  onLaunched,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lessonId: string;
  onLaunched: (activityId: string, title: string) => void;
}) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [lists, setLists] = useState<Record<string, MaterialSummary[] | "error">>({});
  const [query, setQuery] = useState("");
  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState<number | null>(null);
  const [picked, setPicked] = useState<MaterialSummary | null>(null);
  const [timer, setTimer] = useState(0);
  const [reveal, setReveal] = useState(true);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<MaterialSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setPreview(null);
    listMaterialSources()
      .then((r) => {
        // «Матис» — первой вкладкой, затем своё пространство и другие организации.
        const order = { platform: 0, school: 1, space: 2 } as const;
        const items = [...r.items].sort((a, b) => order[a.source] - order[b.source]);
        setSources(items);
        setActive((cur) => (cur && items.some((s) => keyOf(s) === cur) ? cur : items[0] ? keyOf(items[0]) : null));
      })
      .catch(() => setSources([]));
  }, [open]);

  const src = sources?.find((s) => keyOf(s) === active) ?? null;

  useEffect(() => {
    if (!open || !src) return;
    const k = keyOf(src);
    if (lists[k] && lists[k] !== "error") return;
    const q = src.source === "space" ? { source: "space" as const, spaceId: src.schoolId } : { source: src.source };
    listMaterials(q).then(
      (r) => setLists((p) => ({ ...p, [k]: r.items })),
      () => setLists((p) => ({ ...p, [k]: "error" })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active, sources]);

  const raw = src ? lists[keyOf(src)] : undefined;
  const items = useMemo(() => (Array.isArray(raw) ? raw.filter((m) => m.status === "published") : []), [raw]);
  const subjects = useMemo(() => [...new Set(items.map((m) => m.subject))].sort((a, b) => a.localeCompare(b, "ru")), [items]);
  const grades = useMemo(
    () => [...new Set(items.filter((m) => !subject || m.subject === subject).flatMap((m) => m.grades))].sort((a, b) => a - b),
    [items, subject],
  );
  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const map = new Map<string, MaterialSummary[]>();
    for (const m of items) {
      if (subject && m.subject !== subject) continue;
      if (grade !== null && !m.grades.includes(grade)) continue;
      if (needle && !m.title.toLowerCase().includes(needle) && !(m.topic ?? "").toLowerCase().includes(needle)) continue;
      const t = m.topic ?? NO_TOPIC;
      map.set(t, [...(map.get(t) ?? []), m]);
    }
    return [...map.entries()].sort(([a], [b]) => Number(a === NO_TOPIC) - Number(b === NO_TOPIC) || a.localeCompare(b, "ru"));
  }, [items, subject, grade, needle]);

  function pickTab(k: string) {
    setActive(k);
    setSubject("");
    setGrade(null);
  }

  async function launch() {
    if (!picked) return;
    setLaunching(true);
    setError(null);
    try {
      const dto = await createActivity(lessonId, {
        materialId: picked.id,
        timerSeconds: timer > 0 ? timer : undefined,
        revealResults: reveal,
      });
      onLaunched(dto.id, picked.title);
      onOpenChange(false);
      setPicked(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Не удалось выдать материал — попробуйте ещё раз");
    } finally {
      setLaunching(false);
    }
  }

  const loading = sources === null || (src !== null && raw === undefined);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !launching && onOpenChange(o)}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-foreground/50 backdrop-blur-[4px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="fixed inset-0 z-50 flex items-stretch justify-center overflow-y-auto focus:outline-none sm:items-center sm:p-6"
        >
          <div className="relative flex w-full max-w-[1120px] flex-col data-[state=open]:animate-in sm:max-h-[calc(100dvh-48px)]">
            {/* вкладки-папки над плиткой, как в библиотеке учителя */}
            <div className="relative z-[1] -mb-px flex gap-1 overflow-x-auto px-3 pr-14 [scrollbar-width:none] sm:px-[22px]" role="tablist" aria-label="Чьи материалы">
              {(sources ?? []).map((s) => {
                const k = keyOf(s);
                const on = k === active;
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => pickTab(k)}
                    className={cn(
                      "inline-flex h-12 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-t-[18px] pl-3.5 pr-[18px] text-[14.5px] font-semibold text-foreground transition-colors",
                      on ? "bg-card" : "bg-card/70 hover:bg-card/90",
                    )}
                  >
                    {s.source === "platform" ? (
                      <BrandMark className="size-5 text-primary" />
                    ) : (
                      <span className="flex size-[22px] items-center justify-center rounded-[7px] bg-surface-3 text-[11.5px] font-extrabold text-text-2">
                        {s.label.trim()[0]?.toUpperCase()}
                      </span>
                    )}
                    {s.label}
                    <span className="text-[13px] tabular-nums text-text-3">{s.count}</span>
                  </button>
                );
              })}
            </div>
            <DialogPrimitive.Close
              aria-label="Закрыть"
              disabled={launching}
              className="absolute right-2.5 top-0.5 z-[2] flex size-11 items-center justify-center rounded-full bg-card text-foreground transition-transform hover:rotate-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:right-0 sm:top-0"
            >
              <X className="size-5" aria-hidden />
            </DialogPrimitive.Close>

            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-card shadow-[0_32px_80px_-24px_rgba(16,24,40,0.45)] sm:rounded-[0_28px_28px_28px]">
              <div className="flex flex-wrap items-end justify-between gap-5 px-4 pt-6 sm:px-9 sm:pt-[30px]">
                <div>
                  <p className="text-sm font-semibold text-muted-foreground">{src ? HINT[src.source] : "Библиотека"}</p>
                  <DialogPrimitive.Title className="mt-1.5 font-display text-[30px] font-extrabold leading-none tracking-[-0.045em] text-foreground sm:text-[42px]">
                    Выдать материал
                  </DialogPrimitive.Title>
                </div>
                <label className="relative w-full sm:w-[340px]">
                  <Search className="pointer-events-none absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-text-3" aria-hidden />
                  <span className="sr-only">Найти материал</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Название или тема"
                    className="h-[50px] w-full rounded-full bg-secondary pl-[46px] pr-[18px] text-[15px] text-foreground outline-none transition-shadow placeholder:text-text-3 focus-visible:ring-[3.5px] focus-visible:ring-primary/20"
                  />
                </label>
              </div>

              {subjects.length > 1 || grades.length > 1 ? (
                <div className="flex items-center gap-2 overflow-x-auto px-4 pt-5 [scrollbar-width:none] sm:flex-wrap sm:px-9">
                  {subjects.length > 1 ? (
                    <>
                      <button type="button" aria-pressed={!subject} onClick={() => { setSubject(""); setGrade(null); }} className={cn(chip, !subject ? "bg-foreground text-white" : "bg-secondary text-foreground hover:bg-accent")}>
                        Все предметы
                      </button>
                      {subjects.map((s) => (
                        <button key={s} type="button" aria-pressed={subject === s} onClick={() => { setSubject(s); setGrade(null); }} className={cn(chip, subject === s ? "bg-foreground text-white" : "bg-secondary text-foreground hover:bg-accent")}>
                          {s}
                        </button>
                      ))}
                    </>
                  ) : null}
                  {grades.length > 1 ? (
                    <>
                      <span className="mx-1.5 h-6 w-px shrink-0 bg-surface-3" aria-hidden />
                      {grades.map((g) => (
                        <button key={g} type="button" aria-pressed={grade === g} aria-label={`${g} класс`} onClick={() => setGrade(grade === g ? null : g)} className={cn(chip, "min-w-10 px-2.5 tabular-nums", grade === g ? "bg-foreground text-white" : "bg-secondary text-foreground hover:bg-accent")}>
                          {g}
                        </button>
                      ))}
                    </>
                  ) : null}
                </div>
              ) : null}

              <div className="min-h-[240px] flex-1 overflow-y-auto px-4 pb-7 pt-6 sm:px-9">
                {loading ? (
                  <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(230px,1fr))]" aria-busy="true" aria-label="Загружаем материалы">
                    {[0, 1, 2, 3].map((i) => (
                      <Skeleton key={i} className="aspect-[16/12] rounded-[22px]" />
                    ))}
                  </div>
                ) : raw === "error" ? (
                  <p className="py-12 text-center text-[15px] text-muted-foreground">Не удалось загрузить материалы — закройте окно и откройте снова.</p>
                ) : !src || items.length === 0 ? (
                  <div className="py-12 text-center">
                    <p className="font-display text-[22px] font-extrabold tracking-[-0.03em] text-foreground">Материалов пока нет</p>
                    <p className="mt-2 text-[15px] text-muted-foreground">Опубликованные материалы появятся здесь.</p>
                  </div>
                ) : groups.length === 0 ? (
                  <div className="py-12 text-center">
                    <p className="font-display text-[22px] font-extrabold tracking-[-0.03em] text-foreground">Ничего не нашлось</p>
                    <p className="mt-2 text-[15px] text-muted-foreground">Попробуйте другое название или сбросьте фильтры.</p>
                  </div>
                ) : (
                  groups.map(([topic, list]) => (
                    <section key={topic} className="mb-7 flex flex-col gap-3.5 last:mb-0">
                      <h3 className="flex items-baseline gap-2.5 font-display text-[19px] font-extrabold tracking-[-0.02em] text-foreground">
                        {topic}
                        <span className="font-sans text-[13.5px] font-medium tracking-normal text-text-3">{list.length} шт.</span>
                      </h3>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(230px,1fr))] sm:gap-3.5">
                        {list.map((m) => (
                          <Card key={m.id} material={m} picked={picked?.id === m.id} onPick={() => setPicked(picked?.id === m.id ? null : m)} onPeek={() => setPreview(m)} />
                        ))}
                      </div>
                    </section>
                  ))
                )}
              </div>

              <div className="sticky bottom-0 flex flex-wrap items-center gap-x-[18px] gap-y-3 border-t-2 border-secondary bg-card px-4 pb-[calc(14px+env(safe-area-inset-bottom,0px))] pt-3.5 sm:px-9 sm:py-4">
                {error ? (
                  <p role="alert" className="w-full rounded-[14px] bg-destructive/10 px-4 py-2.5 text-[14px] font-semibold text-destructive">
                    {error}
                  </p>
                ) : null}
                {picked ? (
                  <div className="flex min-w-0 flex-[1_1_260px] items-center gap-3">
                    <span className="size-11 shrink-0 rounded-[12px]" style={{ backgroundColor: subjectColor(picked.subject) }} aria-hidden />
                    <span className="min-w-0">
                      <b className="block truncate text-[15.5px] tracking-[-0.01em] text-foreground">{picked.title}</b>
                      <span className="text-[13px] text-muted-foreground">{[picked.subject, gradesLabel(picked.grades)].filter(Boolean).join(" · ")}</span>
                    </span>
                  </div>
                ) : (
                  <p className="flex-[1_1_260px] text-[14.5px] text-muted-foreground">Выберите материал — нажмите на карточку</p>
                )}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="inline-flex items-center gap-2 text-[14px] font-semibold text-text-2">
                    Время
                    <select value={timer} onChange={(e) => setTimer(Number(e.target.value))} aria-label="Ограничение по времени" className="h-10 rounded-full border-0 bg-secondary px-3.5 text-[14px] font-semibold text-foreground">
                      {TIMERS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" role="switch" aria-checked={reveal} onClick={() => setReveal((v) => !v)} className="inline-flex items-center gap-2.5 text-[14px] font-semibold text-text-2">
                    <span className={cn("relative h-6 w-10 rounded-full transition-colors", reveal ? "bg-primary" : "bg-[#d0d5dd]")}>
                      <span className={cn("absolute top-1 size-4 rounded-full bg-white transition-[left]", reveal ? "left-5" : "left-1")} />
                    </span>
                    Баллы сразу после сдачи
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void launch()}
                  disabled={!picked || launching}
                  aria-busy={launching || undefined}
                  className="inline-flex h-[50px] w-full items-center justify-center gap-2.5 rounded-full bg-foreground px-6 text-[15px] font-bold text-white transition-[background-color,opacity,transform] enabled:hover:bg-[#1d2939] enabled:active:scale-[0.97] disabled:opacity-30 aria-busy:opacity-100 sm:ml-auto sm:w-auto"
                >
                  {launching ? (
                    <>
                      <span className="inline-block size-[18px] animate-spin rounded-full border-[2.5px] border-current border-r-transparent" aria-hidden />
                      Выдаём…
                    </>
                  ) : (
                    <>
                      Выдать классу
                      <ArrowUpRight className="size-[18px]" aria-hidden />
                    </>
                  )}
                </button>
              </div>

              {preview ? (
                <Preview
                  material={preview}
                  picked={picked?.id === preview.id}
                  onBack={() => setPreview(null)}
                  onPick={() => {
                    setPicked(preview);
                    setPreview(null);
                  }}
                />
              ) : null}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Card({ material, picked, onPick, onPeek }: { material: MaterialSummary; picked: boolean; onPick: () => void; onPeek: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={picked}
      aria-label={material.title}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onPick();
        }
      }}
      className={cn(
        "relative flex cursor-pointer flex-col overflow-hidden rounded-[22px] bg-card text-left transition-[box-shadow,transform] duration-200 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        picked ? "shadow-[0_0_0_3px_hsl(var(--primary))]" : "shadow-[inset_0_0_0_2px_hsl(var(--secondary))] hover:shadow-[inset_0_0_0_2px_hsl(var(--border)),0_10px_30px_-18px_rgba(16,24,40,0.35)]",
      )}
    >
      <div className="relative flex aspect-[16/10] flex-col justify-between overflow-hidden px-3.5 py-3 text-white sm:px-[18px] sm:py-4" style={{ backgroundColor: subjectColor(material.subject) }}>
        <BrandMark className="pointer-events-none absolute -bottom-10 -right-8 size-[140px] text-white opacity-[0.12]" />
        <span className="relative truncate text-[12.5px] font-semibold text-white/80">{[material.subject, gradesLabel(material.grades)].filter(Boolean).join(" · ")}</span>
        <span className="relative line-clamp-3 font-display text-[16px] font-extrabold leading-[1.12] tracking-[-0.03em] sm:text-[20px]">{material.title}</span>
      </div>
      {picked ? (
        <span className="absolute right-3 top-3 flex size-8 items-center justify-center rounded-full bg-white text-primary" aria-hidden>
          <Check className="size-[18px]" strokeWidth={3} />
        </span>
      ) : null}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2 sm:px-4 sm:py-3">
        <span className="hidden text-[13px] text-muted-foreground sm:inline">
          Обновлён {new Date(material.updatedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPeek();
          }}
          className="inline-flex h-[34px] items-center gap-1.5 rounded-full px-3 text-[13.5px] font-bold text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Eye className="size-4" aria-hidden />
          Посмотреть
        </button>
      </div>
    </div>
  );
}

/** Просмотр прямо в окне — так материал увидит ученик; ключи ответов сюда не приходят. */
function Preview({ material, picked, onBack, onPick }: { material: MaterialSummary; picked: boolean; onBack: () => void; onPick: () => void }) {
  const [full, setFull] = useState<Material | null>(null);
  const [failed, setFailed] = useState(false);
  const [responses, setResponses] = useState<Record<string, QuestionResponse>>({});
  useEffect(() => {
    getMaterial(material.id).then((d) => setFull(d.material), () => setFailed(true));
  }, [material.id]);
  const pub = useMemo(() => (full ? stripMaterialAnswerKeys(full, "picker-preview") : null), [full]);
  return (
    <div className="absolute inset-0 z-[3] flex flex-col bg-card" role="dialog" aria-label={`Просмотр: ${material.title}`}>
      <div className="flex items-center gap-3 border-b-2 border-secondary px-4 py-3.5 sm:px-[22px] sm:py-[18px]">
        <button type="button" onClick={onBack} aria-label="Назад к списку" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary transition-colors hover:bg-surface-3">
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <b className="min-w-0 flex-1 truncate font-display text-[18px] font-extrabold tracking-[-0.03em] text-foreground">{material.title}</b>
        <button type="button" onClick={onPick} className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-foreground px-5 text-[14.5px] font-bold text-white transition-colors hover:bg-[#1d2939]">
          {picked ? <Check className="size-[18px]" aria-hidden /> : null}
          {picked ? "Выбран" : "Выбрать"}
        </button>
      </div>
      <div className="flex-1 overflow-y-auto bg-background px-2 py-4 sm:px-6">
        {failed ? (
          <p className="py-12 text-center text-muted-foreground">Не удалось открыть материал.</p>
        ) : pub ? (
          <TextbookView material={pub} responses={responses} onResponseChange={(id, r) => setResponses((p) => ({ ...p, [id]: r }))} />
        ) : (
          <div className="mx-auto flex max-w-[640px] flex-col gap-3 pt-6">
            <Skeleton className="h-8 w-2/3 rounded-xl" />
            <Skeleton className="h-40 rounded-[22px]" />
          </div>
        )}
      </div>
    </div>
  );
}
