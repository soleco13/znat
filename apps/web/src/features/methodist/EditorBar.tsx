import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  AlignLeft,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Eye,
  GalleryHorizontalEnd,
  History,
  MoreHorizontal,
  PenLine,
} from "lucide-react";
import type { Material, MaterialLayout, MaterialStatus, MaterialValidationIssue, MaterialVersionSummary } from "@school/shared";

import { cn } from "@/lib/utils";
import { BrandMark } from "@/shared/ui/brand-mark";
import { notify } from "@/shared/ui/notify";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { isPlaceholderMeta } from "../materials/material-templates.js";
import { archiveMaterial, duplicateMaterial, getMaterialVersions, publishMaterial, restoreMaterial } from "../materials/materials-api.js";
import type { AutosaveStatus } from "../materials/useMaterialAutosave.js";
import { DotButton, MDialog, Pill, Segmented, Spinner, anim, display, gradesLabel } from "./kit.js";
import { EditMetaDialog } from "./MetaDialog.js";

export type EditorMode = "edit" | "preview";

const ISSUE_TITLE: Record<MaterialValidationIssue["code"], string> = {
  material_empty: "Материал пустой",
  empty_content: "Пустой блок",
  no_correct_answer: "Не отмечен верный ответ",
  zero_points: "Вопрос на 0 баллов",
  broken_asset: "Файл не загружен",
};

function SaveState({ status }: { status: AutosaveStatus }) {
  if (status === "pending" || status === "saving")
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Spinner className="size-3 border-2" />
        Сохраняем…
      </span>
    );
  if (status === "error")
    return (
      <span className="inline-flex items-center gap-1.5 text-warning">
        <AlertTriangle className="size-3.5" aria-hidden />
        Нет связи — сохраним, когда появится
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5 text-success">
      <Check className="size-3.5" aria-hidden />
      Сохранено
    </span>
  );
}

/**
 * Шапка листа методиста (макет 2026-12-12): назад, название и статус
 * сохранения, «Правка / Как видит ученик», одна главная кнопка публикации
 * и «⋯» (формат, версии, копия, архив). Публикация — в три шага: проверка,
 * подтверждение, готово; на каждом шаге видно, что происходит.
 */
export function EditorBar({
  material,
  materialId,
  status,
  isCurrent,
  mode,
  onModeChange,
  autosaveStatus,
  onFlushPending,
  onValidate,
  onStatusChange,
  onPublished,
  onLayoutChange,
  onSelectBlock,
  readers = "Репетиторы",
}: {
  material: Material;
  materialId: string;
  status: MaterialStatus;
  isCurrent: boolean;
  mode: EditorMode;
  onModeChange: (m: EditorMode) => void;
  autosaveStatus: AutosaveStatus;
  onFlushPending: () => Promise<void> | void;
  onValidate: () => Promise<MaterialValidationIssue[]>;
  onStatusChange: (s: MaterialStatus) => void;
  onPublished: () => void;
  onLayoutChange: (layout: MaterialLayout) => void;
  onSelectBlock: (blockId: string) => void;
  /** Кто видит опубликованное: у методиста «Матиса» — репетиторы, у школы — её учителя. */
  readers?: "Репетиторы" | "Учителя";
}) {
  const navigate = useNavigate();
  const published = status === "published";
  const upToDate = published && isCurrent;
  const back = published ? "/materials" : "/materials/edit";

  const [checking, setChecking] = useState(false);
  const [issues, setIssues] = useState<{ title: string; where: string; blockId?: string }[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [done, setDone] = useState(false);
  const [menu, setMenu] = useState(false);
  const [versions, setVersions] = useState(false);
  const [busy, setBusy] = useState<null | "copy" | "archive">(null);
  const box = useRef<HTMLDivElement>(null);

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

  async function startPublish() {
    setChecking(true);
    try {
      await onFlushPending();
      const found: { title: string; where: string; blockId?: string }[] = [];
      if (isPlaceholderMeta(material) || !material.title.trim() || material.subject.trim() === "—") found.push({ title: "Нет названия или предмета", where: "Впишите название и выберите предмет вверху листа" });
      const list = await onValidate();
      for (const i of list) found.push({ title: ISSUE_TITLE[i.code] ?? "Нужно поправить", where: i.message, blockId: i.blockId ?? undefined });
      if (found.length > 0) setIssues(found);
      else setConfirm(true);
    } catch {
      notify.error("Не удалось проверить материал — проверьте интернет и попробуйте ещё раз");
    } finally {
      setChecking(false);
    }
  }

  async function doPublish() {
    setPublishing(true);
    try {
      await onFlushPending();
      await publishMaterial(materialId);
      onStatusChange("published");
      onPublished();
      setConfirm(false);
      setDone(true);
    } catch (e) {
      notify.error("Не удалось опубликовать", { text: e instanceof Error && e.message ? e.message : "Попробуйте ещё раз через минуту" });
    } finally {
      setPublishing(false);
    }
  }

  async function copy() {
    setBusy("copy");
    try {
      await onFlushPending();
      const { materialId: id } = await duplicateMaterial(materialId);
      setMenu(false);
      notify.success("Копия создана", { text: "Открыли её — это черновик" });
      navigate(`/materials/edit/${id}`);
    } catch {
      notify.error("Не удалось сделать копию — попробуйте ещё раз");
    } finally {
      setBusy(null);
    }
  }

  async function archive() {
    setBusy("archive");
    try {
      await onFlushPending();
      await archiveMaterial(materialId);
      notify.success("Убрано в архив", {
        text: `${readers} его больше не видят`,
        actions: [
          {
            label: "Вернуть",
            primary: true,
            onClick: () => void restoreMaterial(materialId).then(() => notify.success("Материал снова в библиотеке"), () => notify.error("Не удалось вернуть")),
          },
        ],
      });
      navigate(back);
    } catch {
      notify.error("Не удалось убрать в архив — попробуйте ещё раз");
      setBusy(null);
    }
  }

  const layout = material.settings.layout;
  const item = "flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left text-[15px] font-semibold transition-colors hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none disabled:opacity-60";

  return (
    <>
      <div className="sticky top-0 z-20 -mx-4 bg-background/90 px-4 backdrop-blur-md sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-3 py-3 sm:h-20 sm:flex-nowrap sm:py-0">
          <Link to={back} aria-label="Назад" title="Назад" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-card text-foreground transition-[background-color,transform] hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95">
            <ArrowLeft className="size-5" aria-hidden />
          </Link>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-display text-[17px] font-extrabold tracking-[-0.03em] text-foreground sm:text-[18px]">{material.title || "Без названия"}</span>
            <span className="flex min-w-0 items-center gap-2 text-[13px]">
              <span
                className={cn(
                  "min-w-0 truncate rounded-full px-2 py-0.5 text-[12px] font-bold sm:shrink-0",
                  !published ? "bg-secondary text-muted-foreground" : isCurrent ? "bg-success/10 text-success" : "bg-accent text-primary",
                )}
              >
                {status === "review" ? "На проверке" : !published ? "Черновик" : isCurrent ? "В библиотеке" : "Есть неопубликованные правки"}
              </span>
              <span className="hidden truncate sm:inline">
                <SaveState status={autosaveStatus} />
              </span>
            </span>
          </div>
          <Segmented<EditorMode>
            label="Режим"
            value={mode}
            onChange={onModeChange}
            className="order-last w-full sm:order-none sm:w-auto"
            options={[
              { value: "edit", label: <><PenLine className="size-4" aria-hidden />Правка</> },
              { value: "preview", label: <><Eye className="size-4" aria-hidden /><span className="hidden sm:inline">Как видит ученик</span><span className="sm:hidden">Ученик</span></> },
            ]}
          />
          <Pill
            variant={upToDate ? "soft" : "dark"}
            disabled={upToDate}
            busy={checking}
            busyLabel="Проверяем…"
            onClick={() => void startPublish()}
            className="h-11 px-4 text-[14px] sm:h-12 sm:px-6 sm:text-[15px]"
          >
            {upToDate ? <Check className="size-[18px]" aria-hidden /> : null}
            {/* На телефоне «В библиотеке» уже написано рядом с названием — в кнопке хватает галочки. */}
            {upToDate ? <span className="sr-only sm:not-sr-only">Опубликовано</span> : <span>Опубликовать{published ? <span className="hidden sm:inline"> правки</span> : null}</span>}
            {upToDate ? null : <ArrowUpRight className="hidden size-[18px] sm:block" aria-hidden />}
          </Pill>
          <div ref={box} className="relative">
            <DotButton tone="card" label="Ещё" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((o) => !o)}>
              <MoreHorizontal className="size-5" aria-hidden />
            </DotButton>
            {menu ? (
              <div role="menu" className="pf-ease absolute right-0 top-14 z-30 flex w-[260px] flex-col gap-0.5 rounded-[22px] bg-card p-2 shadow-[0_24px_60px_-20px_rgba(16,24,40,0.35)]" style={anim("pf-pop", 0.25)}>
                <p className="px-3 pb-1 pt-2 text-[13px] font-semibold text-muted-foreground">Как ученик проходит</p>
                {(
                  [
                    ["slides", "Слайдами", GalleryHorizontalEnd],
                    ["scroll", "Одной страницей", AlignLeft],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button key={key} role="menuitemradio" aria-checked={layout === key} type="button" className={item} onClick={() => { onLayoutChange(key); setMenu(false); }}>
                    <Icon className="size-[18px]" aria-hidden />
                    {label}
                    {layout === key ? <Check className="ml-auto size-[18px] text-primary" aria-hidden /> : null}
                  </button>
                ))}
                <span className="mx-2 my-1 h-px bg-secondary" />
                <button role="menuitem" type="button" className={item} onClick={() => { setMenu(false); setVersions(true); }}>
                  <History className="size-[18px]" aria-hidden />
                  История версий
                </button>
                <button role="menuitem" type="button" className={item} onClick={() => void copy()} disabled={busy !== null}>
                  {busy === "copy" ? <Spinner /> : <Copy className="size-[18px]" aria-hidden />}
                  {busy === "copy" ? "Копируем…" : "Сделать копию"}
                </button>
                <button role="menuitem" type="button" className={cn(item, "text-destructive")} onClick={() => void archive()} disabled={busy !== null}>
                  {busy === "archive" ? <Spinner /> : <Archive className="size-[18px]" aria-hidden />}
                  {busy === "archive" ? "Убираем…" : "Убрать в архив"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <MDialog
        open={issues !== null}
        onOpenChange={(o) => !o && setIssues(null)}
        first="Почти готово"
        second={issues ? `${issues.length === 1 ? "осталось одно место" : `осталось ${issues.length} ${issues.length < 5 ? "места" : "мест"}`}` : undefined}
      >
        <ul className="flex flex-col gap-2.5">
          {issues?.map((x, i) => (
            <li key={i}>
              <button
                type="button"
                onClick={() => {
                  setIssues(null);
                  if (x.blockId) onSelectBlock(x.blockId);
                  else document.getElementById("material-title")?.focus();
                }}
                className="group flex w-full items-center gap-3.5 rounded-[22px] bg-secondary p-2.5 pr-4 text-left transition-colors hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-warning/10 text-warning">
                  <AlertTriangle className="size-[18px]" aria-hidden />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[15.5px] font-bold text-foreground">{x.title}</span>
                  <span className="truncate text-sm text-muted-foreground">{x.where}</span>
                </span>
                <ArrowRight className="size-5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Pill variant="soft" onClick={() => setIssues(null)}>
            Понятно
          </Pill>
        </div>
      </MDialog>

      <MDialog
        open={confirm}
        onOpenChange={setConfirm}
        first={published ? "Обновить" : "Опубликовать"}
        second={`«${material.title}»?`}
        dismissable={!publishing}
      >
        <p className="text-[16px] leading-relaxed text-text-2">
          {published
            ? `${readers} сразу увидят новую версию. Ответы учеников на уроках, которые уже прошли, сохранятся.`
            : readers === "Учителя"
              ? "Учителя сразу увидят материал в библиотеке."
              : "Материал появится в библиотеке у всех репетиторов, которым она доступна по тарифу."}
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Pill variant="ghost" onClick={() => setConfirm(false)} disabled={publishing}>
            Не сейчас
          </Pill>
          <Pill busy={publishing} busyLabel={published ? "Обновляем…" : "Публикуем…"} onClick={() => void doPublish()}>
            {published ? "Обновить" : "Опубликовать"}
            <ArrowUpRight className="size-[18px]" aria-hidden />
          </Pill>
        </div>
      </MDialog>

      <PublishedDialog open={done} onOpenChange={setDone} title={material.title} whose={readers === "Учителя" ? "учителей" : "репетиторов"} />
      <VersionsDialog open={versions} onOpenChange={setVersions} materialId={materialId} />
    </>
  );
}

function PublishedDialog({ open, onOpenChange, title, whose }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; whose: string }) {
  const navigate = useNavigate();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="pf-ease fixed inset-0 z-50 bg-scrim/50 backdrop-blur-[5px]" style={anim("pf-fade", 0.3)} />
        <DialogPrimitive.Content aria-describedby={undefined} className="pf-root fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-3 focus:outline-none sm:p-6">
          <div className="pf-ease-in-out relative flex w-full max-w-[560px] flex-col items-center overflow-hidden rounded-[32px] bg-primary px-6 pb-9 pt-12 text-center text-white" style={anim("pf-bloom", 1)}>
            <span aria-hidden className="pf-ease pointer-events-none absolute -bottom-20 -left-12" style={anim("pf-zoom", 1.6)}>
              <BrandMark className="size-64 text-white/[0.08]" />
            </span>
            <span className="pf-ease flex size-20 items-center justify-center rounded-full bg-card text-primary" style={anim("pf-dot", 0.6, 0.3)}>
              <Check className="size-9" strokeWidth={2.75} aria-hidden />
            </span>
            <DialogPrimitive.Title className={cn(display, "relative mt-7 text-[34px] leading-[1] sm:text-[40px]")}>
              <span className="block overflow-hidden pb-[0.08em]">
                <span className="pf-ease block" style={anim("pf-line", 0.8, 0.45)}>
                  Опубликовано
                </span>
              </span>
            </DialogPrimitive.Title>
            <p className="pf-ease relative mt-4 max-w-[400px] text-[15.5px] leading-relaxed text-white/75" style={anim("pf-fade", 0.5, 0.7)}>
              «{title}» уже в библиотеке у {whose}.
            </p>
            <div className="pf-ease relative mt-8 flex flex-wrap justify-center gap-2.5" style={anim("pf-rise", 0.7, 0.85)}>
              <Pill variant="white" onClick={() => navigate("/materials")}>
                В библиотеку
                <ArrowUpRight className="size-[18px]" aria-hidden />
              </Pill>
              <Pill variant="ghost" className="bg-white/15 text-white enabled:hover:bg-white/25 enabled:hover:text-white" onClick={() => onOpenChange(false)}>
                Остаться
              </Pill>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function VersionsDialog({ open, onOpenChange, materialId }: { open: boolean; onOpenChange: (o: boolean) => void; materialId: string }) {
  const [items, setItems] = useState<MaterialVersionSummary[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    setItems(null);
    setError(false);
    getMaterialVersions(materialId).then((r) => setItems(r.items), () => setError(true));
  }, [open, materialId]);
  return (
    <MDialog open={open} onOpenChange={onOpenChange} first="История версий">
      {error ? (
        <p className="text-[15px] text-destructive">Не удалось загрузить — попробуйте ещё раз.</p>
      ) : items === null ? (
        <p className="flex items-center gap-2 text-[15px] text-muted-foreground">
          <Spinner className="size-4 border-2" />
          Загружаем…
        </p>
      ) : items.length === 0 ? (
        <p className="text-[15px] text-muted-foreground">Версий пока нет — они появятся после первой публикации.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((v) => (
            <li key={v.versionId} className="flex items-center justify-between gap-3 rounded-[18px] bg-secondary px-4 py-3">
              <span className="font-semibold text-foreground">Версия {v.version}</span>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                {new Date(v.createdAt).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}
                {v.isCurrent ? <span className="rounded-full bg-success/10 px-2 py-0.5 text-[12px] font-bold text-success">в библиотеке</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </MDialog>
  );
}

/** Шапка чужого материала (библиотека «Матиса»): только смотреть и взять копию себе. */
export function ReadBar({ title, onCopy }: { title: string; onCopy: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="sticky top-0 z-20 -mx-4 bg-background/90 px-4 backdrop-blur-md sm:-mx-6 sm:px-6">
      <div className="flex min-h-20 items-center gap-3 py-3">
        <Link to="/materials" aria-label="Назад" title="Назад" className="flex size-11 shrink-0 items-center justify-center rounded-full bg-card text-foreground transition-[background-color,transform] hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95">
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-display text-[17px] font-extrabold tracking-[-0.03em] text-foreground sm:text-[18px]">{title}</span>
          <span className="text-[13px] text-muted-foreground">Материал Матиса</span>
        </div>
        <Pill
          busy={busy}
          busyLabel="Копируем…"
          onClick={() => {
            setBusy(true);
            void onCopy().finally(() => setBusy(false));
          }}
        >
          Взять себе
        </Pill>
      </div>
    </div>
  );
}

/** Под названием листа: большое поле названия и чипы предмета, класса и темы. */
export function SheetHead({
  material,
  onTitle,
  onSaveMeta,
}: {
  material: Material;
  onTitle: (title: string) => void;
  onSaveMeta: (meta: { subject: string; grades: number[]; topic?: string }) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const placeholder = isPlaceholderMeta(material);
  const chip = "inline-flex min-h-10 items-center gap-2 rounded-[20px] bg-secondary px-4 py-1.5 text-left text-[14px] font-semibold transition-[background-color,transform] duration-200 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]";
  return (
    <div className="mb-8">
      <label htmlFor="material-title" className="sr-only">
        Название материала
      </label>
      <textarea
        id="material-title"
        rows={1}
        value={placeholder ? "" : material.title}
        onChange={(e) => onTitle(e.target.value.replace(/\n/g, " "))}
        onInput={(e) => {
          const t = e.currentTarget;
          t.style.height = "auto";
          t.style.height = `${t.scrollHeight}px`;
        }}
        ref={(t) => {
          if (t) {
            t.style.height = "auto";
            t.style.height = `${t.scrollHeight}px`;
          }
        }}
        placeholder="Название материала"
        maxLength={200}
        className={cn(display, "w-full resize-none overflow-hidden bg-transparent text-[32px] leading-[1.05] text-foreground outline-none placeholder:text-text-3 sm:text-[44px]")}
      />
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className={chip} onClick={() => setOpen(true)}>
          <BookOpen className="size-4" aria-hidden />
          {placeholder || material.subject === "—" ? <span className="text-primary">Выбрать предмет</span> : material.subject}
        </button>
        <button type="button" className={chip} onClick={() => setOpen(true)}>
          {gradesLabel(material.grades) || "Класс"}
        </button>
        <button type="button" className={cn(chip, !material.topic && "text-muted-foreground")} onClick={() => setOpen(true)}>
          {material.topic || "+ Тема"}
        </button>
      </div>
      <EditMetaDialog open={open} onOpenChange={setOpen} meta={material} onSave={onSaveMeta} />
    </div>
  );
}
