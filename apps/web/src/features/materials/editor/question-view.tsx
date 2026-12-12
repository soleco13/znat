import { useState } from "react";
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { Lightbulb, Minus, Plus, Trash2, X } from "lucide-react";
import type { QuestionInteraction } from "@school/shared";

import { notify } from "@/shared/ui/notify";
import { TASK_META, TaskEditor, plain, toHtml } from "./task-editors.js";

function pointsLabel(n: number): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return "балл";
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return "балла";
  return "баллов";
}

/**
 * Карточка вопроса в листе (2026-12-12): тип с иконкой и корзина сверху,
 * формулировка — обычный текст листа, ответ настраивается прямо на месте
 * (без окон «Настроить ответ»), снизу — баллы кнопками и подсказка.
 */
export function QuestionView({ node, updateAttributes, deleteNode, editor }: NodeViewProps) {
  const interaction = node.attrs.interaction as QuestionInteraction | null;
  const points = (node.attrs.points as number) ?? 1;
  const hint = (node.attrs.hint as string | null) ?? null;
  const [hintOpen, setHintOpen] = useState(Boolean(hint));
  if (!interaction) return null;
  const meta = TASK_META[interaction.type];

  function remove() {
    deleteNode();
    notify.success("Вопрос удалён", {
      actions: [{ label: "Вернуть", primary: true, onClick: () => editor.chain().focus().undo().run() }],
    });
  }

  return (
    <NodeViewWrapper className="group/q my-3">
      <div className="rounded-[22px] bg-secondary px-4 pb-3.5 pt-3 transition-shadow focus-within:shadow-[inset_0_0_0_2px_hsl(var(--primary))] sm:px-5 sm:pb-4 sm:pt-3.5">
        <div className="flex items-center gap-2" contentEditable={false}>
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-card pl-2 pr-3 text-[12.5px] font-bold text-muted-foreground">
            <meta.Icon className="size-3.5" aria-hidden />
            {meta.label}
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={remove}
            aria-label="Удалить вопрос"
            title="Удалить вопрос"
            className="flex size-9 items-center justify-center rounded-full text-text-3 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </div>

        <NodeViewContent className="prose-editor mb-3 mt-2 text-[17px] font-bold tracking-[-0.01em]" />

        <div contentEditable={false}>
          <TaskEditor interaction={interaction} onChange={(next) => updateAttributes({ interaction: next })} />

          {hintOpen ? (
            <div className="mt-3 flex items-start gap-2 rounded-[14px] bg-card px-3 py-2">
              <Lightbulb className="mt-2 size-4 shrink-0 text-warning" aria-hidden />
              <textarea
                autoFocus={!hint}
                value={plain(hint ?? "")}
                onChange={(e) => updateAttributes({ hint: e.target.value ? toHtml(e.target.value) : null })}
                rows={1}
                placeholder="Подсказка ученику — откроется по кнопке"
                aria-label="Подсказка ученику"
                className="min-h-8 flex-1 resize-y bg-transparent py-1.5 text-[15px] text-foreground outline-none placeholder:text-text-3"
              />
              <button
                type="button"
                aria-label="Убрать подсказку"
                onClick={() => {
                  updateAttributes({ hint: null });
                  setHintOpen(false);
                }}
                className="flex size-8 items-center justify-center rounded-full text-text-3 transition-colors hover:bg-secondary hover:text-foreground"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t-2 border-card pt-3">
            <span role="group" aria-label="Баллы за вопрос" className="inline-flex h-10 items-center gap-0.5 rounded-full bg-card px-1 text-[14px] font-bold tabular-nums text-foreground">
              <button
                type="button"
                aria-label="Меньше баллов"
                disabled={points <= 0}
                onClick={() => updateAttributes({ points: Math.max(0, points - 1) })}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-30"
              >
                <Minus className="size-3.5" aria-hidden />
              </button>
              <span className="min-w-[68px] text-center">
                {points} {pointsLabel(points)}
              </span>
              <button
                type="button"
                aria-label="Больше баллов"
                onClick={() => updateAttributes({ points: points + 1 })}
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <Plus className="size-3.5" aria-hidden />
              </button>
            </span>
            {hintOpen ? null : (
              <button
                type="button"
                onClick={() => setHintOpen(true)}
                className="inline-flex h-10 items-center gap-2 rounded-full px-3.5 text-[14px] font-semibold text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
              >
                <Lightbulb className="size-4" aria-hidden />
                Подсказка
              </button>
            )}
          </div>
        </div>
      </div>
    </NodeViewWrapper>
  );
}
