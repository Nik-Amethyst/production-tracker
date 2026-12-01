import { roundQty } from '@/shared/qty';
import { formatQty } from '@/shared/format';
import type { Line, ResourceKind } from '@/modules/inventory';
import { plannedLines, type Stage, type StepDef } from './machine';

/**
 * A material an order needs more of than is available right now, with the steps that use it (in
 * route order): those are the steps that cannot start until a receipt covers it.
 */
export type Shortage = { resourceId: number; name: string; unit: string; need: number; available: number; steps: string[] };

/** A line of need, with the name of the step that uses it when known. */
export type Need = Line & { step?: string };

type Stock = { id: number; name: string; unit: string; kind: ResourceKind; available: number };

/**
 * Materials whose total need is above what is available now, sorted by name. Machines
 * never run short (ADR-5). Each order is measured against today's stock on its own: what other
 * waiting orders will need later is not subtracted (ADR-25).
 */
export function findShortages(needs: Need[], stock: Stock[]): Shortage[] {
  const total = new Map<number, number>();
  const steps = new Map<number, string[]>();
  for (const l of needs) {
    total.set(l.resourceId, roundQty((total.get(l.resourceId) ?? 0) + l.quantity));
    const at = steps.get(l.resourceId) ?? [];
    if (l.step && !at.includes(l.step)) at.push(l.step);
    steps.set(l.resourceId, at);
  }
  const out: Shortage[] = [];
  for (const [id, need] of total) {
    const r = stock.find((s) => s.id === id);
    if (!r || r.kind !== 'MATERIAL') continue;
    const available = Math.max(0, r.available);
    if (need > available) out.push({ resourceId: id, name: r.name, unit: r.unit, need, available, steps: steps.get(id) ?? [] });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** "3D Printing (SLM)", "Printing and Packing", "Printing, Cleaning and Packing". */
export function stepsText(steps: string[]): string {
  return steps.length < 2 ? (steps[0] ?? '') : `${steps.slice(0, -1).join(', ')} and ${steps[steps.length - 1]}`;
}

/** "Argon gas needs 4 m³ at 3D Printing (SLM), 0 m³ available; …" */
export function formatShortages(shortages: Shortage[]): string {
  return shortages.map((s) => `${s.name} needs ${formatQty(s.need, s.unit)}${s.steps.length ? ` at ${stepsText(s.steps)}` : ''}, `
    + `${formatQty(s.available, s.unit)} available`).join('; ');
}

/**
 * What an order still has to reserve: its current operation while it waits, and every operation
 * after it. An operation in progress has already reserved its material, so it is not counted.
 */
export function remainingNeeds(
  route: StepDef[], currentOperationId: number | null, stage: Stage | null, quantity: number,
): Need[] {
  const current = route.find((s) => s.id === currentOperationId);
  if (!current) return [];
  return route
    .filter((s) => s.sequence > current.sequence || (s.id === current.id && stage === 'WAITING'))
    .flatMap((s) => plannedLines(s, quantity).map((l) => ({ ...l, step: s.name })));
}
