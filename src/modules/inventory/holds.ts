import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { lotHolds, resources, stockMovements } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import { lotBalances, type LotMove } from './domain/lots';
import type { MasterCtx } from './master';

type Reader = Pick<Db, 'select'>;

/** A hold on one lot of one material (ADR-27). `releasedAt` null = still on hold. */
export type LotHold = {
  id: number; resourceId: number; lot: string; reason: string;
  heldBy: string | null; heldAt: string; releasedBy: string | null; releasedAt: string | null;
};

/** The ledger rows that change what is on hand, for one material. */
export function lotMovesOf(tx: Tx | Reader, resourceId: number): LotMove[] {
  return tx.select({
    id: stockMovements.id, type: stockMovements.type, quantity: stockMovements.quantity,
    lot: stockMovements.lot, at: stockMovements.at,
  }).from(stockMovements).where(eq(stockMovements.resourceId, resourceId)).all()
    .filter((m) => m.type !== 'RESERVE' && m.type !== 'RELEASE');
}

/** Lot names currently on hold, per material. */
export function heldLots(tx: Tx | Reader, resourceIds?: number[]): Map<number, Set<string>> {
  const q = tx.select({ resourceId: lotHolds.resourceId, lot: lotHolds.lot }).from(lotHolds);
  const rows = (resourceIds
    ? q.where(and(isNull(lotHolds.releasedAt), inArray(lotHolds.resourceId, resourceIds.length ? resourceIds : [-1])))
    : q.where(isNull(lotHolds.releasedAt))).all();
  const out = new Map<number, Set<string>>();
  for (const r of rows) out.set(r.resourceId, (out.get(r.resourceId) ?? new Set()).add(r.lot));
  return out;
}

/** How much of each material sits in held lots right now. Materials with no hold are left out. */
export function heldQuantities(tx: Tx | Reader, resourceIds?: number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const [id, lots] of heldLots(tx, resourceIds)) {
    const q = lotBalances(lotMovesOf(tx, id)).filter((b) => lots.has(b.lot) && b.quantity > 0)
      .reduce((a, b) => a + b.quantity, 0);
    if (q > 0) out.set(id, q);
  }
  return out;
}

export function listLotHolds(db: Db | Tx, filter: { lot?: string; resourceId?: number } = {}): LotHold[] {
  return db.select().from(lotHolds).all()
    .filter((h) => (filter.lot === undefined || h.lot === filter.lot) && (filter.resourceId === undefined || h.resourceId === filter.resourceId))
    .sort((a, b) => b.heldAt.localeCompare(a.heldAt) || b.id - a.id);
}

const holdSchema = z.object({
  resourceId: z.number({ error: 'Choose a material' }).int(),
  lot: z.string({ error: 'Lot is required' }).trim().min(1, 'Lot is required').max(40, 'Lot must be 40 characters or fewer'),
  reason: z.string({ error: 'Give a reason for the hold' }).trim().min(1, 'Give a reason for the hold')
    .max(200, 'Reason must be 200 characters or fewer'),
});

/**
 * Put a received lot on hold (ADR-27): what is left of it stops being available, starting a step
 * that needs it is refused if the other lots cannot cover it, and consumption skips it.
 */
export function holdLot(db: Db, input: unknown, ctx: MasterCtx): Result<{ id: number }> {
  const p = holdSchema.safeParse(input);
  if (!p.success) {
    const i = p.error.issues[0];
    return err('INVALID_INPUT', i.message, i.path.length ? String(i.path[0]) : undefined);
  }
  return runCommand(db, (tx) => placeHold(tx, p.data, ctx));
}

/**
 * Hold a lot inside the caller's transaction (posting a receipt for incoming inspection uses it).
 * Same checks as holdLot; an err result must roll the transaction back.
 */
export function placeHold(
  tx: Tx, v: { resourceId: number; lot: string; reason: string }, ctx: MasterCtx,
): Result<{ id: number }> {
  const r = tx.select().from(resources).where(eq(resources.id, v.resourceId)).get();
  if (!r) return err('NOT_FOUND', `Material ${v.resourceId} not found`);
  if (r.kind !== 'MATERIAL') return err('INVALID_INPUT', `${r.name} has no lots`, 'resourceId');
  if (!lotBalances(lotMovesOf(tx, r.id)).some((b) => b.lot === v.lot)) {
    return err('NOT_FOUND', `${r.name} has no lot ${v.lot}`, 'lot');
  }
  if (heldLots(tx, [r.id]).get(r.id)?.has(v.lot)) {
    return err('INVALID_INPUT', `Lot ${v.lot} of ${r.name} is already on hold`, 'lot');
  }
  const id = tx.insert(lotHolds).values({
    resourceId: r.id, lot: v.lot, reason: v.reason, heldBy: ctx.actor, heldAt: ctx.now.toISOString(),
  }).returning({ id: lotHolds.id }).get().id;
  return ok({ id });
}

/** Release the current hold on a lot: its stock is available again. The hold stays as history. */
export function releaseLot(db: Db, input: { resourceId: number; lot: string }, ctx: MasterCtx): Result<void> {
  return runCommand(db, (tx) => {
    const h = tx.select().from(lotHolds).where(and(
      eq(lotHolds.resourceId, input.resourceId), eq(lotHolds.lot, input.lot), isNull(lotHolds.releasedAt),
    )).get();
    if (!h) return err('NOT_FOUND', `Lot ${input.lot} is not on hold`);
    tx.update(lotHolds).set({ releasedBy: ctx.actor, releasedAt: ctx.now.toISOString() })
      .where(eq(lotHolds.id, h.id)).run();
    return ok(undefined);
  });
}
