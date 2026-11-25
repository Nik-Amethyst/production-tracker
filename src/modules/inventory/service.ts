import { eq, inArray } from 'drizzle-orm';
import { resources, stockMovements } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT, tooLong } from '@/shared/limits';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import {
  checkCanConsume, checkCanReserve,
  type Line, type MovementRef, type ResourceKind, type ResourceView,
} from './domain/stock';

type Row = typeof resources.$inferSelect;

export function toView(r: Row): ResourceView {
  const material = r.kind === 'MATERIAL';
  const onHand = material ? r.onHand : 0;
  const reserved = material ? r.reserved : 0;
  const available = material ? roundQty(r.onHand - r.reserved) : 0;
  return {
    id: r.id, code: r.code, name: r.name, kind: r.kind as ResourceKind, unit: r.unit,
    onHand, reserved, available, lowStockThreshold: r.lowStockThreshold,
    isLow: material && r.lowStockThreshold != null && available < r.lowStockThreshold,
  };
}

type Reader = Pick<Db, 'select'>;

export function getResourcesByIds(tx: Tx | Reader, ids: number[]): ResourceView[] {
  if (ids.length === 0) return [];
  return tx.select().from(resources).where(inArray(resources.id, [...new Set(ids)])).all().map(toView);
}

function move(
  tx: Tx, resourceId: number, type: string, quantity: number,
  ref: MovementRef | null, ctx?: { actor: string | null; at: string; note?: string },
) {
  tx.insert(stockMovements).values({
    resourceId, type, quantity,
    orderId: ref?.orderId ?? null, orderCode: ref?.orderCode ?? null, stepId: ref?.stepId ?? null,
    actor: ref?.actor ?? ctx?.actor ?? null, note: ctx?.note ?? null, at: ref?.at ?? ctx!.at,
  }).run();
}

function merge(lines: Line[]): Line[] {
  const m = new Map<number, number>();
  for (const l of lines) m.set(l.resourceId, roundQty((m.get(l.resourceId) ?? 0) + l.quantity));
  return [...m].map(([resourceId, quantity]) => ({ resourceId, quantity }));
}

function setStock(tx: Tx, id: number, patch: { onHand?: number; reserved?: number }) {
  tx.update(resources).set(patch).where(eq(resources.id, id)).run();
}

function applyRelease(tx: Tx, views: ResourceView[], lines: Line[], ref: MovementRef) {
  // Over-release and unknown ids are programming errors: throw so the caller's transaction rolls back.
  for (const l of merge(lines)) {
    const r = views.find((v) => v.id === l.resourceId);
    if (!r) throw new Error(`release: unknown resource ${l.resourceId}`);
    if (r.kind !== 'MATERIAL' || l.quantity <= 0) continue;
    const next = roundQty(r.reserved - l.quantity);
    if (next < 0) {
      throw new Error(`release: ${r.name} over-released (reserved ${r.reserved}, releasing ${l.quantity})`);
    }
    setStock(tx, r.id, { reserved: next });
    move(tx, r.id, 'RELEASE', l.quantity, ref);
    r.reserved = next;
  }
}

export function reserve(tx: Tx, lines: Line[], ref: MovementRef): Result<void> {
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  const check = checkCanReserve(views, lines);
  if (!check.ok) return check;
  for (const l of merge(lines)) {
    const r = views.find((v) => v.id === l.resourceId)!;
    if (r.kind !== 'MATERIAL' || l.quantity <= 0) continue;
    setStock(tx, r.id, { reserved: roundQty(r.reserved + l.quantity) });
    move(tx, r.id, 'RESERVE', l.quantity, ref);
  }
  return ok(undefined);
}

export function release(tx: Tx, lines: Line[], ref: MovementRef): void {
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  applyRelease(tx, views, lines, ref);
}

export function consume(tx: Tx, reserved: Line[], actual: Line[], ref: MovementRef): Result<void> {
  const views = getResourcesByIds(tx, [...reserved, ...actual].map((l) => l.resourceId));
  const check = checkCanConsume(views, reserved, actual);
  if (!check.ok) return check;
  applyRelease(tx, views, reserved, ref);
  for (const l of merge(actual)) {
    const r = views.find((v) => v.id === l.resourceId)!;
    if (l.quantity <= 0) continue;
    if (r.kind === 'MATERIAL') {
      const onHand = roundQty(r.onHand - l.quantity);
      setStock(tx, r.id, { onHand });
      r.onHand = onHand;
    }
    move(tx, r.id, 'CONSUME', l.quantity, ref);
  }
  return ok(undefined);
}

export function restock(
  db: Db,
  input: { resourceId: number; quantity: number; note?: string },
  ctx: { actor: string | null; now: Date },
): Result<void> {
  return runCommand(db, (tx) => {
    if (!Number.isFinite(input.quantity) || roundQty(input.quantity) <= 0) {
      return err('INVALID_INPUT', 'Quantity must be greater than 0', 'quantity');
    }
    if (input.quantity > MAX_QTY) {
      return err('INVALID_INPUT', `Quantity must be ${MAX_QTY_TEXT} or less`, 'quantity');
    }
    if (tooLong(input.note)) return err('INVALID_INPUT', `Note must be ${MAX_TEXT} characters or fewer`, 'note');
    const [r] = getResourcesByIds(tx, [input.resourceId]);
    if (!r) return err('NOT_FOUND', `Resource ${input.resourceId} not found`);
    if (r.kind !== 'MATERIAL') return err('INVALID_INPUT', `${r.name} is not a stock material`, 'resourceId');
    setStock(tx, r.id, { onHand: roundQty(r.onHand + input.quantity) });
    move(tx, r.id, 'RESTOCK', roundQty(input.quantity), null, {
      actor: ctx.actor, at: ctx.now.toISOString(), note: input.note,
    });
    return ok(undefined);
  });
}
