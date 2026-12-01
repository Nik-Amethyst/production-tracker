import { and, asc, eq, inArray, isNull, like, not } from 'drizzle-orm';
import { resources, serialUnits, stockMovements, uoms } from './schema';
import { STOCK } from './service';
import { heldLots } from './holds';
import { lotExpiriesOf } from './expiry';
import { isExpired } from '@/shared/dates';
import { roundQty } from '@/shared/qty';
import { err, ok, type Result } from '@/shared/result';
import type { Db, Tx } from '@/shared/db/client';
import type { LotPick } from './domain/lots';

/**
 * Serial-numbered units of stock (ADR-47) and where each one is. A step that uses an item with
 * serial numbers takes whole units: Start moves them from Stock to the step's location (the
 * material transfer), Complete marks them used by the order, Cancel puts them back.
 */
type Reader = Pick<Db, 'select'>;
export type SerialUnit = typeof serialUnits.$inferSelect;
export type OrderRefLite = { orderId: number; orderCode: string };

const USED = 'Used in ';
const isUsed = (u: SerialUnit) => u.location.startsWith(USED);

/** Units in Stock that a step may take now, oldest first: not in a held or expired lot. */
function freeUnits(tx: Tx, resourceId: number, now: Date): SerialUnit[] {
  const held = heldLots(tx, [resourceId]).get(resourceId) ?? new Set<string>();
  const exp = lotExpiriesOf(tx, [resourceId]).get(resourceId);
  return tx.select().from(serialUnits)
    .where(and(eq(serialUnits.resourceId, resourceId), eq(serialUnits.location, STOCK), isNull(serialUnits.orderId)))
    .orderBy(asc(serialUnits.id)).all()
    .filter((u) => !held.has(u.lot ?? '') && !isExpired(exp?.get(u.lot ?? ''), now));
}

/** The units a step of this order has picked and not yet used. */
function pickedBy(tx: Tx | Reader, resourceId: number, orderId: number): SerialUnit[] {
  return tx.select().from(serialUnits)
    .where(and(eq(serialUnits.resourceId, resourceId), eq(serialUnits.orderId, orderId), not(like(serialUnits.location, `${USED}%`))))
    .orderBy(asc(serialUnits.id)).all();
}

function setUnits(tx: Tx, ids: number[], patch: Partial<SerialUnit>) {
  if (ids.length) tx.update(serialUnits).set(patch).where(inArray(serialUnits.id, ids)).run();
}

/** Whole units of a quantity, or an error: serial-numbered items move one unit at a time. */
function wholeUnits(name: string, quantity: number): Result<number> {
  const q = roundQty(quantity);
  return Number.isInteger(q) ? ok(q) : err('INVALID_INPUT', `${name} has serial numbers: use whole units`, 'actuals');
}

/**
 * Start: move `quantity` units of each serial-numbered item from Stock to `location`, oldest first.
 * Units are only as many as were received with serials; any stock from before the item had serial
 * numbers moves without them.
 */
export function pickSerials(
  tx: Tx, lines: { resourceId: number; quantity: number }[], ref: OrderRefLite & { at: string }, location: string,
): Result<void> {
  for (const l of lines) {
    const r = tx.select({ name: resources.name, hasSerial: resources.hasSerial }).from(resources).where(eq(resources.id, l.resourceId)).get();
    if (!r?.hasSerial) continue;
    const q = wholeUnits(r.name, l.quantity);
    if (!q.ok) return q;
    const take = freeUnits(tx, l.resourceId, new Date(ref.at)).slice(0, q.value);
    setUnits(tx, take.map((u) => u.id), { location, orderId: ref.orderId, orderCode: ref.orderCode, at: ref.at });
  }
  return ok(undefined);
}

/**
 * Complete: the step used `quantity` of each serial-numbered item. The units it picked at Start
 * are used first, then more from Stock if it used more; picked units it did not use go back to
 * Stock. Returns the serials used and the lots they came from (for the ledger), per item.
 */
export function takeSerials(
  tx: Tx, lines: { resourceId: number; quantity: number }[], ref: OrderRefLite & { at: string },
): Result<{ serials: Map<number, string[]>; lots: Map<number, LotPick[]> }> {
  const serials = new Map<number, string[]>();
  const lots = new Map<number, LotPick[]>();
  for (const l of lines) {
    const r = tx.select({ name: resources.name, hasSerial: resources.hasSerial }).from(resources).where(eq(resources.id, l.resourceId)).get();
    if (!r?.hasSerial) continue;
    const q = wholeUnits(r.name, l.quantity);
    if (!q.ok) return q;
    const picked = pickedBy(tx, l.resourceId, ref.orderId);
    const more = q.value > picked.length ? freeUnits(tx, l.resourceId, new Date(ref.at)).slice(0, q.value - picked.length) : [];
    const used = [...picked, ...more].slice(0, q.value);
    const back = picked.slice(q.value);
    setUnits(tx, used.map((u) => u.id), { location: `${USED}${ref.orderCode}`, orderId: ref.orderId, orderCode: ref.orderCode, at: ref.at });
    setUnits(tx, back.map((u) => u.id), { location: STOCK, orderId: null, orderCode: null, at: ref.at });
    serials.set(l.resourceId, used.map((u) => u.serial));
    // The ledger takes the used units' lots; units beyond the serial-numbered ones come from FIFO.
    if (used.length === q.value) {
      const byLot = new Map<string, number>();
      for (const u of used) byLot.set(u.lot ?? '', (byLot.get(u.lot ?? '') ?? 0) + 1);
      lots.set(l.resourceId, [...byLot].map(([lot, quantity]) => ({ lot, quantity })));
    }
  }
  return ok({ serials, lots });
}

/** Cancel (or a step undone): the units an order picked go back to Stock. */
export function returnSerials(tx: Tx, orderId: number, at: string): void {
  const ids = tx.select({ id: serialUnits.id, location: serialUnits.location }).from(serialUnits)
    .where(eq(serialUnits.orderId, orderId)).all().filter((u) => !u.location.startsWith(USED)).map((u) => u.id);
  setUnits(tx, ids, { location: STOCK, orderId: null, orderCode: null, at });
}

export type SerialView = SerialUnit & { used: boolean };

/** Every serial-numbered unit of one item, newest first, with where it is now. */
export function listSerials(db: Db | Tx | Reader, resourceId: number): SerialView[] {
  return db.select().from(serialUnits).where(eq(serialUnits.resourceId, resourceId)).orderBy(asc(serialUnits.id)).all()
    .map((u) => ({ ...u, used: isUsed(u) })).reverse();
}

/** The serial units an order made (a sub-order's output) or used. */
export function serialsOfOrder(db: Db | Tx | Reader, orderId: number): { made: SerialUnit[]; used: SerialUnit[] } {
  return {
    made: db.select().from(serialUnits).where(eq(serialUnits.madeByOrderId, orderId)).orderBy(asc(serialUnits.id)).all(),
    used: db.select().from(serialUnits).where(eq(serialUnits.orderId, orderId)).orderBy(asc(serialUnits.id)).all(),
  };
}

// ---------- numbers made up when a receipt leaves them blank ----------

/** The next free numbers `<prefix><n>` (n zero-padded to `width`), after those in `used`. */
function nextNumbers(prefix: string, used: string[], count: number, width: number): string[] {
  const taken = used.filter((c) => c.startsWith(prefix)).map((c) => Number(c.slice(prefix.length))).filter(Number.isInteger);
  let next = taken.length ? Math.max(...taken) + 1 : 1;
  return Array.from({ length: count }, () => `${prefix}${String(next++).padStart(width, '0')}`);
}

const codeOf = (tx: Tx, resourceId: number) =>
  tx.select({ code: resources.code }).from(resources).where(eq(resources.id, resourceId)).get()?.code ?? `R${resourceId}`;
const yymmdd = (ymd: string) => ymd.slice(2, 10).replace(/-/g, '');

/**
 * A new lot for an item received on `ymd`: `LOT-<code>-<yymmdd>-<nn>`, the next number free for that
 * item and day. `also` holds lots already handed out in the same receipt.
 */
export function newLot(tx: Tx, resourceId: number, ymd: string, also: string[] = []): string {
  const prefix = `LOT-${codeOf(tx, resourceId)}-${yymmdd(ymd)}-`;
  const used = tx.selectDistinct({ lot: stockMovements.lot }).from(stockMovements)
    .where(and(eq(stockMovements.resourceId, resourceId), like(stockMovements.lot, `${prefix}%`))).all()
    .map((r) => r.lot ?? '');
  return nextNumbers(prefix, [...used, ...also], 1, 2)[0];
}

/** `count` new serial numbers for an item received on `ymd`: `SN-<code>-<yymmdd>-<nnn>`, not used before. */
export function newSerials(tx: Tx, resourceId: number, count: number, ymd: string, also: string[] = []): string[] {
  const prefix = `SN-${codeOf(tx, resourceId)}-${yymmdd(ymd)}-`;
  const used = tx.select({ serial: serialUnits.serial }).from(serialUnits)
    .where(and(eq(serialUnits.resourceId, resourceId), like(serialUnits.serial, `${prefix}%`))).all().map((r) => r.serial);
  return nextNumbers(prefix, [...used, ...also], count, 3);
}

/**
 * The lots (in the ledger) or serials (on units) of a stock item that start with `prefix`: numbers
 * already given out, which a finished order must not give out again (ADR-36, ADR-48).
 */
export function stockNumbersLike(db: Db | Tx, resourceId: number, kind: 'LOT' | 'SERIAL', prefix: string): string[] {
  if (kind === 'LOT') {
    return db.selectDistinct({ lot: stockMovements.lot }).from(stockMovements)
      .where(and(eq(stockMovements.resourceId, resourceId), like(stockMovements.lot, `${prefix}%`))).all().map((r) => r.lot ?? '');
  }
  return db.select({ serial: serialUnits.serial }).from(serialUnits)
    .where(and(eq(serialUnits.resourceId, resourceId), like(serialUnits.serial, `${prefix}%`))).all().map((r) => r.serial);
}

// ---------- a product's own stock item ----------

/**
 * Make (or update) the stock item a product is kept under (ADR-47): kind PRODUCT, the product's
 * code and name, counted in pieces, with the product's lot and serial settings. Refused when a
 * material or machine already uses the code.
 */
export function upsertProductItem(
  tx: Tx, p: { productId: number; code: string; name: string; hasLot: boolean; hasSerial: boolean; active: boolean },
): Result<{ id: number }> {
  const mine = tx.select().from(resources).where(and(eq(resources.kind, 'PRODUCT'), eq(resources.productId, p.productId))).get();
  if (mine) {
    tx.update(resources).set({ name: p.name, hasLot: p.hasLot, hasSerial: p.hasSerial, active: p.active }).where(eq(resources.id, mine.id)).run();
    return ok({ id: mine.id });
  }
  if (tx.select({ id: resources.id }).from(resources).where(eq(resources.code, p.code)).get()) {
    return err('INVALID_INPUT', `Code ${p.code} is already used by a material or machine`, 'code');
  }
  let pcs = tx.select({ id: uoms.id }).from(uoms).where(eq(uoms.code, 'pcs')).get()?.id;
  if (pcs === undefined) pcs = tx.insert(uoms).values({ code: 'pcs', name: 'Pieces', dimension: 'COUNT' }).returning({ id: uoms.id }).get().id;
  const id = tx.insert(resources).values({
    code: p.code, name: p.name, kind: 'PRODUCT', uomId: pcs, hasLot: p.hasLot, hasSerial: p.hasSerial, productId: p.productId, active: p.active,
  }).returning({ id: resources.id }).get().id;
  return ok({ id });
}

/** The stock item of a product, or null (a product made before ADR-47 and not saved since). */
export function productItemId(db: Db | Tx | Reader, productId: number): number | null {
  return db.select({ id: resources.id }).from(resources)
    .where(and(eq(resources.kind, 'PRODUCT'), eq(resources.productId, productId))).get()?.id ?? null;
}

/** Has this stock item ever been booked (ledger rows or serial units)? Then it cannot be deleted. */
export function hasStockHistory(db: Db | Tx, resourceId: number): boolean {
  return !!db.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.resourceId, resourceId)).get()
    || !!db.select({ id: serialUnits.id }).from(serialUnits).where(eq(serialUnits.resourceId, resourceId)).get();
}

/** Delete a product's stock item when the product is deleted (only possible while nothing used it). */
export function deleteProductItem(tx: Tx, productId: number): void {
  tx.delete(resources).where(and(eq(resources.kind, 'PRODUCT'), eq(resources.productId, productId))).run();
}
