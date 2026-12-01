import type { OrderEvent } from '@/modules/traceability';

export type Line = { resourceId: number; resourceName: string; unit: string; planned: number; actual: number };
export type Visit = { key: string; stepId: number; stepName: string; visit: number; failed: boolean; at: string; lines: Line[] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isLine(v: unknown): v is Line {
  return isObj(v) && isNum(v.resourceId) && typeof v.resourceName === 'string' && typeof v.unit === 'string'
    && isNum(v.planned) && isNum(v.actual);
}

/** Payload lines, with anything malformed dropped rather than crashing the page. */
export function asLines(payload: unknown): Line[] {
  if (!isObj(payload) || !Array.isArray(payload.lines)) return [];
  return payload.lines.filter(isLine);
}

/**
 * One entry per completed or failed visit, numbered per operation (1st time, 2nd time…).
 * Events carry the order operation id in their payload; older events fall back to the station id.
 * A route may visit one station twice, so the station id alone cannot tell two operations apart.
 */
export function consumptionVisits(events: OrderEvent[]): Visit[] {
  const seen = new Map<string, number>();
  const out: Visit[] = [];
  for (const e of events) {
    if ((e.type !== 'COMPLETED_STEP' && e.type !== 'INSPECTION_FAILED') || e.stepId === null) continue;
    const opId = isObj(e.payload) && isNum(e.payload.operationId) ? e.payload.operationId : null;
    const key = opId === null ? `step:${e.stepId}` : `op:${opId}`;
    const visit = (seen.get(key) ?? 0) + 1;
    seen.set(key, visit);
    out.push({
      key, stepId: e.stepId, stepName: e.stepName ?? `Step ${e.stepId}`, visit,
      failed: e.type === 'INSPECTION_FAILED', at: e.at, lines: asLines(e.payload),
    });
  }
  return out;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "FOO_BAR" -> "Foo bar" for event types this page does not know. */
function readable(type: string): string {
  const t = String(type).replace(/_/g, ' ').toLowerCase().trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Event';
}

/** Plain-words timeline entry; INSPECTION_FAILED merges with the REWORK_SENT right after it. */
export function describe(
  e: OrderEvent, next: OrderEvent | undefined, opts: { omitWorker?: boolean } = {},
): { text: string; merged: boolean } {
  const p: Record<string, unknown> = isObj(e.payload) ? e.payload : {};
  switch (e.type) {
    case 'CREATED': return { text: p.materialShort === true ? 'Created while short of material' : 'Created', merged: false };
    case 'STARTED': {
      // Since ADR-32 the person who does the step is on the event; older events have no name.
      const who = opts.omitWorker ? '' : str(p.labourName);
      const on = opts.omitWorker ? '' : str(p.machineCode);
      return { text: `Started ${e.stepName ?? 'step'}${who ? ` — ${who}` : ''}${on ? ` on ${on}` : ''}`, merged: false };
    }
    case 'COMPLETED_STEP': return { text: `Completed ${e.stepName ?? 'step'}`, merged: false };
    case 'INSPECTION_FAILED': {
      const reason = str(p.reason);
      const np = next?.type === 'REWORK_SENT' && isObj(next.payload) ? next.payload : null;
      const back = np ? str(np.toStepName) : '';
      return {
        text: `Failed inspection${reason ? ` — ${reason}` : ''}${back ? ` → sent back to ${back}` : ''}`,
        merged: next?.type === 'REWORK_SENT' && back !== '',
      };
    }
    case 'REWORK_SENT': return { text: `Sent back to ${str(p.toStepName) || 'an earlier step'}`, merged: false };
    // ADR-43: the customer's approval of a step's work.
    case 'APPROVAL_REQUESTED': return { text: `${e.stepName ?? 'Step'} sent to the customer for approval`, merged: false };
    // Who pressed the button is the row's "recorded by"; the text says whose decision it was.
    case 'APPROVED': {
      const note = str(p.note);
      return {
        text: `${e.stepName ?? 'Step'} approved by the customer${p.onBehalf === true ? ' (recorded by staff)' : ''}${note ? ` — ${note}` : ''}`,
        merged: false,
      };
    }
    case 'CHANGES_REQUESTED': {
      const reason = str(p.reason);
      return {
        text: `Customer asked for changes to ${e.stepName ?? 'the step'}${p.onBehalf === true ? ' (recorded by staff)' : ''}${reason ? ` — ${reason}` : ''}`,
        merged: false,
      };
    }
    case 'FINISHED': return { text: 'Finished', merged: false };
    case 'SHIPPED': {
      const ref = str(p.reference);
      return { text: `Shipped with ${str(p.customerOrderCode) || 'its customer order'}${ref ? ` — ${ref}` : ''}`, merged: false };
    }
    case 'CANCELLED': {
      const reason = str(p.reason);
      return {
        text: `Cancelled${reason ? ` — ${reason}` : ''}${Array.isArray(p.releasedReservation) && p.releasedReservation.length > 0 ? ' (reservation released)' : ''}`,
        merged: false,
      };
    }
    default: return { text: readable(e.type), merged: false };
  }
}

export type HistoryRow = {
  id: number; text: string; doneBy: string | null;
  /** The machine ID that ran the step (ADR-34), credited like `doneBy`. */
  machine: string | null;
  recordedBy: string; at: string;
};

/**
 * Order timeline rows, oldest first. Two different "who"s: `doneBy` is the person picked in the
 * Start dialog (ADR-32), carried on the STARTED event and credited to that visit's completion or
 * failed inspection; `recordedBy` is the account that pressed the button. They differ whenever an
 * admin or a shared tablet records work for someone else, so a record must not show one as the other.
 */
export function historyRows(events: OrderEvent[]): HistoryRow[] {
  const worker = new Map<string, { who: string | null; machine: string | null }>();
  const rows: HistoryRow[] = [];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const p: Record<string, unknown> = isObj(e.payload) ? e.payload : {};
    const key = isNum(p.operationId) ? `op:${p.operationId}` : `step:${e.stepId}`;
    let w: { who: string | null; machine: string | null } = { who: null, machine: null };
    if (e.type === 'STARTED') {
      w = { who: str(p.labourName) || null, machine: str(p.machineCode) || null };
      worker.set(key, w);
    } else if (e.type === 'COMPLETED_STEP' || e.type === 'INSPECTION_FAILED') {
      w = worker.get(key) ?? w;
      worker.delete(key);
    }
    const d = describe(e, events[i + 1], { omitWorker: true });
    rows.push({ id: e.id, text: d.text, doneBy: w.who, machine: w.machine, recordedBy: e.actor?.trim() || 'Unknown', at: e.at });
    if (d.merged) i++;
  }
  return rows;
}

export type ActivityRow = { id: number; orderCode: string; text: string; actor: string; at: string };

/**
 * Dashboard feed rows from events newest-first (as recentActivity returns them), worded exactly
 * like the order timeline: a failed inspection absorbs the REWORK_SENT recorded for the same
 * order right after it. Pass a few more events than `limit` so merging still leaves `limit` rows.
 */
export function activityRows(newestFirst: OrderEvent[], limit: number, opts: { omitWorker?: boolean } = {}): ActivityRow[] {
  const rows: ActivityRow[] = [];
  const absorbed = new Set<number>();
  for (let i = 0; i < newestFirst.length && rows.length < limit; i++) {
    const e = newestFirst[i];
    if (absorbed.has(e.id)) continue;
    // The chronologically next event of the same order sits nearer the top of the list.
    let next: OrderEvent | undefined;
    for (let j = i - 1; j >= 0; j--) {
      if (newestFirst[j].orderId === e.orderId) { next = newestFirst[j]; break; }
    }
    const d = describe(e, next, opts);
    if (d.merged && next) {
      absorbed.add(next.id);
      const at = rows.findIndex((r) => r.id === next.id);
      if (at !== -1) rows.splice(at, 1);
    }
    rows.push({ id: e.id, orderCode: e.orderCode, text: d.text, actor: e.actor?.trim() || 'Unknown', at: e.at });
  }
  return rows;
}

/** Decode a route segment; null when it is malformed (e.g. a lone "%"). */
export function safeDecode(s: string): string | null {
  try { return decodeURIComponent(s); } catch { return null; }
}
