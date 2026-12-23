import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from "@excalidraw/excalidraw/types";
import type { HocuspocusProvider } from "@hocuspocus/provider";
import { createLeadPicker, readLeads, type BoardLead, type BoardViewportState } from "./board-lead.js";

/**
 * `auto` — ученик и невидимый администратор: следуют сразу, могут отойти сами.
 * `manual` — ведущий: следует за другим ведущим, только если попросил сам.
 * `always` — запись урока.
 */
export type FollowMode = "auto" | "manual" | "always";

/** Прокрутка считается своей, если перед ней человек трогал доску. */
const OWN_GESTURE_MS = 800;
/** Ученик дорисовал: столько не двигаем доску под ним, даже если учитель уже в другом месте. */
const OWN_WORK_HOLD_MS = 8_000;

type View = { scrollX: number; scrollY: number; zoom: number };
type Inset = { top: number; bottom: number } | null;

function clampZoom(value: number): number {
  return Math.min(30, Math.max(0.1, value));
}

/**
 * Показать ту же область сцены, что видит ведущий, — целиком и по центру.
 * Копировать `scrollX/scrollY/zoom` нельзя: размеры окон разные, и при том же
 * масштабе меньшее окно обрезает края (жалобы 2026-09-11). `inset` — полосы,
 * занятые камерами и инструментами (телефон горизонтально).
 */
export function fitView(lead: BoardViewportState, width: number, height: number, inset: Inset = null): View {
  const { scrollX, scrollY, zoom, containerWidth, containerHeight } = lead;
  const top = inset?.top ?? 0;
  const h = height - top - (inset?.bottom ?? 0);
  if (!containerWidth || !containerHeight || width <= 0 || h <= 0) return { scrollX, scrollY, zoom };
  const fit = clampZoom(zoom * Math.min(width / containerWidth, h / containerHeight));
  return {
    scrollX: width / 2 / fit - (containerWidth / 2 / zoom - scrollX),
    scrollY: (top + h / 2) / fit - (containerHeight / 2 / zoom - scrollY),
    zoom: fit,
  };
}

/** Виды заметно различаются: сдвиг больше 8 % экрана или другой масштаб. */
function viewsDiffer(a: View, b: View, width: number, height: number): boolean {
  return (
    Math.abs(a.scrollX - b.scrollX) * b.zoom > width * 0.08 ||
    Math.abs(a.scrollY - b.scrollY) * b.zoom > height * 0.08 ||
    Math.abs(a.zoom / b.zoom - 1) > 0.08
  );
}

function almostEqual(a: View, b: View): boolean {
  return Math.abs(a.scrollX - b.scrollX) < 0.5 && Math.abs(a.scrollY - b.scrollY) < 0.5 && Math.abs(a.zoom - b.zoom) < 0.001;
}

/** Доска следует за ведущим (board-lead.ts). */
export function useBoardFollow({
  api,
  provider,
  leadIds,
  mode,
  canDraw,
  pageId,
  wrapperRef,
  inset,
}: {
  /** `null`, пока Excalidraw не закончил запуск. */
  api: ExcalidrawImperativeAPI | null;
  provider: HocuspocusProvider | null;
  leadIds: readonly string[];
  mode: FollowMode;
  canDraw: boolean;
  pageId: string | null;
  wrapperRef: RefObject<HTMLDivElement | null>;
  inset: Inset;
}) {
  const [following, setFollowing] = useState(mode !== "manual");
  const [hasLead, setHasLead] = useState(false);
  /** Ученик рисует сам, а ведущий тем временем ушёл в другое место. */
  const [leftBehind, setLeftBehind] = useState(false);

  const pickRef = useRef(createLeadPicker());
  const leadRef = useRef<BoardLead | null>(null);
  const appliedRef = useRef<View | null>(null);
  const gestureAtRef = useRef(-Infinity);
  const pressedRef = useRef(false);
  /** Работа самого ученика: когда последний раз и сколько правок было у ведущего. */
  const ownWorkRef = useRef<{ at: number; strokes: number } | null>(null);
  const insetRef = useRef(inset);
  insetRef.current = inset;
  const syncRef = useRef<() => void>(() => undefined);

  // Права выдали или забрали посреди урока — поведение по новой роли.
  useEffect(() => setFollowing(mode !== "manual"), [mode]);

  // Лист сменил ведущий (он общий для всех): «отошёл сам» относилось к прошлому.
  const lastPageRef = useRef(pageId);
  useEffect(() => {
    if (lastPageRef.current === pageId) return;
    const first = lastPageRef.current === null;
    lastPageRef.current = pageId;
    if (first || mode === "manual") return;
    ownWorkRef.current = null;
    setFollowing(true);
  }, [pageId, mode]);

  const leadKey = leadIds.join(",");
  useEffect(() => {
    const awareness = provider?.awareness;
    if (!api || !awareness) return;
    const ids = leadKey ? leadKey.split(",") : [];
    let raf = 0;

    const sync = () => {
      raf = 0;
      const wrapper = wrapperRef.current;
      const lead = leadRef.current;
      if (!wrapper || !lead || !following) return;
      const width = wrapper.clientWidth;
      const height = wrapper.clientHeight;
      if (!width || !height) return;
      const target = fitView(lead.viewport, width, height, insetRef.current);
      const state = api.getAppState();
      const now = { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value };

      const work = ownWorkRef.current;
      if (work) {
        const busy = pressedRef.current || Boolean(state.editingTextElement);
        const free = !busy && performance.now() - work.at > OWN_WORK_HOLD_MS;
        // Вернуть к учителю сам может только новый штрих учителя: простая
        // прокрутка не повод выдёргивать ученика из его решения.
        if (!(free && lead.strokes > work.strokes)) {
          setLeftBehind(viewsDiffer(now, target, width, height));
          return;
        }
        ownWorkRef.current = null;
      }
      setLeftBehind(false);
      appliedRef.current = target;
      if (almostEqual(now, target)) return;
      api.updateScene({
        appState: { scrollX: target.scrollX, scrollY: target.scrollY, zoom: { value: target.zoom as NormalizedZoomValue } },
      });
    };
    syncRef.current = sync;

    const read = () => {
      const lead = pickRef.current(readLeads(awareness.getStates(), ids, awareness.clientID));
      leadRef.current = lead;
      setHasLead(lead !== null);
      // Запись экспериментального рендера снимает кадр сразу — ей без отсрочки.
      if (mode === "always") sync();
      else if (!raf) raf = requestAnimationFrame(sync);
    };
    read();
    awareness.on("change", read);
    const wrapper = wrapperRef.current;
    const ro = new ResizeObserver(() => syncRef.current());
    if (wrapper) ro.observe(wrapper);
    return () => {
      cancelAnimationFrame(raf);
      awareness.off("change", read);
      ro.disconnect();
      syncRef.current = () => undefined;
    };
  }, [api, provider, leadKey, following, mode, wrapperRef]);

  // Камеры свернули или развернули — свободная полоса другая.
  useEffect(() => syncRef.current(), [inset?.top, inset?.bottom]);

  // Свои жесты: сдвинул или приблизил доску — дальше смотрит сам.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!api || !wrapper || mode === "always" || !following) return;
    const touched = () => {
      gestureAtRef.current = performance.now();
    };
    const worked = () => {
      if (canDraw) ownWorkRef.current = { at: performance.now(), strokes: leadRef.current?.strokes ?? 0 };
    };
    const onDown = (e: PointerEvent) => {
      touched();
      if (!(e.target instanceof HTMLCanvasElement)) return;
      pressedRef.current = true;
      if (api.getAppState().activeTool.type !== "hand") worked();
    };
    const onMove = (e: PointerEvent) => {
      if (e.buttons) touched();
    };
    const onUp = () => {
      if (!pressedRef.current) return;
      pressedRef.current = false;
      if (ownWorkRef.current) worked();
    };
    const onKey = () => {
      touched();
      if (api.getAppState().editingTextElement) worked();
    };
    const opts = { capture: true, passive: true } as const;
    wrapper.addEventListener("wheel", touched, opts);
    wrapper.addEventListener("touchmove", touched, opts);
    wrapper.addEventListener("pointerdown", onDown, opts);
    wrapper.addEventListener("pointermove", onMove, opts);
    window.addEventListener("pointerup", onUp, opts);
    window.addEventListener("pointercancel", onUp, opts);
    window.addEventListener("keydown", onKey, opts);
    const off = api.onScrollChange((scrollX, scrollY, zoom) => {
      const applied = appliedRef.current;
      if (!leadRef.current || performance.now() - gestureAtRef.current > OWN_GESTURE_MS) return;
      if (applied && almostEqual({ scrollX, scrollY, zoom: zoom.value }, applied)) return;
      setFollowing(false);
    });
    return () => {
      wrapper.removeEventListener("wheel", touched, opts);
      wrapper.removeEventListener("touchmove", touched, opts);
      wrapper.removeEventListener("pointerdown", onDown, opts);
      wrapper.removeEventListener("pointermove", onMove, opts);
      window.removeEventListener("pointerup", onUp, opts);
      window.removeEventListener("pointercancel", onUp, opts);
      window.removeEventListener("keydown", onKey, opts);
      pressedRef.current = false;
      off();
    };
  }, [api, mode, following, canDraw, wrapperRef]);

  const follow = useCallback(() => {
    ownWorkRef.current = null;
    gestureAtRef.current = -Infinity;
    setLeftBehind(false);
    setFollowing(true);
    syncRef.current();
  }, []);
  const release = useCallback(() => setFollowing(false), []);

  return {
    /** Есть за кем следовать. */
    hasLead,
    following,
    /** Видом доски сейчас управляет ведущий, а не сам человек. */
    active: following && hasLead,
    /** Показать «Вернуться к учителю». */
    away: mode === "auto" && hasLead && (!following || leftBehind),
    follow,
    release,
  };
}
