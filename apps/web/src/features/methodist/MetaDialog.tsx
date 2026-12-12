import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlignLeft, ArrowUpRight, Check, GalleryHorizontalEnd } from "lucide-react";
import type { MaterialLayout } from "@school/shared";

import { cn } from "@/lib/utils";
import { notify } from "@/shared/ui/notify";
import { buildBlankMaterial } from "../materials/material-templates.js";
import { createMaterial } from "../materials/materials-api.js";
import { Chip, FieldLabel, MDialog, Pill, SUBJECT_OPTIONS, SUBJECT_OTHER, textInput } from "./kit.js";

export interface MaterialMeta {
  title: string;
  subject: string;
  grades: number[];
  topic?: string;
}

const GRADES = Array.from({ length: 11 }, (_, i) => i + 1);

function splitSubject(subject: string): { choice: string; other: string } {
  if (!subject || subject === "—") return { choice: "", other: "" };
  return (SUBJECT_OPTIONS as readonly string[]).includes(subject) ? { choice: subject, other: "" } : { choice: SUBJECT_OTHER, other: subject };
}

/**
 * Поля «название / предмет / классы» — общие для создания материала и
 * правки его данных. Предмет — из фиксированного списка, «Другое» — своим
 * словом (решение владельца 2026-12-12).
 */
function MetaFields({
  value,
  onChange,
  withTitle,
  withTopic,
}: {
  value: { title: string; choice: string; other: string; grades: number[]; topic: string };
  onChange: (patch: Partial<{ title: string; choice: string; other: string; grades: number[]; topic: string }>) => void;
  withTitle: boolean;
  withTopic: boolean;
}) {
  const ids = useId();
  return (
    <>
      {withTitle ? (
        <div className="flex flex-col gap-2.5">
          <FieldLabel htmlFor={`${ids}-t`}>Название</FieldLabel>
          <input
            id={`${ids}-t`}
            autoFocus
            className={textInput}
            value={value.title}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Например, «Теорема Виета»"
            autoComplete="off"
            maxLength={200}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-2.5">
        <span className="text-sm font-semibold text-muted-foreground">Предмет</span>
        <div role="group" aria-label="Предмет" className="flex flex-wrap gap-2">
          {SUBJECT_OPTIONS.map((s) => (
            <Chip key={s} tone="soft" pressed={value.choice === s} onClick={() => onChange({ choice: s })}>
              {s}
            </Chip>
          ))}
        </div>
        {value.choice === SUBJECT_OTHER ? (
          <input
            aria-label="Какой предмет"
            className={cn(textInput, "h-12 text-[15.5px]")}
            value={value.other}
            onChange={(e) => onChange({ other: e.target.value })}
            placeholder="Какой предмет?"
            maxLength={60}
            autoFocus
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-2.5">
        <span className="text-sm font-semibold text-muted-foreground">Класс — можно несколько</span>
        <div role="group" aria-label="Класс" className="flex flex-wrap gap-2">
          {GRADES.map((g) => (
            <Chip
              key={g}
              tone="soft"
              className="min-w-11 px-3 tabular-nums"
              pressed={value.grades.includes(g)}
              onClick={() =>
                onChange({ grades: value.grades.includes(g) ? value.grades.filter((x) => x !== g) : [...value.grades, g].sort((a, b) => a - b) })
              }
            >
              {g}
            </Chip>
          ))}
        </div>
      </div>
      {withTopic ? (
        <div className="flex flex-col gap-2.5">
          <FieldLabel htmlFor={`${ids}-topic`}>Тема — необязательно</FieldLabel>
          <input
            id={`${ids}-topic`}
            className={cn(textInput, "h-12 text-[15.5px]")}
            value={value.topic}
            onChange={(e) => onChange({ topic: e.target.value })}
            placeholder="Например, «Функции»"
            maxLength={120}
          />
        </div>
      ) : null}
    </>
  );
}

function subjectOf(v: { choice: string; other: string }): string {
  return v.choice === SUBJECT_OTHER ? v.other.trim() : v.choice;
}

/** «Новый материал»: название, предмет, классы, формат — и сразу в лист. */
export function NewMaterialDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate();
  const [v, setV] = useState({ title: "", choice: "", other: "", grades: [] as number[], topic: "" });
  const [layout, setLayout] = useState<MaterialLayout>("slides");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setV({ title: "", choice: "", other: "", grades: [], topic: "" });
      setLayout("slides");
      setError(null);
    }
  }, [open]);

  const ready = v.title.trim().length > 0 && subjectOf(v).length > 0 && v.grades.length > 0;

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const material = buildBlankMaterial({ title: v.title.trim(), subject: subjectOf(v), grades: v.grades });
      material.settings.layout = layout;
      const { materialId } = await createMaterial(material);
      onOpenChange(false);
      navigate(`/materials/edit/${materialId}`);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Не удалось создать материал — попробуйте ещё раз");
    } finally {
      setBusy(false);
    }
  }

  const format = (key: MaterialLayout, title: string, note: string, Icon: typeof AlignLeft) => (
    <button
      type="button"
      aria-pressed={layout === key}
      onClick={() => setLayout(key)}
      className={cn(
        "flex items-center gap-3.5 rounded-[22px] p-3 pr-4 text-left transition-[background-color,box-shadow,transform] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]",
        layout === key ? "bg-accent shadow-[inset_0_0_0_2px_hsl(var(--primary))]" : "bg-secondary hover:bg-surface-3",
      )}
    >
      <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-full", layout === key ? "bg-primary text-white" : "bg-card text-foreground")}>
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-[16px] font-bold tracking-[-0.02em] text-foreground">{title}</span>
        <span className="text-[13.5px] text-muted-foreground">{note}</span>
      </span>
    </button>
  );

  return (
    <MDialog open={open} onOpenChange={onOpenChange} first="Новый материал" second="пара шагов — и в работу" dismissable={!busy}>
      <MetaFields value={v} onChange={(p) => setV((prev) => ({ ...prev, ...p }))} withTitle withTopic={false} />
      <div className="flex flex-col gap-2.5">
        <span className="text-sm font-semibold text-muted-foreground">Как ученик будет проходить</span>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {format("slides", "Слайдами", "листает по одному", GalleryHorizontalEnd)}
          {format("scroll", "Одной страницей", "прокручивает вниз", AlignLeft)}
        </div>
      </div>
      {error ? (
        <p role="alert" className="rounded-[18px] bg-destructive/10 px-4 py-3 text-[14.5px] font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Pill variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
          Отмена
        </Pill>
        <Pill onClick={() => void create()} disabled={!ready} busy={busy} busyLabel="Создаём…">
          Создать
          <ArrowUpRight className="size-[18px]" aria-hidden />
        </Pill>
      </div>
    </MDialog>
  );
}

/** Правка предмета, классов и темы уже созданного материала (чипы под названием в листе). */
export function EditMetaDialog({
  open,
  onOpenChange,
  meta,
  onSave,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  meta: MaterialMeta;
  onSave: (meta: Omit<MaterialMeta, "title">) => Promise<void>;
}) {
  const [v, setV] = useState({ title: "", choice: "", other: "", grades: [] as number[], topic: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setV({ title: meta.title, ...splitSubject(meta.subject), grades: meta.grades, topic: meta.topic ?? "" });
  }, [open, meta]);

  const ready = subjectOf(v).length > 0 && v.grades.length > 0;

  async function save() {
    setBusy(true);
    try {
      await onSave({ subject: subjectOf(v), grades: v.grades, topic: v.topic.trim() || undefined });
      onOpenChange(false);
    } catch {
      notify.error("Не удалось сохранить — проверьте интернет и попробуйте ещё раз");
    } finally {
      setBusy(false);
    }
  }

  return (
    <MDialog open={open} onOpenChange={onOpenChange} first="Предмет и класс" second="по ним материал найдут" dismissable={!busy}>
      <MetaFields value={v} onChange={(p) => setV((prev) => ({ ...prev, ...p }))} withTitle={false} withTopic />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Pill variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
          Отмена
        </Pill>
        <Pill onClick={() => void save()} disabled={!ready} busy={busy} busyLabel="Сохраняем…">
          Готово
          <Check className="size-[18px]" aria-hidden />
        </Pill>
      </div>
    </MDialog>
  );
}
