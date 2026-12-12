import { useCallback, useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Порядок блоков листа (2026-12-12): слева от блока под курсором — ручка.
 * Блок можно перетащить мышкой (её же средствами ProseMirror, без новых
 * библиотек) или сдвинуть кнопками «вверх / вниз» — так проще тем, кому
 * неудобно тащить. Только верхний уровень листа: вопрос, видео, готовый
 * блок двигаются целиком.
 */
/** Высота шапки листа (липкая панель сверху) и самой ручки, px. */
const STICKY_TOP = 96;
const BAR_HEIGHT = 112;

export function BlockHandles({ editor, children }: { editor: Editor; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ pos: number; top: number; index: number } | null>(null);
  const overBar = useRef(false);
  /** Откуда тащим — только наш блок верхнего уровня; иначе обычное поведение редактора. */
  const dragFrom = useRef<number | null>(null);

  const locate = useCallback(
    (target: EventTarget | null) => {
      const root = editor.view.dom;
      const el = target instanceof Element ? target.closest(".ProseMirror > *") : null;
      if (!el || el.parentElement !== root || !box.current) return null;
      // Пустая строка: двигать нечего, а слева у неё своя кнопка «+» — ручка её закрывала.
      if (el.tagName === "P" && !(el.textContent ?? "").trim()) return null;
      let pos = 0;
      let index = 0;
      for (const child of editor.state.doc.content.content) {
        const dom = editor.view.nodeDOM(pos);
        if (dom === el) {
          const r = (el as HTMLElement).getBoundingClientRect();
          const b = box.current.getBoundingClientRect();
          return { pos, top: r.top - b.top, index };
        }
        pos += child.nodeSize;
        index++;
      }
      return null;
    },
    [editor],
  );

  // Сброс — только между блоками верхнего уровня (перед или после блока под
  // курсором), а не внутрь готового блока или вопроса.
  useEffect(() => {
    const dom = editor.view.dom;
    const onDrop = (e: globalThis.DragEvent) => {
      const from = dragFrom.current;
      if (from === null) return;
      e.preventDefault();
      e.stopPropagation();
      dragFrom.current = null;
      const { state, view } = editor;
      view.dragging = null;
      const node = state.doc.nodeAt(from);
      const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!node || !hit) return;
      const $p = state.doc.resolve(hit.pos);
      let to = hit.pos;
      if ($p.depth > 0) {
        const start = $p.before(1);
        const top = state.doc.nodeAt(start);
        const el = view.nodeDOM(start);
        const r = el instanceof HTMLElement ? el.getBoundingClientRect() : null;
        to = r && e.clientY < r.top + r.height / 2 ? start : start + (top?.nodeSize ?? 0);
      }
      if (to >= from && to <= from + node.nodeSize) return; // то же место
      const at = to > from ? to - node.nodeSize : to;
      const tr = state.tr.delete(from, from + node.nodeSize).insert(at, node);
      tr.setSelection(NodeSelection.create(tr.doc, at)).scrollIntoView();
      view.dispatch(tr);
    };
    // Полоску места сброса прячем сами: событие сброса до редактора не дошло.
    const hideCursor = () => dom.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
    const onDropDone = (e: globalThis.DragEvent) => {
      onDrop(e);
      hideCursor();
    };
    dom.addEventListener("drop", onDropDone, true);
    return () => dom.removeEventListener("drop", onDropDone, true);
  }, [editor]);

  // Блок, выбранный целиком (синяя рамка), — его ручка, когда мышь не над другим блоком.
  const selected = useCallback(() => {
    const sel = editor.state.selection;
    if (!(sel instanceof NodeSelection) || sel.$from.depth !== 0 || !box.current) return null;
    const dom = editor.view.nodeDOM(sel.from);
    if (!(dom instanceof HTMLElement)) return null;
    return { pos: sel.from, top: dom.getBoundingClientRect().top - box.current.getBoundingClientRect().top, index: sel.$from.index(0) };
  }, [editor]);

  /** Верх ручки: у верхнего края блока, но не выше шапки листа и не ниже низа блока. */
  const stickyTop = useCallback(
    (pos: number) => {
      const dom = editor.view.nodeDOM(pos);
      if (!(dom instanceof HTMLElement) || !box.current) return null;
      const r = dom.getBoundingClientRect();
      const b = box.current.getBoundingClientRect();
      const y = Math.min(Math.max(r.top, STICKY_TOP), Math.max(r.top, r.bottom - BAR_HEIGHT));
      return y - b.top;
    },
    [editor],
  );

  const hideTimer = useRef<number | null>(null);
  const cancelHide = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = null;
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const move = (e: MouseEvent) => {
      if (overBar.current) return;
      const hit = locate(e.target);
      if (hit) {
        cancelHide();
        setHover({ ...hit, top: stickyTop(hit.pos) ?? hit.top });
      }
    };
    // Уходим не сразу: до ручки слева нужно успеть дотянуться мышкой.
    const leave = () => {
      if (overBar.current) return;
      cancelHide();
      hideTimer.current = window.setTimeout(() => {
        if (!overBar.current) setHover(selected());
      }, 600);
    };
    const onSelect = () => {
      if (!overBar.current) {
        const s = selected();
        if (s) setHover({ ...s, top: stickyTop(s.pos) ?? s.top });
      }
    };
    // При прокрутке ручка «прилипает» под шапкой листа, пока её блок на экране.
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setHover((h) => (h ? { ...h, top: stickyTop(h.pos) ?? h.top } : h)));
    };
    el.addEventListener("mousemove", move);
    el.addEventListener("mouseleave", leave);
    window.addEventListener("scroll", onScroll, { passive: true });
    editor.on("selectionUpdate", onSelect);
    return () => {
      el.removeEventListener("mousemove", move);
      el.removeEventListener("mouseleave", leave);
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
      editor.off("selectionUpdate", onSelect);
      cancelHide();
    };
  }, [locate, selected, stickyTop, editor]);

  function shift(dir: -1 | 1) {
    if (!hover) return;
    const { state, view } = editor;
    const node = state.doc.nodeAt(hover.pos);
    if (!node) return;
    const sibling = state.doc.maybeChild(hover.index + dir);
    if (!sibling) return;
    const end = hover.pos + node.nodeSize;
    const target = dir < 0 ? hover.pos - sibling.nodeSize : hover.pos + sibling.nodeSize;
    const tr = state.tr.delete(hover.pos, end).insert(target, node);
    tr.setSelection(NodeSelection.create(tr.doc, target)).scrollIntoView();
    view.dispatch(tr);
    // ручка едет вслед за блоком
    requestAnimationFrame(() => {
      const dom = view.nodeDOM(target);
      if (dom instanceof HTMLElement && box.current) {
        setHover({ pos: target, top: dom.getBoundingClientRect().top - box.current.getBoundingClientRect().top, index: hover.index + dir });
      }
    });
  }

  function dragStart(e: DragEvent) {
    if (!hover) return;
    const { view, state } = editor;
    const sel = NodeSelection.create(state.doc, hover.pos);
    view.dispatch(state.tr.setSelection(sel));
    const slice = sel.content();
    const { dom, text } = view.serializeForClipboard(slice);
    e.dataTransfer.clearData();
    e.dataTransfer.setData("text/html", dom.innerHTML);
    e.dataTransfer.setData("text/plain", text);
    e.dataTransfer.effectAllowed = "copyMove";
    const blockDom = view.nodeDOM(hover.pos);
    if (blockDom instanceof HTMLElement) e.dataTransfer.setDragImage(blockDom, 0, 0);
    // Полоска места сброса — от ProseMirror; саму перестановку делаем при сбросе сами.
    view.dragging = { slice, move: true };
    dragFrom.current = hover.pos;
  }

  const count = editor.state.doc.childCount;
  const btn =
    "flex size-8 items-center justify-center rounded-full text-text-3 transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-25";

  return (
    <div ref={box} className="relative">
      {/* Невидимая полоса слева от листа: пока мышь на ней, ручка не пропадает. */}
      <div aria-hidden className="absolute -left-14 top-0 hidden h-full w-14 sm:block" />
      {children}
      {hover ? (
        <div
          className="absolute -left-12 z-10 hidden flex-col items-center gap-0.5 rounded-full bg-card py-1 shadow-[0_4px_16px_-6px_rgba(16,24,40,0.25)] sm:flex"
          style={{ top: Math.max(0, hover.top) }}
          onMouseEnter={() => {
            overBar.current = true;
            cancelHide();
          }}
          onMouseLeave={() => {
            overBar.current = false;
          }}
        >
          <button type="button" className={btn} aria-label="Выше" title="Выше" disabled={hover.index === 0} onClick={() => shift(-1)}>
            <ArrowUp className="size-4" aria-hidden />
          </button>
          <span
            draggable
            onDragStart={dragStart}
            onDragEnd={() => {
              dragFrom.current = null;
              setHover(null);
            }}
            role="button"
            tabIndex={-1}
            aria-label="Перетащить блок"
            title="Перетащите, чтобы поменять порядок"
            className={cn(btn, "cursor-grab text-muted-foreground active:cursor-grabbing")}
          >
            <GripVertical className="size-4" aria-hidden />
          </span>
          <button type="button" className={btn} aria-label="Ниже" title="Ниже" disabled={hover.index >= count - 1} onClick={() => shift(1)}>
            <ArrowDown className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  );
}
