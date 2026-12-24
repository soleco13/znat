import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Plus } from "lucide-react";
import type { MaterialSummary } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAsync } from "@/shared/hooks/use-async";
import { BrandMark } from "@/shared/ui/brand-mark";
import { ErrorState } from "@/shared/ui/error-state";
import { Skeleton } from "@/shared/ui/skeleton";
import { isPlaceholderMeta } from "../materials/material-templates.js";
import { listMaterials } from "../materials/materials-api.js";
import { anim, display, gradesLabel, pill, subjectColor, subjectInitial, whenLabel } from "./kit.js";
import { NewMaterialDialog } from "./MetaDialog.js";

function metaLine(m: MaterialSummary): string {
  if (isPlaceholderMeta(m)) return `Без предмета · ${whenLabel(m.updatedAt)}`;
  return [m.subject, gradesLabel(m.grades), whenLabel(m.updatedAt)].filter(Boolean).join(" · ");
}

/**
 * «Создание» — рабочая страница методиста (макет 2026-12-12): синяя плитка
 * «Новый материал», последний начатый материал крупно и всё, что ещё в
 * работе, — черновики и опубликованные с неопубликованными правками.
 */
export function MethodistCreatePage() {
  const { data, error, loading, reload } = useAsync(() => listMaterials(), []);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    document.title = "Создание — Матис";
  }, []);

  const inWork = useMemo(
    () =>
      (data?.items ?? [])
        .filter((m) => m.status !== "published" || m.hasPendingEdits)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [data],
  );
  const [last, ...rest] = inWork;

  return (
    <div className="flex flex-col">
      <h1 className={cn(display, "mb-8 mt-6 text-[44px] leading-none sm:text-[64px]")}>
        <span className="block overflow-hidden pb-[0.06em]">
          <span className="pf-ease block" style={anim("pf-line", 0.8, 0.1)}>
            Создание
          </span>
        </span>
      </h1>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
        <section
          className="pf-ease-in-out relative flex min-h-[300px] flex-col justify-between gap-10 overflow-hidden rounded-[28px] bg-primary p-6 text-white sm:min-h-[340px] sm:p-10"
          style={anim("pf-bloom", 1)}
        >
          <span aria-hidden className="pf-ease pointer-events-none absolute -bottom-20 -right-16" style={anim("pf-zoom", 1.6)}>
            <BrandMark className="size-[300px] text-white/[0.08]" />
          </span>
          <div className="relative">
            <h2 className={cn(display, "text-[36px] leading-[1] sm:text-[52px]")}>
              <span className="block overflow-hidden pb-[0.08em]">
                <span className="pf-ease block" style={anim("pf-line", 0.8, 0.35)}>
                  Новый материал
                </span>
              </span>
              <span className="block overflow-hidden pb-[0.08em] text-white/55">
                <span className="pf-ease block" style={anim("pf-line", 0.8, 0.47)}>
                  для библиотеки
                </span>
              </span>
            </h2>
            <p className="pf-ease mt-4 max-w-[34ch] text-base text-white/75" style={anim("pf-fade", 0.5, 0.6)}>
              Название, предмет и класс — остальное соберёте из готовых блоков.
            </p>
          </div>
          <div className="relative">
            <button
              type="button"
              onClick={() => setCreating(true)}
              className={cn(pill("white"), "pf-ease")}
              style={anim("pf-slide-x", 0.7, 0.7)}
            >
              <Plus className="size-[18px]" aria-hidden />
              Создать материал
            </button>
          </div>
        </section>

        {loading ? (
          <Skeleton className="min-h-[220px] rounded-[28px]" />
        ) : last ? (
          <Link
            to={`/materials/edit/${last.id}`}
            className="pf-ease group flex min-h-[220px] min-w-0 flex-col justify-between gap-7 rounded-[28px] bg-card p-6 transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-8"
            style={anim("pf-pop", 0.6, 0.15)}
          >
            <span className="flex items-center justify-between">
              <span className="text-sm font-semibold text-muted-foreground">Продолжить</span>
              <span className="flex size-11 items-center justify-center rounded-full bg-secondary text-foreground transition-transform duration-200 ease-ds group-hover:rotate-45">
                <ArrowUpRight className="size-5" aria-hidden />
              </span>
            </span>
            <span className="min-w-0">
              <span className={cn(display, "block break-words text-[30px] leading-[1.05] tracking-[-0.04em] text-foreground")}>{last.title}</span>
              <span className="mt-3 block text-[15px] text-muted-foreground">{metaLine(last)}</span>
            </span>
          </Link>
        ) : (
          <div className="pf-ease flex min-h-[220px] flex-col justify-between gap-7 rounded-[28px] bg-card p-6 sm:p-8" style={anim("pf-pop", 0.6, 0.15)}>
            <span className="text-sm font-semibold text-muted-foreground">Продолжить</span>
            <span>
              <span className={cn(display, "block text-[28px] leading-tight text-text-3")}>Черновиков нет</span>
              <span className="mt-3 block text-[15px] text-muted-foreground">Начатые материалы появятся здесь.</span>
            </span>
          </div>
        )}

        {error ? (
          <div className="lg:col-span-2">
            <ErrorState description="Не удалось загрузить материалы" onRetry={reload} />
          </div>
        ) : rest.length > 0 ? (
          <section className="pf-ease flex flex-col gap-5 rounded-[28px] bg-card p-5 sm:p-8 lg:col-span-2" style={anim("pf-rise", 0.9, 0.25)}>
            <h2 className="text-sm font-semibold text-muted-foreground">Ещё в работе</h2>
            <ul className="flex flex-col gap-2.5">
              {rest.map((m, i) => (
                <li key={m.id} className="pf-ease" style={anim("pf-slide-x", 0.7, 0.4 + Math.min(i, 8) * 0.06)}>
                  <Link
                    to={`/materials/edit/${m.id}`}
                    className="group flex items-center gap-3 rounded-[22px] bg-secondary p-2.5 pr-4 transition-[background-color,transform] duration-200 hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99] sm:gap-4 sm:p-3 sm:pr-5"
                  >
                    <span
                      className="dark:saturate-[.75] dark:brightness-90 flex size-11 shrink-0 items-center justify-center rounded-full font-display text-[16px] font-extrabold tracking-[-0.03em] text-white sm:size-12"
                      style={{ backgroundColor: subjectColor(m.subject) }}
                      aria-hidden
                    >
                      {isPlaceholderMeta(m) ? "?" : subjectInitial(m.subject)}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[16.5px] font-bold tracking-[-0.02em] text-foreground">{m.title}</span>
                      <span className="truncate text-sm text-muted-foreground">{metaLine(m)}</span>
                    </span>
                    {m.hasPendingEdits ? (
                      <span className="hidden shrink-0 rounded-full bg-accent px-2.5 py-1 text-[12.5px] font-bold text-primary sm:inline">
                        Правки к опубликованному
                      </span>
                    ) : null}
                    <ArrowRight className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 ease-ds group-hover:translate-x-1" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <NewMaterialDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
