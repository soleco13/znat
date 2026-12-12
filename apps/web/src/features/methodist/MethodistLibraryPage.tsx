import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Archive, ArrowRight, Copy, MoreHorizontal, PenLine, RotateCcw, Search } from "lucide-react";
import { MATERIAL_ARCHIVE_DAYS, type MaterialSummary } from "@school/shared";

import { cn } from "@/lib/utils";
import { useAsync } from "@/shared/hooks/use-async";
import { ErrorState } from "@/shared/ui/error-state";
import { notify } from "@/shared/ui/notify";
import { Skeleton } from "@/shared/ui/skeleton";
import { archiveMaterial, duplicateMaterial, listMaterials, restoreMaterial } from "../materials/materials-api.js";
import { Chip, DotButton, Pill, Segmented, anim, display, gradesLabel, subjectColor } from "./kit.js";

type Tab = "published" | "archive";

/**
 * «Библиотека» методиста (макет 2026-12-12): опубликованные материалы
 * карточками и архив. Фильтры — предмет и класс кнопками, поиск по названию;
 * у карточки меню «Редактировать / Сделать копию / Убрать в архив».
 */
export function MethodistLibraryPage() {
  const [tab, setTab] = useState<Tab>("published");
  const pub = useAsync(() => listMaterials({ status: "published" }), []);
  const arch = useAsync(() => listMaterials({ archived: true }), []);
  const active = tab === "published" ? pub : arch;
  const items = useMemo(() => active.data?.items ?? [], [active.data]);

  const [subject, setSubject] = useState("");
  const [grade, setGrade] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    document.title = "Библиотека — Матис";
  }, []);

  const subjects = useMemo(() => [...new Set(items.map((m) => m.subject))].sort((a, b) => a.localeCompare(b, "ru")), [items]);
  const grades = useMemo(
    () => [...new Set(items.filter((m) => !subject || m.subject === subject).flatMap((m) => m.grades))].sort((a, b) => a - b),
    [items, subject],
  );
  const needle = query.trim().toLowerCase();
  const list = items.filter(
    (m) =>
      (!subject || m.subject === subject) &&
      (grade === null || m.grades.includes(grade)) &&
      (!needle || m.title.toLowerCase().includes(needle) || (m.topic ?? "").toLowerCase().includes(needle)),
  );
  const filtered = Boolean(subject || grade !== null || needle);
  const reset = () => {
    setSubject("");
    setGrade(null);
    setQuery("");
  };

  function pickTab(t: Tab) {
    setTab(t);
    reset();
  }

  function reloadBoth() {
    pub.reload();
    arch.reload();
  }

  return (
    <div className="flex flex-col">
      <div className="mb-7 mt-6 flex flex-wrap items-end justify-between gap-5">
        <h1 className={cn(display, "text-[44px] leading-none sm:text-[64px]")}>
          <span className="block overflow-hidden pb-[0.06em]">
            <span className="pf-ease block" style={anim("pf-line", 0.8, 0.1)}>
              Библиотека
            </span>
          </span>
        </h1>
        <label className="pf-ease relative w-full sm:w-[340px]" style={anim("pf-fade", 0.5, 0.3)}>
          <Search className="pointer-events-none absolute left-[18px] top-1/2 size-[18px] -translate-y-1/2 text-text-3" aria-hidden />
          <span className="sr-only">Найти материал</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Найти по названию или теме"
            className="h-[52px] w-full rounded-full bg-card pl-[50px] pr-5 text-[15px] text-foreground outline-none transition-shadow placeholder:text-text-3 focus-visible:ring-[3.5px] focus-visible:ring-primary/20"
          />
        </label>
      </div>

      <div className="pf-ease mb-7 flex flex-col gap-3" style={anim("pf-fade", 0.5, 0.2)}>
        <Segmented<Tab>
          label="Что показать"
          value={tab}
          onChange={pickTab}
          className="self-start"
          options={[
            { value: "published", label: "Опубликованные" },
            {
              value: "archive",
              label: (
                <>
                  <Archive className="size-4" aria-hidden />
                  Архив{arch.data?.items.length ? ` · ${arch.data.items.length}` : ""}
                </>
              ),
            },
          ]}
        />
        {subjects.length > 1 ? (
          <div role="group" aria-label="Предмет" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
            <Chip pressed={!subject} onClick={() => { setSubject(""); setGrade(null); }}>
              Все предметы
            </Chip>
            {subjects.map((s) => (
              <Chip key={s} pressed={subject === s} onClick={() => { setSubject(s); setGrade(null); }}>
                {s}
              </Chip>
            ))}
          </div>
        ) : null}
        {grades.length > 1 || filtered ? (
          <div role="group" aria-label="Класс" className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
            {grades.length > 1 ? (
              <>
                <span className="mr-1 shrink-0 text-[13.5px] font-semibold text-muted-foreground">Класс</span>
                {grades.map((g) => (
                  <Chip key={g} className="min-w-11 px-3 tabular-nums" pressed={grade === g} onClick={() => setGrade(grade === g ? null : g)}>
                    {g}
                  </Chip>
                ))}
              </>
            ) : null}
            {filtered ? (
              <Pill variant="ghost" size="sm" onClick={reset}>
                Сбросить
              </Pill>
            ) : null}
          </div>
        ) : null}
      </div>

      {tab === "archive" ? (
        <p className="-mt-3 mb-5 text-sm text-muted-foreground">
          Материалы в архиве не видны репетиторам. Через {MATERIAL_ARCHIVE_DAYS} дней удаляются сами, если ни разу не выдавались на уроках.
        </p>
      ) : null}

      {active.loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]" aria-busy="true" aria-label="Загружаем материалы">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-[236px] rounded-[28px]" />
          ))}
        </div>
      ) : active.error ? (
        <ErrorState description="Не удалось загрузить библиотеку" onRetry={active.reload} />
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center rounded-[28px] bg-card px-6 py-14 text-center">
          <h2 className={cn(display, "text-[26px] leading-tight text-foreground")}>
            {filtered ? "Ничего не нашлось" : tab === "archive" ? "Архив пуст" : "Пока пусто"}
          </h2>
          <p className="mt-2.5 max-w-[46ch] text-[15px] text-muted-foreground">
            {filtered
              ? "Попробуйте другое название или сбросьте фильтры."
              : tab === "archive"
                ? "Сюда попадают материалы, которые вы убрали из библиотеки."
                : "Опубликованные материалы появятся здесь — их увидят репетиторы."}
          </p>
          {filtered ? (
            <Pill variant="soft" className="mt-6" onClick={reset}>
              Сбросить фильтры
            </Pill>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(300px,1fr))]">
          {list.map((m, i) =>
            tab === "published" ? (
              <PublishedCard key={m.id} material={m} index={i} onChanged={reloadBoth} />
            ) : (
              <ArchivedCard key={m.id} material={m} index={i} onChanged={reloadBoth} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function CardTop({ material }: { material: MaterialSummary }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5 text-sm font-semibold text-muted-foreground">
      <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: subjectColor(material.subject) }} aria-hidden />
      <span className="truncate">{[material.subject, gradesLabel(material.grades)].filter(Boolean).join(" · ")}</span>
    </span>
  );
}

function PublishedCard({ material, index, onChanged }: { material: MaterialSummary; index: number; onChanged: () => void }) {
  const navigate = useNavigate();
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState<null | "copy" | "archive">(null);
  const box = useRef<HTMLDivElement>(null);
  const open = () => navigate(`/materials/edit/${material.id}`);

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [menu]);

  async function copy() {
    setBusy("copy");
    try {
      const { materialId } = await duplicateMaterial(material.id);
      notify.success("Копия создана", { text: "Она в разделе «Создание», черновиком" });
      navigate(`/materials/edit/${materialId}`);
    } catch {
      notify.error("Не удалось сделать копию — попробуйте ещё раз");
      setBusy(null);
    }
  }

  async function archive() {
    setBusy("archive");
    try {
      await archiveMaterial(material.id);
      onChanged();
      notify.success("Убрано в архив", {
        text: "Репетиторы его больше не видят",
        actions: [
          {
            label: "Вернуть",
            primary: true,
            onClick: () => void restoreMaterial(material.id).then(onChanged, () => notify.error("Не удалось вернуть — попробуйте ещё раз")),
          },
        ],
      });
    } catch {
      notify.error("Не удалось убрать в архив — попробуйте ещё раз");
      setBusy(null);
    }
  }

  const item = "flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left text-[15px] font-semibold transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none disabled:opacity-60";
  return (
    <article
      className="pf-ease group relative flex min-h-[236px] cursor-pointer flex-col justify-between gap-9 rounded-[28px] bg-card p-6 transition-[background-color,transform] duration-200 hover:bg-[color-mix(in_srgb,hsl(var(--card))_70%,hsl(var(--secondary)))] active:scale-[0.99] sm:p-7"
      style={anim("pf-pop", 0.6, 0.1 + Math.min(index, 12) * 0.04)}
      onClick={(e) => {
        if (!(e.target as HTMLElement).closest("button,a,[role=menu]")) open();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <CardTop material={material} />
        <div ref={box} className="relative">
          <DotButton size="sm" label="Действия с материалом" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((o) => !o)}>
            <MoreHorizontal className="size-[18px]" aria-hidden />
          </DotButton>
          {menu ? (
            <div role="menu" className="pf-ease absolute right-0 top-11 z-20 flex w-[240px] flex-col gap-0.5 rounded-[22px] bg-card p-2 shadow-[0_24px_60px_-20px_rgba(16,24,40,0.35)]" style={anim("pf-pop", 0.25)}>
              <button role="menuitem" type="button" className={item} onClick={open}>
                <PenLine className="size-[18px]" aria-hidden />
                Редактировать
              </button>
              <button role="menuitem" type="button" className={item} onClick={() => void copy()} disabled={busy !== null}>
                {busy === "copy" ? <span className="inline-block size-[18px] animate-spin rounded-full border-[2.5px] border-current border-r-transparent" /> : <Copy className="size-[18px]" aria-hidden />}
                {busy === "copy" ? "Копируем…" : "Сделать копию"}
              </button>
              <button role="menuitem" type="button" className={cn(item, "text-destructive")} onClick={() => void archive()} disabled={busy !== null}>
                {busy === "archive" ? <span className="inline-block size-[18px] animate-spin rounded-full border-[2.5px] border-current border-r-transparent" /> : <Archive className="size-[18px]" aria-hidden />}
                {busy === "archive" ? "Убираем…" : "Убрать в архив"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
      <h3 className={cn(display, "break-words text-[25px] leading-[1.08] tracking-[-0.04em] text-foreground")}>
        <a
          href={`/materials/edit/${material.id}`}
          onClick={(e) => {
            e.preventDefault();
            open();
          }}
          className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {material.title}
        </a>
      </h3>
      <div className="flex items-center justify-between gap-3">
        {material.hasPendingEdits ? (
          <span className="rounded-full bg-accent px-2.5 py-1 text-[12.5px] font-bold text-primary">Есть неопубликованные правки</span>
        ) : (
          <span className="text-sm text-muted-foreground">
            Обновлён {new Date(material.updatedAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}
          </span>
        )}
        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary transition-[background-color,color,transform] duration-200 ease-ds group-hover:-rotate-45 group-hover:bg-foreground group-hover:text-white">
          <ArrowRight className="size-[18px]" />
        </span>
      </div>
    </article>
  );
}

function ArchivedCard({ material, index, onChanged }: { material: MaterialSummary; index: number; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const removeAt = material.archivedAt ? new Date(new Date(material.archivedAt).getTime() + MATERIAL_ARCHIVE_DAYS * 86_400_000) : null;
  async function restore() {
    setBusy(true);
    try {
      await restoreMaterial(material.id);
      notify.success("Материал снова в библиотеке");
      onChanged();
    } catch {
      notify.error("Не удалось вернуть — попробуйте ещё раз");
      setBusy(false);
    }
  }
  return (
    <article
      className="pf-ease flex min-h-[220px] flex-col justify-between gap-9 rounded-[28px] p-6 shadow-[inset_0_0_0_2px_hsl(var(--border))] sm:p-7"
      style={anim("pf-pop", 0.6, 0.1 + Math.min(index, 12) * 0.04)}
    >
      <CardTop material={material} />
      <h3 className={cn(display, "break-words text-[25px] leading-[1.08] tracking-[-0.04em] text-muted-foreground")}>{material.title}</h3>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">
          {removeAt ? `Удалится ${removeAt.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}` : "В архиве"}
        </span>
        <Pill variant="soft" size="sm" busy={busy} busyLabel="Возвращаем…" onClick={() => void restore()}>
          <RotateCcw className="size-4" aria-hidden />
          Вернуть
        </Pill>
      </div>
    </article>
  );
}
