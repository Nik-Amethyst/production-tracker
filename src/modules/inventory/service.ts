import { eq, inArray } from 'drizzle-orm';
import { resources, stockMovements, uoms } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT } from '@/shared/limits';
import type { Db, Tx } from '@/shared/db/client';
import {
  checkCanConsume, checkCanReserve,
  type Line, type MovementRef, type ResourceKind, type ResourceView,
} from './domain/stock';
import { allocateFifo, lotBalances, type LotBalance } from './domain/lots';
import { heldLots, heldQuantities, lotMovesOf } from './holds';

type Row = typeof resources.$inferSelect;
export type ResourceRow = { r: Row; unit: string };

/** `held` = what is left in held lots (ADR-27); it is on hand but not available. */
export function toView({ r, unit }: ResourceRow, held = 0): ResourceView {
  const material = r.kind === 'MATERIAL';
  const onHand = material ? r.onHand : 0;
  const reserved = material ? r.reserved : 0;
  const heldQty = material ? roundQty(held) : 0;
  const available = material ? roundQty(r.onHand - r.reserved - heldQty) : 0;
  return {
    id: r.id, code: r.code, name: r.name, kind: r.kind as ResourceKind, unit,
    uomId: r.uomId, description: r.description, active: r.active,
    onHand, reserved, held: heldQty, available, lowStockThreshold: r.lowStockThreshold,
    isLow: material && r.lowStockThreshold != null && available < r.lowStockThreshold,
    version: r.version,
  };
}

type Reader = Pick<Db, 'select'>;

export function getResourcesByIds(tx: Tx | Reader, ids: number[]): ResourceView[] {
  if (ids.length === 0) return [];
  const unique = [...new Set(ids)];
  const held = heldQuantities(tx, unique);
  return tx.select({ r: resources, unit: uoms.code }).from(resources)
    .innerJoin(uoms, eq(resources.uomId, uoms.id))
    .where(inArray(resources.id, unique)).all().map((row) => toView(row, held.get(row.r.id)));
}

function move(
  tx: Tx, resourceId: number, type: string, quantity: number,
  ref: MovementRef | null, ctx?: {
    actor: string | null; at: string; note?: string;
    receiptId?: number | null; receiptCode?: string | null; lot?: string | null;
  },
) {
  tx.insert(stockMovements).values({
    resourceId, type, quantity,
    orderId: ref?.orderId ?? null, orderCode: ref?.orderCode ?? null, stepId: ref?.stepId ?? null,
    actor: ref?.actor ?? ctx?.actor ?? null, note: ctx?.note ?? null, at: ref?.at ?? ctx!.at,
    receiptId: ctx?.receiptId ?? null, receiptCode: ctx?.receiptCode ?? null, lot: ctx?.lot ?? null,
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
    if (r.kind !== 'MATERIAL') {
      move(tx, r.id, 'CONSUME', l.quantity, ref);
      continue;
    }
    const onHand = roundQty(r.onHand - l.quantity);
    setStock(tx, r.id, { onHand });
    r.onHand = onHand;
    // One CONSUME row per lot it came out of, oldest lot first (ADR-26), skipping held lots
    // (ADR-27). checkCanConsume already counted held stock as unavailable, so the free lots cover it.
    const held = heldLots(tx, [r.id]).get(r.id) ?? new Set<string>();
    const free = lotsOf(tx, r.id).filter((b) => !held.has(b.lot));
    if (roundQty(free.reduce((a, b) => a + b.quantity, 0)) < l.quantity) {
      throw new Error(`consume: ${r.name} free lots cannot cover ${l.quantity}`);
    }
    for (const p of allocateFifo(free, l.quantity)) {
      move(tx, r.id, 'CONSUME', p.quantity, ref, { actor: null, at: ref.at, lot: p.lot });
    }
  }
  return ok(undefined);
}

/** What is left of each lot of one material, oldest first, replayed from its ledger. */
export function lotsOf(tx: Tx | Reader, resourceId: number): LotBalance[] {
  return lotBalances(lotMovesOf(tx, resourceId));
}

export type ReceiveLine = { resourceId: number; quantity: number; lot?: string | null };
export type ReceiveRef = {
  receiptId: number | null; receiptCode: string | null; actor: string | null; at: string;
};

/**
 * Book received stock (already in each material's stock unit): one RESTOCK movement per line
 * carrying the receipt fields and lot, and onHand goes up. Call inside a transaction; an err
 * result must roll it back (runCommand does).
 */
export function receive(tx: Tx, lines: ReceiveLine[], ref: ReceiveRef): Result<void> {
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  for (const l of lines) {
    const r = views.find((v) => v.id === l.resourceId);
    if (!r) return err('NOT_FOUND', `Resource ${l.resourceId} not found`);
    if (r.kind !== 'MATERIAL') return err('INVALID_INPUT', `${r.name} is not a stock material`, 'resourceId');
    if (!Number.isFinite(l.quantity) || roundQty(l.quantity) <= 0) {
      return err('INVALID_INPUT', 'Quantity must be greater than 0', 'quantity');
    }
    if (l.quantity > MAX_QTY) {
      return err('INVALID_INPUT', `Quantity must be ${MAX_QTY_TEXT} or less`, 'quantity');
    }
  }
  for (const l of lines) {
    const r = views.find((v) => v.id === l.resourceId)!;
    const q = roundQty(l.quantity);
    r.onHand = roundQty(r.onHand + q);
    setStock(tx, r.id, { onHand: r.onHand });
    move(tx, r.id, 'RESTOCK', q, null, {
      actor: ref.actor, at: ref.at, receiptId: ref.receiptId, receiptCode: ref.receiptCode, lot: l.lot ?? null,
    });
  }
  return ok(undefined);
}
