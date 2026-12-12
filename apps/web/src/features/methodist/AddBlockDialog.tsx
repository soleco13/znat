import { useEffect, useState } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import {
  ChevronDownSquare,
  GalleryHorizontalEnd,
  Heading2,
  Image as ImageIcon,
  Layers,
  List,
  MessageSquareText,
  AudioLines,
  Sigma,
  Table as TableIcon,
  Type,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { ContentBlock, MaterialLayout, MediaAsset, MediaAssetKind } from "@school/shared";

import { createBlock } from "../materials/block-factories.js";
import { MATERIAL_CONSTRUCTS, type MaterialConstruct } from "../materials/material-templates.js";
import { blockToNodes } from "../materials/editor/serialize.js";
import { QUESTION_KINDS, constructContent } from "../materials/editor/slash-menu.js";
import { Chip, MDialog, Pill } from "./kit.js";
import { UploadDialog } from "./UploadDialog.js";

type Tab = "content" | "questions" | "constructs";

/** Предмет материала → раздел каталога готовых блоков. */
function constructSubject(subject: string): string | null {
  const s = subject.trim();
  if (s === "Алгебра" || s === "Геометрия" || s === "Математика") return "Математика";
  if (s === "История" || s === "Обществознание") return "История и обществознание";
  if (s === "Окружающий мир") return "Биология";
  return MATERIAL_CONSTRUCTS.some((c) => c.subject === s) ? s : null;
}

/**
 * Вставить узлы в конец листа. Пустой абзац в конце (он там почти всегда)
 * заменяем, чтобы над новым блоком не оставалась пустая строка.
 */
/**
 * Вставить узлы туда, где стоит курсор: пустую строку под курсором заменяем,
 * иначе — сразу после блока с курсором. Курсора в листе нет — в конец.
 */
export function insertAtCursor(editor: Editor, nodes: JSONContent[]) {
  const { $from } = editor.state.selection;
  if ($from.depth < 1) return insertAtEnd(editor, nodes);
  const d = $from.depth;
  const parent = $from.parent;
  // Пустая строка под курсором (в том числе внутри готового блока) — заменяем её.
  if (parent.type.name === "paragraph" && parent.content.size === 0) {
    const from = $from.before(d);
    editor.chain().insertContentAt({ from, to: $from.after(d) }, nodes).focus().scrollIntoView().run();
    return;
  }
  // Иначе — сразу после блока верхнего уровня, где курсор.
  editor.chain().insertContentAt($from.after(1), nodes).focus().scrollIntoView().run();
}

export function insertAtEnd(editor: Editor, nodes: JSONContent[]) {
  const { doc } = editor.state;
  const last = doc.lastChild;
  const end = doc.content.size;
  const from = last && last.type.name === "paragraph" && last.content.size === 0 ? end - last.nodeSize : end;
  editor.chain().insertContentAt({ from, to: end }, nodes).focus("end").scrollIntoView().run();
}

const CONTENT: { key: string; title: string; note: string; Icon: LucideIcon }[] = [
  { key: "text", title: "Текст", note: "абзац", Icon: Type },
  { key: "heading", title: "Заголовок", note: "раздел урока", Icon: Heading2 },
  { key: "list", title: "Список", note: "пункты", Icon: List },
  { key: "callout", title: "Врезка", note: "определение, правило", Icon: MessageSquareText },
  { key: "formula", title: "Формула", note: "как в учебнике", Icon: Sigma },
  { key: "table", title: "Таблица", note: "строки и столбцы", Icon: TableIcon },
  { key: "image", title: "Картинка", note: "файл с компьютера", Icon: ImageIcon },
  { key: "video", title: "Видео", note: "файл с компьютера", Icon: Video },
  { key: "audio", title: "Аудио", note: "файл с компьютера", Icon: AudioLines },
  { key: "spoiler", title: "Скрытый ответ", note: "откроется по нажатию", Icon: ChevronDownSquare },
  { key: "page_break", title: "Новый слайд", note: "разделить материал", Icon: GalleryHorizontalEnd },
];

function Tile({ title, note, Icon, onClick, disabled }: { title: string; note: string; Icon: LucideIcon; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-3.5 rounded-[22px] bg-secondary p-2.5 pr-4 text-left transition-[background-color,transform] duration-200 enabled:hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55"
    >
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-card text-foreground">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-[15px] font-bold leading-tight tracking-[-0.015em] text-foreground">{title}</span>
        <span className="text-[13px] leading-snug text-muted-foreground">{note}</span>
      </span>
    </button>
  );
}

/**
 * «Добавить блок» (макет 2026-12-12): вместо поиска по «/» — окно с тремя
 * вкладками и крупными плитками. Готовые блоки сразу подобраны под предмет
 * материала; остальные — по кнопке. Картинка, видео и аудио — только файлом.
 */
export function AddBlockDialog({
  editor,
  open,
  onOpenChange,
  subject,
  layout,
  initialTab = "content",
  where = "end",
}: {
  editor: Editor;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  subject: string;
  layout: MaterialLayout;
  initialTab?: Tab;
  /** `cursor` — «+» или «/» у строки в листе; `end` — большая кнопка под листом. */
  where?: "cursor" | "end";
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [all, setAll] = useState(false);
  const [upload, setUpload] = useState<MediaAssetKind | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setAll(false);
    }
  }, [open, initialTab]);

  function done(nodes: JSONContent[]) {
    onOpenChange(false);
    // Окно закрывается анимацией — вставляем, когда фокус вернётся в лист.
    requestAnimationFrame(() => (where === "cursor" ? insertAtCursor : insertAtEnd)(editor, nodes));
  }

  function pickContent(key: string) {
    if (key === "image" || key === "video" || key === "audio") {
      onOpenChange(false);
      setUpload(key);
      return;
    }
    if (key === "text") return done([{ type: "paragraph" }]);
    if (key === "heading") return done([{ type: "heading", attrs: { level: 2 } }]);
    if (key === "list") return done([{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] }]);
    done(blockToNodes(createBlock(key as ContentBlock["type"])));
  }

  function onUploaded(asset: MediaAsset) {
    const block = createBlock(asset.kind);
    (where === "cursor" ? insertAtCursor : insertAtEnd)(editor, blockToNodes({ ...block, assetId: asset.id } as typeof block));
  }

  const own = constructSubject(subject);
  const groups = all
    ? [...new Set(MATERIAL_CONSTRUCTS.map((c) => c.subject))]
    : [own, "Общее"].filter((g): g is string => Boolean(g));

  return (
    <>
      <MDialog open={open} onOpenChange={onOpenChange} first="Добавить" second="в материал" wide>
        <div role="group" aria-label="Что добавить" className="flex flex-wrap gap-2">
          <Chip tone="soft" pressed={tab === "content"} onClick={() => setTab("content")}>
            Текст и медиа
          </Chip>
          <Chip tone="soft" pressed={tab === "questions"} onClick={() => setTab("questions")}>
            Вопросы
          </Chip>
          <Chip tone="soft" pressed={tab === "constructs"} onClick={() => setTab("constructs")}>
            Готовые блоки
          </Chip>
        </div>
        {tab === "content" ? (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {CONTENT.map((c) =>
              c.key === "page_break" && layout !== "slides" ? (
                // Всегда на месте, чтобы не искать: в формате «Одной страницей» разделения нет.
                <Tile key={c.key} title={c.title} note="только в формате «Слайдами» — меню ⋯" Icon={c.Icon} onClick={() => undefined} disabled />
              ) : (
                <Tile key={c.key} title={c.title} note={c.note} Icon={c.Icon} onClick={() => pickContent(c.key)} />
              ),
            )}
          </div>
        ) : tab === "questions" ? (
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {QUESTION_KINDS.map(([type, title, Icon, note]) => (
              <Tile key={type} title={title} note={note} Icon={Icon} onClick={() => done(blockToNodes(createBlock(type)))} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {groups.map((g) => (
              <section key={g} className="flex flex-col gap-2.5">
                <h3 className="text-sm font-semibold text-muted-foreground">{g === own && !all ? `Для предмета «${subject}»` : g}</h3>
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {MATERIAL_CONSTRUCTS.filter((c) => c.subject === g).map((c: MaterialConstruct) => (
                    <Tile key={c.id} title={c.label} note={c.description} Icon={c.icon ?? Layers} onClick={() => done(constructContent(c))} />
                  ))}
                </div>
              </section>
            ))}
            {all ? null : (
              <Pill variant="soft" size="sm" className="self-start" onClick={() => setAll(true)}>
                Показать для всех предметов
              </Pill>
            )}
          </div>
        )}
      </MDialog>
      {upload ? <UploadDialog kind={upload} open={upload !== null} onOpenChange={(o) => !o && setUpload(null)} onUploaded={onUploaded} /> : null}
    </>
  );
}
