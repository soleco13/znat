/**
 * Кто сейчас ведёт доску — за ним следуют ученики и запись урока.
 *
 * Ведущий публикует в awareness доски три поля: `user` (кто он), `viewport`
 * (какую часть доски видит) и `strokes` (сколько раз правил доску). Кому
 * верить, решает не awareness, а состав урока с сервера (`leadIds`: персонал и
 * внешний участник с правами учителя): чужой `viewport` без id из этого списка
 * не учитывается.
 *
 * До 2026-12-23 запись следила за тем, на кого записан её запуск. Внешний
 * учитель действует от имени владельца урока, которого на доске нет, —
 * запись стояла в начале координат и показывала белый лист.
 */
export interface BoardViewportState {
  scrollX: number;
  scrollY: number;
  zoom: number;
  /** CSS px холста источника — получатель пересчитывает вид под свой размер. */
  containerWidth: number;
  containerHeight: number;
}

export interface BoardLead {
  clientId: number;
  strokes: number;
  viewport: BoardViewportState;
}

export function readLeads(
  states: ReadonlyMap<number, Record<string, unknown>>,
  leadIds: readonly string[],
  ownClientId: number,
): BoardLead[] {
  const leads: BoardLead[] = [];
  for (const [clientId, state] of states) {
    if (clientId === ownClientId) continue;
    const id = (state.user as { id?: unknown } | undefined)?.id;
    const viewport = state.viewport as BoardViewportState | null | undefined;
    if (typeof id !== "string" || !leadIds.includes(id) || !viewport) continue;
    leads.push({ clientId, strokes: typeof state.strokes === "number" ? state.strokes : 0, viewport });
  }
  return leads;
}

/**
 * Ведущих может быть двое (внешний учитель и администратор). Следуем за тем,
 * кто последним рисовал; пока не рисовал никто — за тем, кто последним двигал
 * доску. Зритель, который просто открыл доску, внимание не перехватывает.
 */
export function createLeadPicker(): (leads: readonly BoardLead[]) => BoardLead | null {
  let seen = new Map<number, BoardLead>();
  let current: number | null = null;
  return (leads) => {
    const nobodyDrew = leads.every((l) => l.strokes === 0);
    for (const lead of leads) {
      const before = seen.get(lead.clientId);
      if (!before) continue;
      if (lead.strokes > before.strokes || (nobodyDrew && !sameView(lead.viewport, before.viewport))) {
        current = lead.clientId;
      }
    }
    seen = new Map(leads.map((l) => [l.clientId, l]));
    const kept = leads.find((l) => l.clientId === current);
    if (kept && (kept.strokes > 0 || nobodyDrew)) return kept;
    const best = leads.reduce<BoardLead | null>((a, b) => (!a || b.strokes > a.strokes ? b : a), null);
    current = best?.clientId ?? null;
    return best;
  };
}

export function sameView(a: BoardViewportState, b: BoardViewportState): boolean {
  return (
    a.scrollX === b.scrollX &&
    a.scrollY === b.scrollY &&
    a.zoom === b.zoom &&
    a.containerWidth === b.containerWidth &&
    a.containerHeight === b.containerHeight
  );
}
