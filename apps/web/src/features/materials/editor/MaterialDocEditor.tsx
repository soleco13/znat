import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { BubbleMenu, FloatingMenu } from "@tiptap/react/menus";
import { Placeholder } from "@tiptap/extensions/placeholder";
import {
  Baseline,
  Bold,
  CircleDot,
  Layers,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Plus,
  Strikethrough,
  Type,
  Underline,
  type LucideIcon,
} from "lucide-react";
import type { Material, MaterialLayout } from "@school/shared";

import { cn } from "@/lib/utils";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Separator } from "@/shared/ui/separator";
import type { MaterialConstruct } from "../material-templates.js";
import { baseExtensions } from "./extensions.js";
import { ConstructPickerDialog } from "./construct-picker.js";
import { docToMaterial, materialToDoc } from "./serialize.js";
import { SlashCommand } from "./slash-menu.js";
import { SlideMarkers } from "./slide-markers.js";
import { SuggestConstruct } from "./suggest-construct.js";
import { AddBlockDialog, insertAtEnd } from "../../methodist/AddBlockDialog.js";
import { BlockHandles } from "./block-handles.js";
import "./editor.css";

const FONTS = [
  { label: "Обычный", value: null },
  { label: "С засечками", value: "Georgia, 'Times New Roman', serif" },
  { label: "Моноширинный", value: "ui-monospace, 'SF Mono', Menlo, monospace" },
];

const COLORS = [
  { label: "Обычный", value: null },
  { label: "Синий", value: "#1d4ed8" },
  { label: "Зелёный", value: "#15803d" },
  { label: "Красный", value: "#b91c1c" },
  { label: "Оранжевый", value: "#c2410c" },
  { label: "Серый", value: "#6b7280" },
];

const SAVE_DEBOUNCE_MS = 600;

/**
 * Редактор материала как один документ Tiptap (Э13). Печатаешь как в
 * заметках; «/» — меню блоков и конструкций; выделение текста — плавающая
 * панель форматирования (шрифт, цвет, заголовки, списки). Сериализация в
 * `Material.blocks`/`groups` — `serialize.ts`.
 */
export function MaterialDocEditor({
  material,
  onChange,
  layout,
  addButton = false,
}: {
  material: Material;
  onChange: (m: Material) => void;
  /** `slides` — показывать метки границ слайдов прямо в полотне (доп. Э13). */
  layout: MaterialLayout;
  /** Кабинет методиста: большая кнопка «Добавить блок» под листом и окно с плитками. */
  addButton?: boolean;
}) {
  const [adding, setAdding] = useState<null | "content" | "questions" | "constructs">(null);
  const [addWhere, setAddWhere] = useState<"cursor" | "end">("end");
  // Кабинет методиста: «+» и «/» открывают окно «Добавить», а не старый список.
  const openAddRef = useRef<(tab: "content" | "questions" | "constructs", where: "cursor" | "end") => void>(() => {});
  openAddRef.current = (tab, where) => {
    setAddWhere(where);
    setAdding(tab);
  };
  const [constructInsert, setConstructInsert] = useState<
    ((c: MaterialConstruct) => void) | null
  >(null);
  const [constructQuery, setConstructQuery] = useState("");

  const materialRef = useRef(material);
  materialRef.current = material;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleSave = useCallback((editor: Editor) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      onChangeRef.current(docToMaterial(editor.getJSON(), materialRef.current));
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const editor = useEditor({
    extensions: [
      ...baseExtensions(),
      Placeholder.configure({
        includeChildren: true,
        // Лист методиста: подсказки во всех пустых полях (текст вопроса, врезки,
        // заголовок), а не только там, где курсор, — иначе новый вопрос
        // выглядел пустой строкой без подписи.
        showOnlyCurrent: !addButton,
        placeholder: ({ editor, node, pos }) => {
          if (node.type.name === "heading") return "Заголовок";
          try {
            // `pos` бывает и перед узлом, и внутри него — смотрим всю цепочку родителей.
            const $p = editor.state.doc.resolve(pos);
            for (let d = $p.depth; d >= 0; d--) {
              const name = $p.node(d).type.name;
              if (name === "questionBlock") return "Текст вопроса";
              if (name === "callout") return "Текст врезки";
            }
            if (addButton) {
              // Пустая строка листа — подсказка только у строки с курсором или в пустом листе.
              const top = $p.depth >= 1 ? $p.before(1) : pos;
              const sel = editor.state.selection.$from;
              const here = sel.depth >= 1 && sel.before(1) === top;
              if (!here && editor.state.doc.childCount > 1) return "";
            }
          } catch {
            /* позиция могла измениться — не критично */
          }
          return addButton ? "Пишите текст или нажмите «+» — вопрос, картинка, готовый блок" : "Пишите или «/» — блок или конструкция урока";
        },
      }),
      ...(addButton
        ? []
        : [
            SlashCommand.configure({
              onOpenConstructs: (insert, initialQuery) => {
                setConstructInsert(() => insert);
                setConstructQuery(initialQuery);
              },
            }),
          ]),
      SuggestConstruct,
      ...(layout === "slides" ? [SlideMarkers] : []),
    ],
    content: materialToDoc(material),
    editorProps: {
      attributes: { class: cn("prose-editor focus:outline-none", addButton ? "min-h-[3rem]" : "min-h-[60vh]") },
      handleKeyDown: (view, event) => {
        if (!addButton || event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return false;
        const { $from, empty } = view.state.selection;
        if (!empty || $from.parent.type.name !== "paragraph" || $from.parent.content.size !== 0) return false;
        const host = $from.depth > 1 ? $from.node(-1).type.name : "doc";
        if (host === "questionBlock" || host === "callout") return false;
        openAddRef.current("content", "cursor");
        return true;
      },
    },
    onUpdate: ({ editor }) => scheduleSave(editor),
    // Материал большой правится редко, история в памяти достаточна.
    immediatelyRender: false,
  });

  useEffect(() => {
    return () => {
      // Сбросить накопленную правку перед размонтированием — только если она
      // есть: без правок «Просмотр» раньше всё равно отправлял материал на
      // сервер, и у опубликованного появлялись «правки» из ничего.
      if (timer.current && editor && !editor.isDestroyed) {
        clearTimeout(timer.current);
        timer.current = null;
        onChangeRef.current(docToMaterial(editor.getJSON(), materialRef.current));
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  function onPickConstruct(construct: MaterialConstruct) {
    constructInsert?.(construct);
    setConstructInsert(null);
  }

  if (!editor) return null;

  return (
    <div className="mx-auto w-full max-w-[720px] pb-40">
      <BubbleMenu
        editor={editor}
        options={{ placement: "top", offset: 8 }}
        shouldShow={({ editor, state }) => {
          const { from, to, empty } = state.selection;
          // Выделен блок целиком (видео, вопрос после перестановки) — панель текста не нужна.
          return !empty && from !== to && editor.isEditable && state.selection instanceof TextSelection;
        }}
      >
        <FormatBar editor={editor} />
      </BubbleMenu>

      <FloatingMenu
        editor={editor}
        options={{ placement: "left-start", offset: 4 }}
        shouldShow={({ editor, state }) => {
          const { $from, empty } = state.selection;
          if (!empty) return false;
          if ($from.parent.type.name !== "paragraph" || $from.parent.content.size !== 0) return false;
          const parent = $from.node(-1);
          return !parent || (parent.type.name !== "callout" && parent.type.name !== "questionBlock");
        }}
      >
        <button
          type="button"
          className="doc-add-btn"
          aria-label="Добавить блок"
          onClick={() => (addButton ? openAddRef.current("content", "cursor") : editor.chain().focus().insertContent("/").run())}
        >
          <Plus className="size-4" />
        </button>
      </FloatingMenu>

      {addButton ? (
        <BlockHandles editor={editor}>
          <EditorContent editor={editor} />
        </BlockHandles>
      ) : (
        <EditorContent editor={editor} />
      )}

      {addButton ? (
        <AddBlockArea editor={editor} onOpen={(tab) => openAddRef.current(tab, "end")} />
      ) : null}
      {addButton ? (
        <AddBlockDialog
          editor={editor}
          open={adding !== null}
          onOpenChange={(o) => !o && setAdding(null)}
          initialTab={adding ?? "content"}
          where={addWhere}
          subject={material.subject}
          layout={layout}
        />
      ) : null}

      <ConstructPickerDialog
        open={constructInsert !== null}
        onOpenChange={(o) => !o && setConstructInsert(null)}
        onPick={onPickConstruct}
        initialQuery={constructQuery}
      />
    </div>
  );
}

/** Под листом: у пустого — «С чего начнём?» плитками, всегда — большая кнопка «Добавить блок». */
function AddBlockArea({ editor, onOpen }: { editor: Editor; onOpen: (tab: "content" | "questions" | "constructs") => void }) {
  const empty = useEditorState({ editor, selector: ({ editor }) => editor.isEmpty });
  const quick: [string, LucideIcon, () => void][] = [
    ["Текст", Type, () => insertAtEnd(editor, [{ type: "paragraph" }])],
    ["Заголовок", Heading2, () => insertAtEnd(editor, [{ type: "heading", attrs: { level: 2 } }])],
    ["Вопрос", CircleDot, () => onOpen("questions")],
    ["Готовый блок", Layers, () => onOpen("constructs")],
  ];
  return (
    <div className="mt-8 flex flex-col gap-3">
      {empty ? (
        <>
          <p className="text-sm font-semibold text-muted-foreground">С чего начнём?</p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {quick.map(([label, Icon, run]) => (
              <button
                key={label}
                type="button"
                onClick={run}
                className="flex items-center gap-3 rounded-[22px] bg-secondary p-2.5 pr-3 text-left text-[15px] font-bold text-foreground transition-[background-color,transform] duration-200 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]"
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-card">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                {label}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <button
        type="button"
        onClick={() => onOpen("content")}
        className="flex h-16 w-full items-center justify-center gap-2.5 rounded-[22px] bg-accent text-[16px] font-bold text-primary transition-[background-color,transform] duration-200 hover:bg-primary-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]"
      >
        <Plus className="size-5" aria-hidden />
        Добавить блок
      </button>
    </div>
  );
}

function FormatBar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      strike: editor.isActive("strike"),
      h2: editor.isActive("heading", { level: 2 }),
      h3: editor.isActive("heading", { level: 3 }),
      bullet: editor.isActive("bulletList"),
      ordered: editor.isActive("orderedList"),
      link: editor.isActive("link"),
    }),
  });

  function setLink() {
    const prev = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Ссылка", prev ?? "https://");
    if (url === null) return;
    if (url === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  }

  return (
    <div className="flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 shadow-md">
      <BarButton active={state.bold} label="Жирный" onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold />
      </BarButton>
      <BarButton active={state.italic} label="Курсив" onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic />
      </BarButton>
      <BarButton
        active={state.underline}
        label="Подчёркнутый"
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <Underline />
      </BarButton>
      <BarButton
        active={state.strike}
        label="Зачёркнутый"
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough />
      </BarButton>

      <Separator orientation="vertical" className="mx-0.5 h-5" />

      <BarButton
        active={state.h2}
        label="Заголовок"
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        <Heading2 />
      </BarButton>
      <BarButton
        active={state.h3}
        label="Малый заголовок"
        onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
      >
        <Heading3 />
      </BarButton>
      <BarButton
        active={state.bullet}
        label="Список"
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List />
      </BarButton>
      <BarButton
        active={state.ordered}
        label="Нумерованный список"
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        <ListOrdered />
      </BarButton>
      <BarButton active={state.link} label="Ссылка" onClick={setLink}>
        <Link2 />
      </BarButton>

      <Separator orientation="vertical" className="mx-0.5 h-5" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Шрифт">
            <Type />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {FONTS.map((f) => (
            <DropdownMenuItem
              key={f.label}
              onSelect={() =>
                f.value
                  ? editor.chain().focus().setFontFamily(f.value).run()
                  : editor.chain().focus().unsetFontFamily().run()
              }
            >
              <span style={f.value ? { fontFamily: f.value } : undefined}>{f.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Цвет текста">
            <Baseline aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {COLORS.map((c) => (
            <DropdownMenuItem
              key={c.label}
              onSelect={() =>
                c.value
                  ? editor.chain().focus().setColor(c.value).run()
                  : editor.chain().focus().unsetColor().run()
              }
            >
              <span
                className="size-3.5 rounded-full border border-border"
                style={{ background: c.value ?? "var(--foreground, #111)" }}
              />
              {c.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function BarButton({
  active,
  label,
  onClick,
  children,
}: {
  active?: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(active && "bg-accent text-accent-foreground")}
    >
      {children}
    </Button>
  );
}
