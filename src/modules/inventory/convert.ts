import { and, eq, isNull, or } from 'drizzle-orm';
import { resources, uomConversions, uoms } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import type { Db, Tx } from '@/shared/db/client';

export type Conversion = {
  id: number; fromUomId: number; toUomId: number; factor: number; resourceId: number | null;
  /** Edit lock (ADR-33). */
  version?: number;
};
type Reader = Pick<Db, 'select'>;

/** Multiplier from `from` to `to` using one hop, in either direction; null when there is none. */
function direct(rows: Conversion[], from: number, to: number): number | null {
  for (const c of rows) {
    if (c.fromUomId === from && c.toUomId === to) return c.factor;
    if (c.fromUomId === to && c.toUomId === from) return 1 / c.factor;
  }
  return null;
}

/**
 * The factor to multiply a quantity in `from` by to get `to` (§4.1): same unit → 1; else the
 * material's own conversion, else a global one; both either direction; one hop only.
 */
export function resolveFactor(
  rows: Conversion[], from: number, to: number, resourceId: number,
): number | null {
  if (from === to) return 1;
  return direct(rows.filter((c) => c.resourceId === resourceId), from, to)
    ?? direct(rows.filter((c) => c.resourceId === null), from, to);
}

export function convert(
  tx: Tx | Reader, qty: number, fromUomId: number, toUomId: number, resourceId: number,
): Result<number> {
  if (fromUomId === toUomId) return ok(qty);
  const rows = tx.select().from(uomConversions)
    .where(or(eq(uomConversions.resourceId, resourceId), isNull(uomConversions.resourceId))).all();
  const f = resolveFactor(rows, fromUomId, toUomId, resourceId);
  if (f === null) {
    const code = (id: number) => tx.select().from(uoms).where(eq(uoms.id, id)).get()?.code ?? String(id);
    const name = tx.select().from(resources).where(eq(resources.id, resourceId)).get()?.name ?? String(resourceId);
    return err('NO_CONVERSION', `No conversion from ${code(fromUomId)} to ${code(toUomId)} for ${name}`);
  }
  return ok(roundQty(qty * f));
}

/** The material's stock unit plus every active unit with a direct conversion to it. */
export function convertibleUoms(db: Db | Tx, resourceId: number) {
  const r = db.select().from(resources).where(eq(resources.id, resourceId)).get();
  if (!r) return [];
  const rows = db.select().from(uomConversions)
    .where(or(eq(uomConversions.resourceId, resourceId), isNull(uomConversions.resourceId))).all();
  return db.select().from(uoms).where(eq(uoms.active, true)).all()
    .filter((u) => u.id === r.uomId || resolveFactor(rows, u.id, r.uomId, resourceId) !== null)
    .concat(db.select().from(uoms).where(and(eq(uoms.id, r.uomId), eq(uoms.active, false))).all())
    .sort((a, b) => a.code.localeCompare(b.code))
    .map(toUom);
}

type UomRow = typeof uoms.$inferSelect;
export type Uom = {
  id: number; code: string; name: string; dimension: 'MASS' | 'VOLUME' | 'COUNT' | 'TIME'; active: boolean;
  /** Edit lock (ADR-33). */
  version?: number;
};
export const toUom = (u: UomRow): Uom => ({ ...u, dimension: u.dimension as Uom['dimension'] });
