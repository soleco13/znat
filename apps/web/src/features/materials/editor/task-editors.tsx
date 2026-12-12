import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlignLeft,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Baseline,
  Check,
  CircleDot,
  Hash,
  Highlighter,
  ListChecks,
  Minus,
  Plus,
  Rows3,
  SquareChevronDown,
  Table as TableIcon,
  TextCursorInput,
  ToggleLeft,
  X,
  type LucideIcon,
} from "lucide-react";
import type { QuestionInteraction, TableFillCell, TextMatchRule } from "@school/shared";

import { cn } from "@/lib/utils";

/**
 * Настройка заданий прямо в карточке листа (2026-12-12, вместо окон
 * «Настроить ответ»): каждый тип выглядит почти так, как его увидит ученик,
 * сверху одна строка — что нажимать. Подписи вариантов — простой текст;
 * в схеме поле `html`, поэтому пишем его экранированным, а читаем без тегов
 * (в старых материалах встречались `<p>2</p>`).
 */

// ─── текст ⇄ html ───────────────────────────────────────────────────────

const ENT: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
export function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m] ?? m);
}
export function toHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const uid = () => crypto.randomUUID();

export const TASK_META: Record<QuestionInteraction["type"], { label: string; Icon: LucideIcon }> = {
  single_choice: { label: "Один ответ", Icon: CircleDot },
  multiple_choice: { label: "Несколько ответов", Icon: ListChecks },
  true_false: { label: "Верно или неверно", Icon: ToggleLeft },
  text_input: { label: "Короткий ответ", Icon: TextCursorInput },
  numeric_input: { label: "Число", Icon: Hash },
  open_answer: { label: "Развёрнутый ответ", Icon: AlignLeft },
  cloze_dropdown: { label: "Пропуски — выбор", Icon: SquareChevronDown },
  cloze_text: { label: "Пропуски — ввод", Icon: Baseline },
  matching: { label: "Соединить пары", Icon: ArrowLeftRight },
  ordering: { label: "Расставить по порядку", Icon: ArrowUpDown },
  categorize: { label: "Разложить по группам", Icon: Rows3 },
  highlight_text: { label: "Выделить в тексте", Icon: Highlighter },
  table_fill: { label: "Заполнить таблицу", Icon: TableIcon },
};

// ─── общие детали ───────────────────────────────────────────────────────

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-[13.5px] font-medium text-muted-foreground">{children}</p>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[13px] font-semibold text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

const field =
  "h-11 w-full min-w-0 rounded-[14px] bg-card px-4 text-[15.5px] text-foreground outline-none transition-shadow placeholder:text-text-3 focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--primary))]";

function TextField({ value, onChange, placeholder, className, ariaLabel }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; ariaLabel?: string }) {
  return <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={ariaLabel ?? placeholder} className={cn(field, className)} />;
}

function AddButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-10 items-center gap-2 self-start rounded-full px-3.5 text-[14px] font-semibold text-muted-foreground transition-[background-color,color,transform] hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
    >
      <Plus className="size-4" aria-hidden />
      {children}
    </button>
  );
}

function RemoveButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex size-9 shrink-0 items-center justify-center rounded-full text-text-3 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-0"
    >
      <X className="size-4" aria-hidden />
    </button>
  );
}

/** Переключатель-строка: «Перемешать варианты», «Прощать одну опечатку». */
function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="inline-flex h-9 items-center gap-2.5 self-start rounded-full pl-1 pr-3 text-[13.5px] font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className={cn("relative h-6 w-10 rounded-full transition-colors duration-200", on ? "bg-primary" : "bg-[#d0d5dd]")}>
        <span className={cn("absolute top-1 size-4 rounded-full bg-white shadow-sm transition-[left] duration-200", on ? "left-5" : "left-1")} />
      </span>
      {children}
    </button>
  );
}

function Mark({ on, square, onClick, label }: { on: boolean; square?: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={label}
      title={label}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center transition-[background-color,box-shadow,transform] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-90",
        square ? "rounded-[8px]" : "rounded-full",
        on ? "bg-success text-white" : "bg-card shadow-[inset_0_0_0_2px_hsl(var(--border))] hover:shadow-[inset_0_0_0_2px_hsl(var(--success))]",
      )}
    >
      {on ? <Check className="size-4" strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

/** Список верных написаний (короткий ответ, пропуск-ввод, ячейка таблицы). */
function Accepted({ answers, onChange }: { answers: TextMatchRule[]; onChange: (a: TextMatchRule[]) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      {answers.map((a, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-success text-white" aria-hidden>
            <Check className="size-4" strokeWidth={3} />
          </span>
          <TextField value={a.value} onChange={(v) => onChange(answers.map((x, j) => (j === i ? { ...x, value: v } : x)))} placeholder={i === 0 ? "Верный ответ" : "Ещё вариант написания"} />
          <RemoveButton label="Убрать вариант" disabled={answers.length <= 1} onClick={() => onChange(answers.filter((_, j) => j !== i))} />
        </div>
      ))}
      <AddButton onClick={() => onChange([...answers, { value: "", match: "normalized" }])}>Ещё вариант написания</AddButton>
    </div>
  );
}

function StudentField({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-11 items-center rounded-[14px] border-2 border-dashed border-surface-3 px-4 text-[14.5px] text-text-3" aria-hidden>
      {children}
    </div>
  );
}

// ─── типы ───────────────────────────────────────────────────────────────

type Of<T extends QuestionInteraction["type"]> = Extract<QuestionInteraction, { type: T }>;
type Props<T extends QuestionInteraction["type"]> = { interaction: Of<T>; onChange: (i: QuestionInteraction) => void };

export function TaskEditor({ interaction, onChange }: { interaction: QuestionInteraction; onChange: (i: QuestionInteraction) => void }) {
  switch (interaction.type) {
    case "single_choice":
    case "multiple_choice":
      return <ChoiceTask interaction={interaction} onChange={onChange} />;
    case "true_false":
      return <TrueFalseTask interaction={interaction} onChange={onChange} />;
    case "text_input":
      return <ShortTask interaction={interaction} onChange={onChange} />;
    case "numeric_input":
      return <NumberTask interaction={interaction} onChange={onChange} />;
    case "open_answer":
      return <OpenTask interaction={interaction} onChange={onChange} />;
    case "cloze_dropdown":
    case "cloze_text":
      return <ClozeTask interaction={interaction} onChange={onChange} />;
    case "matching":
      return <PairsTask interaction={interaction} onChange={onChange} />;
    case "ordering":
      return <OrderTask interaction={interaction} onChange={onChange} />;
    case "categorize":
      return <GroupsTask interaction={interaction} onChange={onChange} />;
    case "highlight_text":
      return <HighlightTask interaction={interaction} onChange={onChange} />;
    case "table_fill":
      return <TableTask interaction={interaction} onChange={onChange} />;
  }
}

function ChoiceTask({ interaction, onChange }: Props<"single_choice" | "multiple_choice">) {
  const multiple = interaction.type === "multiple_choice";
  const opts = interaction.options;
  const set = (options: typeof opts) => onChange({ ...interaction, options });
  return (
    <div className="flex flex-col gap-2.5">
      <Hint>{multiple ? "Отметьте галочкой все верные ответы" : "Нажмите на кружок у верного ответа"}</Hint>
      <div className="flex flex-col gap-1.5">
        {opts.map((o, i) => (
          <div key={o.id} className="flex items-center gap-2.5">
            <Mark
              on={o.correct}
              square={multiple}
              label={o.correct ? "Верный ответ" : "Отметить верным"}
              onClick={() => set(opts.map((x) => (multiple ? (x.id === o.id ? { ...x, correct: !x.correct } : x) : { ...x, correct: x.id === o.id })))}
            />
            <TextField value={plain(o.html)} onChange={(v) => set(opts.map((x) => (x.id === o.id ? { ...x, html: toHtml(v) } : x)))} placeholder={`Вариант ${i + 1}`} />
            <RemoveButton label="Убрать вариант" disabled={opts.length <= 2} onClick={() => set(opts.filter((x) => x.id !== o.id))} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AddButton onClick={() => set([...opts, { id: uid(), html: "", correct: false }])}>Вариант</AddButton>
        <Toggle on={interaction.shuffle} onChange={(shuffle) => onChange({ ...interaction, shuffle })}>
          Перемешать для ученика
        </Toggle>
      </div>
    </div>
  );
}

function TrueFalseTask({ interaction, onChange }: Props<"true_false">) {
  return (
    <div className="flex flex-col gap-2.5">
      <Hint>Выберите верный ответ</Hint>
      <div className="grid grid-cols-2 gap-2 sm:max-w-[360px]">
        {[true, false].map((v) => {
          const on = interaction.correct === v;
          return (
            <button
              key={String(v)}
              type="button"
              aria-pressed={on}
              onClick={() => onChange({ ...interaction, correct: v })}
              className={cn(
                "flex h-12 items-center justify-center gap-2 rounded-[14px] text-[15.5px] font-bold transition-[background-color,color,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]",
                on ? "bg-success text-white" : "bg-card text-foreground hover:bg-surface-3",
              )}
            >
              {on ? <Check className="size-4" strokeWidth={3} aria-hidden /> : null}
              {v ? "Верно" : "Неверно"}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ShortTask({ interaction, onChange }: Props<"text_input">) {
  return (
    <div className="flex flex-col gap-3">
      <StudentField>Здесь ученик впишет ответ</StudentField>
      <Section title="Засчитываем ответ">
        <Accepted answers={interaction.answers} onChange={(answers) => onChange({ ...interaction, answers })} />
      </Section>
      <div className="flex flex-wrap gap-x-4">
        <Toggle on={interaction.typoTolerance > 0} onChange={(v) => onChange({ ...interaction, typoTolerance: v ? 1 : 0 })}>
          Прощать одну опечатку
        </Toggle>
        <Toggle on={interaction.caseSensitive} onChange={(caseSensitive) => onChange({ ...interaction, caseSensitive })}>
          Важны заглавные буквы
        </Toggle>
      </div>
    </div>
  );
}

function NumberTask({ interaction, onChange }: Props<"numeric_input">) {
  const t = interaction.tolerance;
  // «Относительный» (доля) показываем процентами — так понятнее.
  const mode: "exact" | "abs" | "pct" = t.value === 0 ? "exact" : t.kind === "absolute" ? "abs" : "pct";
  const pctValue = t.kind === "relative" ? Math.round(t.value * 10000) / 100 : t.value;
  const num = (s: string) => {
    const n = Number(s.replace(",", "."));
    return Number.isFinite(n) ? n : 0;
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        <Section title="Верный ответ">
          <input inputMode="decimal" className={field} value={String(interaction.value)} onChange={(e) => onChange({ ...interaction, value: num(e.target.value) })} aria-label="Верный ответ" />
        </Section>
        <Section title="Единица — необязательно">
          <TextField value={interaction.unit ?? ""} onChange={(v) => onChange({ ...interaction, unit: v || undefined, unitRequired: v ? interaction.unitRequired : false })} placeholder="например, км/ч" />
        </Section>
      </div>
      <Section title="Насколько точно">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["exact", "Точно"],
              ["abs", "± число"],
              ["pct", "± процент"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={mode === k}
              onClick={() =>
                onChange({
                  ...interaction,
                  tolerance: k === "exact" ? { kind: "absolute", value: 0 } : k === "abs" ? { kind: "absolute", value: mode === "abs" ? t.value : 1 } : { kind: "percent", value: mode === "pct" ? pctValue : 5 },
                })
              }
              className={cn(
                "h-10 rounded-full px-4 text-[14px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mode === k ? "bg-primary text-white" : "bg-card text-foreground hover:bg-surface-3",
              )}
            >
              {label}
            </button>
          ))}
          {mode !== "exact" ? (
            <span className="flex items-center gap-2">
              <span className="text-[15px] font-semibold text-muted-foreground">±</span>
              <input
                inputMode="decimal"
                className={cn(field, "w-24")}
                value={String(mode === "pct" ? pctValue : t.value)}
                onChange={(e) => onChange({ ...interaction, tolerance: { kind: mode === "pct" ? "percent" : "absolute", value: Math.max(0, num(e.target.value)) } })}
                aria-label="Допуск"
              />
              {mode === "pct" ? <span className="text-[15px] font-semibold text-muted-foreground">%</span> : null}
            </span>
          ) : null}
        </div>
      </Section>
      {interaction.unit ? (
        <Toggle on={interaction.unitRequired} onChange={(unitRequired) => onChange({ ...interaction, unitRequired })}>
          Ученик обязательно пишет единицу
        </Toggle>
      ) : null}
    </div>
  );
}

function Stepper({ value, onChange, min = 0, label }: { value: number; onChange: (n: number) => void; min?: number; label: string }) {
  return (
    <span role="group" aria-label={label} className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-full bg-card px-1 text-[14px] font-bold tabular-nums">
      <button type="button" aria-label="Меньше" disabled={value <= min} onClick={() => onChange(value - 1)} className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-30">
        <Minus className="size-3.5" aria-hidden />
      </button>
      <span className="min-w-6 text-center">{value}</span>
      <button type="button" aria-label="Больше" onClick={() => onChange(value + 1)} className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
        <Plus className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}

function OpenTask({ interaction, onChange }: Props<"open_answer">) {
  const rubric = interaction.rubric;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-20 items-start rounded-[14px] border-2 border-dashed border-surface-3 px-4 py-3 text-[14.5px] text-text-3" aria-hidden>
        Ученик пишет ответ своими словами — проверяет учитель
      </div>
      <Section title="Как оценивать">
        <div className="flex flex-col gap-1.5">
          {rubric.map((c, i) => (
            <div key={c.id} className="flex items-center gap-2">
              <TextField value={c.label} onChange={(v) => onChange({ ...interaction, rubric: rubric.map((x) => (x.id === c.id ? { ...x, label: v } : x)) })} placeholder={`Критерий ${i + 1}, например «Есть пример»`} />
              <Stepper label="Баллы за критерий" value={c.points} onChange={(points) => onChange({ ...interaction, rubric: rubric.map((x) => (x.id === c.id ? { ...x, points } : x)) })} />
              <RemoveButton label="Убрать критерий" disabled={rubric.length <= 1} onClick={() => onChange({ ...interaction, rubric: rubric.filter((x) => x.id !== c.id) })} />
            </div>
          ))}
          <AddButton onClick={() => onChange({ ...interaction, rubric: [...rubric, { id: uid(), label: "", points: 1 }] })}>Критерий</AddButton>
        </div>
      </Section>
      <Toggle on={interaction.allowAttachments} onChange={(allowAttachments) => onChange({ ...interaction, allowAttachments })}>
        Можно прикрепить файл или фото
      </Toggle>
    </div>
  );
}

// ─── пропуски ───────────────────────────────────────────────────────────

const GAP = /\{\{(\w+)\}\}/g;
const MARK = /⟦(\d+)⟧/g;

/** Шаблон `{{id}}` → текст с метками ⟦1⟧, ⟦2⟧ по порядку. */
function toDisplay(template: string, order: string[]): string {
  return template.replace(GAP, (_, id: string) => `⟦${order.indexOf(id) + 1}⟧`);
}

function gapOrder(template: string): string[] {
  const out: string[] = [];
  for (const m of template.matchAll(GAP)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

function ClozeTask({ interaction, onChange }: Props<"cloze_dropdown" | "cloze_text">) {
  const dropdown = interaction.type === "cloze_dropdown";
  const order = gapOrder(interaction.template);
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => toDisplay(interaction.template, order));
  const last = useRef(interaction.template);

  // Внешняя замена (отмена, загрузка) — пересобираем текст.
  useEffect(() => {
    if (interaction.template !== last.current) {
      last.current = interaction.template;
      setText(toDisplay(interaction.template, gapOrder(interaction.template)));
    }
  }, [interaction.template]);

  function commit(display: string, gaps: Record<string, unknown>) {
    const used = new Set<string>();
    const template = display.replace(MARK, (m, n: string) => {
      const id = order[Number(n) - 1];
      if (!id || used.has(id) || !(id in gaps)) return m.includes("⟦") ? "" : m;
      used.add(id);
      return `{{${id}}}`;
    });
    const kept = Object.fromEntries(Object.entries(gaps).filter(([id]) => used.has(id)));
    last.current = template || " ";
    onChange({ ...interaction, template: template || " ", gaps: kept } as QuestionInteraction);
  }

  function makeGap() {
    const el = area.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const word = text.slice(start, end).trim();
    let n = 1;
    const ids = new Set([...Object.keys(interaction.gaps), ...order]);
    while (ids.has(`gap${n}`)) n++;
    const id = `gap${n}`;
    // новая метка встаёт на своё место по порядку — пересчитаем номера после вставки
    const before = text.slice(0, start);
    const after = text.slice(end);
    const pos = (before.match(MARK) ?? []).length; // сколько пропусков до неё
    const nextOrder = [...order.slice(0, pos), id, ...order.slice(pos)];
    const display = `${before.replace(MARK, (_, k: string) => `⟦${nextOrder.indexOf(order[Number(k) - 1]!) + 1}⟧`)}⟦${pos + 1}⟧${after.replace(MARK, (_, k: string) => `⟦${nextOrder.indexOf(order[Number(k) - 1]!) + 1}⟧`)}`;
    const gap = dropdown
      ? { options: [word || "", ""], correct: word || "" }
      : { answers: [{ value: word, match: "normalized" as const }], caseSensitive: false, trimWhitespace: true, typoTolerance: 0 };
    const template = display.replace(MARK, (_, k: string) => `{{${nextOrder[Number(k) - 1]}}}`);
    last.current = template;
    setText(display);
    onChange({ ...interaction, template, gaps: { ...interaction.gaps, [id]: gap } } as QuestionInteraction);
    requestAnimationFrame(() => area.current?.focus());
  }

  function setGap(id: string, gap: unknown) {
    onChange({ ...interaction, gaps: { ...interaction.gaps, [id]: gap } } as QuestionInteraction);
  }

  // Предпросмотр: текст с пропусками-плашками.
  const parts = text.split(/(⟦\d+⟧)/);

  return (
    <div className="flex flex-col gap-3">
      <Hint>Напишите текст, выделите слово мышкой и нажмите «Сделать пропуском»</Hint>
      <div className="flex flex-col gap-2">
        <textarea
          ref={area}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            commit(e.target.value, interaction.gaps);
          }}
          rows={3}
          aria-label="Текст задания"
          placeholder="Например: Вода кипит при 100 °C."
          className="w-full resize-y rounded-[14px] bg-card px-4 py-3 text-[15.5px] leading-relaxed text-foreground outline-none transition-shadow placeholder:text-text-3 focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--primary))]"
        />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={makeGap}
          className="inline-flex h-10 items-center gap-2 self-start rounded-full bg-primary px-4 text-[14px] font-semibold text-white transition-[background-color,transform] hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.97]"
        >
          <Plus className="size-4" aria-hidden />
          Сделать пропуском
        </button>
      </div>
      {order.length > 0 ? (
        <>
          <Section title="Так увидит ученик">
            <p className="rounded-[14px] bg-card px-4 py-3 text-[15.5px] leading-[2.1] text-foreground">
              {parts.map((p, i) => {
                const m = /^⟦(\d+)⟧$/.exec(p);
                return m ? (
                  <span key={i} className="mx-0.5 inline-flex h-7 min-w-14 items-center justify-center rounded-[8px] bg-accent px-2 align-middle text-[13px] font-bold text-primary">
                    {m[1]}
                  </span>
                ) : (
                  <span key={i}>{p.replace(/\n/g, " ")}</span>
                );
              })}
            </p>
          </Section>
          {order.map((id, i) => {
            const gap = interaction.gaps[id];
            if (!gap) return null;
            return (
              <Section key={id} title={dropdown ? `Пропуск ${i + 1} — варианты в списке` : `Пропуск ${i + 1} — засчитываем`}>
                {"options" in gap ? (
                  <DropdownGap gap={gap} onChange={(g) => setGap(id, g)} />
                ) : (
                  <Accepted answers={gap.answers} onChange={(answers) => setGap(id, { ...gap, answers })} />
                )}
              </Section>
            );
          })}
        </>
      ) : null}
    </div>
  );
}

function DropdownGap({ gap, onChange }: { gap: { options: string[]; correct: string }; onChange: (g: { options: string[]; correct: string }) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      {gap.options.map((o, i) => {
        const on = o === gap.correct && o !== "";
        return (
          <div key={i} className="flex items-center gap-2.5">
            <Mark on={on} label={on ? "Верный вариант" : "Отметить верным"} onClick={() => onChange({ ...gap, correct: o })} />
            <TextField
              value={o}
              onChange={(v) => onChange({ options: gap.options.map((x, j) => (j === i ? v : x)), correct: gap.correct === o ? v : gap.correct })}
              placeholder={`Вариант ${i + 1}`}
            />
            <RemoveButton
              label="Убрать вариант"
              disabled={gap.options.length <= 2}
              onClick={() => onChange({ options: gap.options.filter((_, j) => j !== i), correct: gap.correct === o ? "" : gap.correct })}
            />
          </div>
        );
      })}
      <AddButton onClick={() => onChange({ ...gap, options: [...gap.options, ""] })}>Вариант</AddButton>
    </div>
  );
}

// ─── пары ───────────────────────────────────────────────────────────────

function PairsTask({ interaction, onChange }: Props<"matching">) {
  const rightById = new Map(interaction.right.map((r) => [r.id, r]));
  const rows = interaction.left.map((l) => {
    const pair = interaction.pairs.find(([lid]) => lid === l.id);
    return { left: l, right: pair ? rightById.get(pair[1]) ?? null : null };
  });
  const paired = new Set(interaction.pairs.map(([, r]) => r));
  const extras = interaction.right.filter((r) => !paired.has(r.id));

  function save(next: { rows: { left: { id: string; html: string }; right: { id: string; html: string } }[]; extras: { id: string; html: string }[] }) {
    const left = next.rows.map((r) => r.left);
    const right = [...next.rows.map((r) => r.right), ...next.extras];
    onChange({ ...interaction, left, right, pairs: next.rows.map((r) => [r.left.id, r.right.id] as [string, string]), distractors: next.extras.map((e) => e.id) });
  }
  const full = rows.map((r) => ({ left: r.left, right: r.right ?? { id: uid(), html: "" } }));

  return (
    <div className="flex flex-col gap-3">
      <Hint>Каждая строка — верная пара. Ученику правый столбик перемешаем</Hint>
      <div className="flex flex-col gap-1.5">
        {full.map((r, i) => (
          <div key={r.left.id} className="flex items-center gap-2">
            <TextField value={plain(r.left.html)} placeholder={i === 0 ? "Например, Италия" : "Слева"} onChange={(v) => save({ rows: full.map((x) => (x === r ? { ...x, left: { ...x.left, html: toHtml(v) } } : x)), extras })} />
            <ArrowLeftRight className="size-4 shrink-0 text-text-3" aria-hidden />
            <TextField value={plain(r.right.html)} placeholder={i === 0 ? "Рим" : "Справа"} onChange={(v) => save({ rows: full.map((x) => (x === r ? { ...x, right: { ...x.right, html: toHtml(v) } } : x)), extras })} />
            <RemoveButton label="Убрать пару" disabled={full.length <= 1} onClick={() => save({ rows: full.filter((x) => x !== r), extras })} />
          </div>
        ))}
        <AddButton onClick={() => save({ rows: [...full, { left: { id: uid(), html: "" }, right: { id: uid(), html: "" } }], extras })}>Пара</AddButton>
      </div>
      <Section title="Лишние варианты справа — необязательно">
        <div className="flex flex-col gap-1.5">
          {extras.map((e) => (
            <div key={e.id} className="flex items-center gap-2">
              <TextField value={plain(e.html)} placeholder="Лишний вариант" onChange={(v) => save({ rows: full, extras: extras.map((x) => (x.id === e.id ? { ...x, html: toHtml(v) } : x)) })} />
              <RemoveButton label="Убрать" onClick={() => save({ rows: full, extras: extras.filter((x) => x.id !== e.id) })} />
            </div>
          ))}
          <AddButton onClick={() => save({ rows: full, extras: [...extras, { id: uid(), html: "" }] })}>Лишний вариант</AddButton>
        </div>
      </Section>
      <Toggle on={interaction.scoring === "partial"} onChange={(v) => onChange({ ...interaction, scoring: v ? "partial" : "all_or_nothing" })}>
        Баллы за каждую верную пару
      </Toggle>
    </div>
  );
}

// ─── порядок ────────────────────────────────────────────────────────────

function OrderTask({ interaction, onChange }: Props<"ordering">) {
  const items = interaction.items;
  const set = (next: typeof items) => onChange({ ...interaction, items: next });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j]!, next[i]!];
    set(next);
  };
  return (
    <div className="flex flex-col gap-2.5">
      <Hint>Запишите шаги в правильном порядке — ученику их перемешаем</Hint>
      <div className="flex flex-col gap-1.5">
        {items.map((it, i) => (
          <div key={it.id} className="flex items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[13px] font-bold text-white">{i + 1}</span>
            <TextField value={plain(it.html)} placeholder={`Шаг ${i + 1}`} onChange={(v) => set(items.map((x) => (x.id === it.id ? { ...x, html: toHtml(v) } : x)))} />
            <span className="flex shrink-0">
              <button type="button" aria-label="Выше" disabled={i === 0} onClick={() => move(i, -1)} className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground disabled:opacity-25">
                <ArrowUp className="size-4" aria-hidden />
              </button>
              <button type="button" aria-label="Ниже" disabled={i === items.length - 1} onClick={() => move(i, 1)} className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card hover:text-foreground disabled:opacity-25">
                <ArrowDown className="size-4" aria-hidden />
              </button>
            </span>
            <RemoveButton label="Убрать шаг" disabled={items.length <= 2} onClick={() => set(items.filter((x) => x.id !== it.id))} />
          </div>
        ))}
      </div>
      <AddButton onClick={() => set([...items, { id: uid(), html: "" }])}>Шаг</AddButton>
    </div>
  );
}

// ─── группы ─────────────────────────────────────────────────────────────

function GroupsTask({ interaction, onChange }: Props<"categorize">) {
  const { categories, items } = interaction;
  const setItems = (next: typeof items) => onChange({ ...interaction, items: next });
  return (
    <div className="flex flex-col gap-3">
      <Hint>Назовите группы и впишите в каждую, что к ней относится</Hint>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {categories.map((c, ci) => (
          <div key={c.id} className="flex flex-col gap-2 rounded-[18px] bg-card p-3">
            <div className="flex items-center gap-1">
              <input
                value={c.label}
                onChange={(e) => onChange({ ...interaction, categories: categories.map((x) => (x.id === c.id ? { ...x, label: e.target.value || " " } : x)) })}
                aria-label="Название группы"
                placeholder={`Группа ${ci + 1}`}
                className="h-10 min-w-0 flex-1 rounded-[12px] bg-transparent px-2 font-display text-[16px] font-extrabold tracking-[-0.02em] text-foreground outline-none focus-visible:bg-secondary"
              />
              <RemoveButton
                label="Убрать группу"
                disabled={categories.length <= 2}
                onClick={() => {
                  const rest = categories.filter((x) => x.id !== c.id);
                  onChange({ ...interaction, categories: rest, items: items.filter((i) => i.categoryId !== c.id) });
                }}
              />
            </div>
            {items
              .filter((i) => i.categoryId === c.id)
              .map((it) => (
                <div key={it.id} className="flex items-center gap-1">
                  <input
                    value={plain(it.html)}
                    onChange={(e) => setItems(items.map((x) => (x.id === it.id ? { ...x, html: toHtml(e.target.value) } : x)))}
                    placeholder="Слово или фраза"
                    aria-label="Элемент группы"
                    className="h-10 min-w-0 flex-1 rounded-[12px] bg-secondary px-3 text-[15px] text-foreground outline-none transition-shadow placeholder:text-text-3 focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--primary))]"
                  />
                  <RemoveButton label="Убрать" disabled={items.length <= 2} onClick={() => setItems(items.filter((x) => x.id !== it.id))} />
                </div>
              ))}
            <AddButton onClick={() => setItems([...items, { id: uid(), html: "", categoryId: c.id }])}>Добавить</AddButton>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AddButton onClick={() => onChange({ ...interaction, categories: [...categories, { id: uid(), label: `Группа ${categories.length + 1}` }] })}>Группа</AddButton>
        <Toggle on={interaction.shuffle} onChange={(shuffle) => onChange({ ...interaction, shuffle })}>
          Перемешать для ученика
        </Toggle>
      </div>
    </div>
  );
}

// ─── выделить в тексте ──────────────────────────────────────────────────

function HighlightTask({ interaction, onChange }: Props<"highlight_text">) {
  const [draft, setDraft] = useState(() => interaction.tokens.map((t) => t.text).join(" "));
  function retokenize(text: string) {
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length < 2) return;
    const prev = interaction.tokens;
    const tokens = words.map((w, i) => {
      const same = prev[i]?.text === w ? prev[i] : prev.find((p) => p.text === w);
      return { id: same?.id && !words.slice(0, i).includes(w) ? same.id : uid(), text: w, correct: same?.correct ?? false };
    });
    onChange({ ...interaction, tokens });
  }
  return (
    <div className="flex flex-col gap-3">
      <Section title="1. Текст">
        <textarea
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            retokenize(e.target.value);
          }}
          rows={2}
          aria-label="Текст задания"
          className="w-full resize-y rounded-[14px] bg-card px-4 py-3 text-[15.5px] leading-relaxed text-foreground outline-none transition-shadow focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--primary))]"
        />
      </Section>
      <Section title="2. Нажмите на слова, которые ученик должен найти">
        <div className="flex flex-wrap gap-1.5 rounded-[14px] bg-card p-3">
          {interaction.tokens.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.correct}
              onClick={() => onChange({ ...interaction, tokens: interaction.tokens.map((x) => (x.id === t.id ? { ...x, correct: !x.correct } : x)) })}
              className={cn(
                "h-9 rounded-[10px] px-2.5 text-[15.5px] transition-[background-color,color,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95",
                t.correct ? "bg-success font-semibold text-white" : "text-foreground hover:bg-secondary",
              )}
            >
              {t.text}
            </button>
          ))}
        </div>
      </Section>
    </div>
  );
}

// ─── таблица ────────────────────────────────────────────────────────────

function TableTask({ interaction, onChange }: Props<"table_fill">) {
  const rows = interaction.rows;
  const cols = rows[0]?.length ?? 1;
  const setRows = (next: TableFillCell[][]) => onChange({ ...interaction, rows: next });
  const setCell = (r: number, c: number, cell: TableFillCell) => setRows(rows.map((row, ri) => (ri === r ? row.map((x, ci) => (ci === c ? cell : x)) : row)));
  const toggle = (r: number, c: number) => {
    const cell = rows[r]![c]!;
    setCell(
      r,
      c,
      cell.kind === "static"
        ? { kind: "input", id: uid(), answers: [{ value: cell.text, match: "normalized" }], caseSensitive: false, trimWhitespace: true, typoTolerance: 0 }
        : { kind: "static", text: cell.answers[0]?.value ?? "" },
    );
  };
  return (
    <div className="flex flex-col gap-3">
      <Hint>Голубые ячейки ученик заполнит сам. Впишите в них верный ответ; кнопка в углу ячейки переключает её</Hint>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-1.5">
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="p-0 align-top">
                    <div className={cn("group/cell relative w-36 rounded-[12px] transition-colors", cell.kind === "input" ? "bg-accent" : "bg-card")}>
                      <input
                        value={cell.kind === "static" ? cell.text : cell.answers[0]?.value ?? ""}
                        onChange={(e) =>
                          setCell(r, c, cell.kind === "static" ? { kind: "static", text: e.target.value } : { ...cell, answers: [{ value: e.target.value, match: cell.answers[0]?.match ?? "normalized" }, ...cell.answers.slice(1)] })
                        }
                        placeholder={cell.kind === "input" ? "верный ответ" : "текст"}
                        aria-label={cell.kind === "input" ? "Верный ответ ячейки" : "Текст ячейки"}
                        className={cn("h-11 w-full rounded-[12px] bg-transparent pl-3 pr-9 text-[15px] outline-none focus-visible:shadow-[inset_0_0_0_2px_hsl(var(--primary))]", cell.kind === "input" ? "font-semibold text-primary placeholder:text-primary/50" : "text-foreground placeholder:text-text-3")}
                      />
                      <button
                        type="button"
                        onClick={() => toggle(r, c)}
                        title={cell.kind === "input" ? "Сделать обычным текстом" : "Сделать полем для ученика"}
                        aria-label={cell.kind === "input" ? "Сделать обычным текстом" : "Сделать полем для ученика"}
                        className={cn(
                          "absolute right-1.5 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full transition-[background-color,opacity]",
                          cell.kind === "input" ? "bg-primary text-white" : "text-text-3 opacity-60 hover:bg-secondary hover:opacity-100 group-hover/cell:opacity-100",
                        )}
                      >
                        <TextCursorInput className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  </td>
                ))}
                <td className="p-0 align-middle">
                  <RemoveButton label="Убрать строку" disabled={rows.length <= 1} onClick={() => setRows(rows.filter((_, ri) => ri !== r))} />
                </td>
              </tr>
            ))}
            <tr>
              {Array.from({ length: cols }, (_, c) => (
                <td key={c} className="p-0 text-center">
                  <RemoveButton label="Убрать столбец" disabled={cols <= 1} onClick={() => setRows(rows.map((row) => row.filter((_, ci) => ci !== c)))} />
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-1">
        <AddButton onClick={() => setRows([...rows, Array.from({ length: cols }, () => ({ kind: "static" as const, text: "" }))])}>Строка</AddButton>
        <AddButton onClick={() => setRows(rows.map((row) => [...row, { kind: "static" as const, text: "" }]))}>Столбец</AddButton>
      </div>
    </div>
  );
}
