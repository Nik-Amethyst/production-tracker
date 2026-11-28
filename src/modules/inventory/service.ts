import { eq, inArray } from 'drizzle-orm';
import { lotExpiries, resources, stockMovements, uoms } from './schema';
import { isYmd } from '@/shared/dates';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT } from '@/shared/limits';
import type { Db, Tx } from '@/shared/db/client';
import {
  checkCanConsume, checkCanReserve,
  type Line, type MovementRef, type ResourceKind, type ResourceView,
} from './domain/stock';
import { allocateFifo, lotBalances, type LotBalance } from './domain/lots';
import { lotMovesOf } from './holds';
import { blockedQuantities, lotExpiriesOf, usableLots } from './expiry';

type Row = typeof resources.$inferSelect;
export type ResourceRow = { r: Row; unit: string };

/**
 * `blocked.held` = what is left in held lots (ADR-27), `blocked.expired` in expired lots (ADR-35);
 * both are on hand but not available.
 */
export function toView({ r, unit }: ResourceRow, blocked = { held: 0, expired: 0 }): ResourceView {
  const material = r.kind === 'MATERIAL';
  const onHand = material ? r.onHand : 0;
  const reserved = material ? r.reserved : 0;
  const heldQty = material ? roundQty(blocked.held) : 0;
  const expiredQty = material ? roundQty(blocked.expired) : 0;
  const available = material ? roundQty(r.onHand - r.reserved - heldQty - expiredQty) : 0;
  return {
    id: r.id, code: r.code, name: r.name, kind: r.kind as ResourceKind, unit,
    uomId: r.uomId, description: r.description, active: r.active,
    onHand, reserved, held: heldQty, expired: expiredQty, hasExpiry: material && r.hasExpiry,
    available, lowStockThreshold: r.lowStockThreshold,
    isLow: material && r.lowStockThreshold != null && available < r.lowStockThreshold,
    version: r.version,
  };
}

type Reader = Pick<Db, 'select'>;

export function getResourcesByIds(tx: Tx | Reader, ids: number[]): ResourceView[] {
  if (ids.length === 0) return [];
  const unique = [...new Set(ids)];
  // Expiry is judged against the clock now: a lot that expired overnight is blocked from the morning.
  const blocked = blockedQuantities(tx, unique, new Date());
  return tx.select({ r: resources, unit: uoms.code }).from(resources)
    .innerJoin(uoms, eq(resources.uomId, uoms.id))
    .where(inArray(resources.id, unique)).all().map((row) => toView(row, blocked.get(row.r.id)));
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
    // One CONSUME row per lot it came out of, earliest expiry first then oldest (ADR-26, ADR-35),
    // skipping held (ADR-27) and expired lots. checkCanConsume already counted both as unavailable,
    // so the usable lots cover it.
    const free = usableLots(tx, r.id, new Date());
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

/** `expiresOn` (YYYY-MM-DD) is required for a material with expiry (ADR-35), and ignored otherwise. */
export type ReceiveLine = { resourceId: number; quantity: number; lot?: string | null; expiresOn?: string | null };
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
    if (r.hasExpiry) {
      if (!l.lot?.trim()) return err('INVALID_INPUT', `${r.name} has an expiry date: give the line a lot`, 'lot');
      if (!l.expiresOn || !isYmd(l.expiresOn)) return err('INVALID_INPUT', `Enter the expiry date of ${r.name} lot ${l.lot}`, 'expiresOn');
    }
  }
  // One date per lot: a later delivery of the same lot must carry the date it already has.
  const dates = lotExpiriesOf(tx, lines.map((l) => l.resourceId));
  for (const l of lines) {
    const r = views.find((v) => v.id === l.resourceId)!;
    if (!r.hasExpiry) continue;
    const lot = l.lot!.trim();
    const known = dates.get(r.id)?.get(lot);
    if (known && known !== l.expiresOn) {
      return err('INVALID_INPUT', `${r.name} lot ${lot} already expires on ${known} — use that date or another lot`, 'expiresOn');
    }
    if (!known) {
      tx.insert(lotExpiries).values({ resourceId: r.id, lot, expiresOn: l.expiresOn! }).run();
      dates.set(r.id, (dates.get(r.id) ?? new Map()).set(lot, l.expiresOn!));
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
