import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, type Result } from '@/shared/result';
import { roundQty } from '@/shared/qty';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT } from '@/shared/limits';
import { normaliseActor } from '@/shared/actor';
import { runCommand } from '@/shared/db/command';
import type { Db, Tx } from '@/shared/db/client';
import {
  convert, convertibleUoms, getResourcesByIds, listUoms, newLot, newSerials, placeHold, receive, type MasterCtx,
} from '@/modules/inventory';
import { purchaseReceipts, receiptLines } from './schema';

export type Ctx = MasterCtx;
export type ReceiptStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';

const STALE = 'This receipt changed — refreshed.';
const NOT_FOUND = 'Receipt not found — it may have been reset.';

function isCalendarDate(s: string): boolean {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const lineSchema = z.object({
  resourceId: z.number({ error: 'Choose a material' }).int({ error: 'Choose a material' }),
  quantity: z.number({ error: 'Enter a quantity' })
    .refine((n) => Number.isFinite(n) && roundQty(n) > 0, { error: 'Quantity must be greater than 0' })
    .refine((n) => n <= MAX_QTY, { error: `Quantity must be ${MAX_QTY_TEXT} or less` }),
  uomId: z.number({ error: 'Choose a unit' }).int({ error: 'Choose a unit' }),
  lot: z.string({ error: 'Lot must be text' }).trim().max(40, { error: 'Lot must be 40 characters or fewer' }),
  /** ADR-35: blank means none; required (and checked) for a material with expiry. */
  expiresOn: z.string({ error: 'Expiry date must be a date' }).trim().nullish()
    .transform((s) => (s ? s : null))
    .refine((s) => s === null || isCalendarDate(s), { error: 'Expiry date must be a valid date (YYYY-MM-DD)' }),
  /** ADR-47: serial numbers, one per line or comma-separated; only for a material with serial numbers. */
  serials: z.string({ error: 'Serial numbers must be text' }).max(20_000, { error: 'Too many serial numbers' }).default(''),
});

const headerSchema = z.object({
  supplier: z.string({ error: 'Enter a supplier' }).trim()
    .min(1, { error: 'Enter a supplier' }).max(80, { error: 'Supplier must be 80 characters or fewer' }),
  supplierRef: z.string({ error: 'Supplier reference must be text' }).trim()
    .max(40, { error: 'Supplier reference must be 40 characters or fewer' }),
  receivedDate: z.string({ error: 'Enter the date received' })
    .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Received date must be a valid date (YYYY-MM-DD)' })
    .refine(isCalendarDate, { error: 'Received date must be a valid date (YYYY-MM-DD)' }),
  note: z.string({ error: 'Note must be text' }).trim()
    .max(MAX_TEXT, { error: `Note must be ${MAX_TEXT} characters or fewer` }),
  lines: z.array(lineSchema, { error: 'Lines must be a list' }),
});

export type ReceiptLineInput = { resourceId: number; quantity: number; uomId: number; lot: string; expiresOn?: string | null; serials?: string };

/** "SN-1, SN-2\nSN-3" → [SN-1, SN-2, SN-3] (ADR-47). */
export const serialList = (text: string | undefined): string[] => (text ?? '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
export type ReceiptInput = {
  supplier: string; supplierRef: string; receivedDate: string; note: string; lines: ReceiptLineInput[];
};

function parse(input: unknown): Result<z.infer<typeof headerSchema>> {
  const p = headerSchema.safeParse(input);
  if (p.success) return ok(p.data);
  const issue = p.error.issues[0];
  const path = issue.path.filter((k) => typeof k !== 'number');
  return err('INVALID_INPUT', issue.message, path.length ? String(path[path.length - 1]) : undefined);
}

type Row = typeof purchaseReceipts.$inferSelect;

function wrongStatus(r: Row, verb: string) {
  return err('WRONG_STATUS', `Only a draft receipt can be ${verb} — ${r.code} is ${r.status.toLowerCase()}`);
}

/**
 * Lines must reference active materials and existing units. For a material with expiry (ADR-35) a
 * date given must not be before the date received; posting (`checkUnits` false) also needs the
 * date, while a draft may still lack it. For any other material the date is dropped.
 */
function checkLines(tx: Tx, lines: ReceiptLineInput[], checkUnits = false, receivedDate?: string): Result<void> {
  const posting = !checkUnits;
  const views = getResourcesByIds(tx, lines.map((l) => l.resourceId));
  for (const [i, l] of lines.entries()) {
    const v = views.find((x) => x.id === l.resourceId);
    if (!v) return err('NOT_FOUND', `Material ${l.resourceId} not found`, 'resourceId');
    // Materials, and components counted or bought in (ADR-47).
    if (v.kind !== 'MATERIAL' && v.kind !== 'PRODUCT') return err('INVALID_INPUT', `${v.name} is not a stock material`, 'resourceId');
    if (!v.active) return err('NOT_ACTIVE', `${v.name} is archived`, 'resourceId');
    // On save (not post): the unit must exist, be active (the material's own stock unit may be
    // archived: it stays receivable) and convert to the material's stock unit.
    if (checkUnits && !convertibleUoms(tx, v.id).some((u) => u.id === l.uomId && (u.active || u.id === v.uomId))) {
      return err('INVALID_INPUT', `${v.name} cannot be received in that unit`, 'uomId');
    }
    // ADR-47: serials only for a material that has them. A lot left blank is made up on posting.
    if (!v.hasSerial) l.serials = '';
    if (!v.hasExpiry) {
      l.expiresOn = null;
      continue;
    }
    if (!l.expiresOn) {
      if (posting) return err('INVALID_INPUT', `Line ${i + 1}: enter the expiry date of ${v.name}`, 'expiresOn');
      continue;
    }
    if (receivedDate && l.expiresOn < receivedDate) {
      return err('INVALID_INPUT', `Line ${i + 1}: ${v.name} expires before the date received`, 'expiresOn');
    }
  }
  return ok(undefined);
}

function insertLines(tx: Tx, receiptId: number, lines: ReceiptLineInput[]): void {
  for (const l of lines) {
    tx.insert(receiptLines).values({
      receiptId, resourceId: l.resourceId, quantity: roundQty(l.quantity), uomId: l.uomId, lot: l.lot,
      expiresOn: l.expiresOn ?? null, serials: serialList(l.serials).join('\n'),
    }).run();
  }
}

export function createReceipt(db: Db, input: unknown, ctx: Ctx): Result<{ id: number; code: string }> {
  const p = parse(input);
  if (!p.ok) return p;
  const v = p.value;
  return runCommand(db, (tx) => {
    const checked = checkLines(tx, v.lines, true, v.receivedDate);
    if (!checked.ok) return checked;
    const { max } = tx.select({ max: sql<number | null>`max(cast(substr(${purchaseReceipts.code}, 4) as integer))` })
      .from(purchaseReceipts).get()!;
    const code = `PR-${String((max ?? 0) + 1).padStart(4, '0')}`;
    const row = tx.insert(purchaseReceipts).values({
      code, supplier: v.supplier, supplierRef: v.supplierRef, receivedDate: v.receivedDate, note: v.note,
      status: 'DRAFT', version: 0, createdAt: ctx.now.toISOString(),
    }).returning({ id: purchaseReceipts.id }).get();
    insertLines(tx, row.id, v.lines);
    return ok({ id: row.id, code });
  });
}

/** Version-locked update; 0 rows changed → STALE_VERSION (rolls the command back). */
function save(tx: Tx, r: Row, patch: Partial<Row>): Result<void> {
  const res = tx.update(purchaseReceipts).set({ ...patch, version: r.version + 1 })
    .where(and(eq(purchaseReceipts.id, r.id), eq(purchaseReceipts.version, r.version))).run();
  return res.changes === 0 ? err('STALE_VERSION', STALE) : ok(undefined);
}

function loadDraft(tx: Tx, id: number, version: number, verb: string): Result<Row> {
  const r = tx.select().from(purchaseReceipts).where(eq(purchaseReceipts.id, id)).get();
  if (!r) return err('NOT_FOUND', NOT_FOUND);
  if (r.status !== 'DRAFT') return wrongStatus(r, verb);
  if (r.version !== version) return err('STALE_VERSION', STALE);
  return ok(r);
}

export function updateReceipt(
  db: Db, input: { id: number; version: number } & Partial<ReceiptInput>, _ctx: Ctx,
): Result<void> {
  const p = parse(input);
  if (!p.ok) return p;
  const v = p.value;
  return runCommand(db, (tx) => {
    const r = loadDraft(tx, input.id, input.version, 'changed');
    if (!r.ok) return r;
    const checked = checkLines(tx, v.lines, true, v.receivedDate);
    if (!checked.ok) return checked;
    const saved = save(tx, r.value, {
      supplier: v.supplier, supplierRef: v.supplierRef, receivedDate: v.receivedDate, note: v.note,
    });
    if (!saved.ok) return saved;
    tx.delete(receiptLines).where(eq(receiptLines.receiptId, r.value.id)).run();
    insertLines(tx, r.value.id, v.lines);
    return ok(undefined);
  });
}

/**
 * Post a draft: book its lines as stock. With `holdForInspection`, every lot it brings in is put on
 * hold until someone releases it after incoming inspection (ISO 13485 §7.4.3, ADR-29). A lot left
 * blank on an item that needs one (lot numbers, expiry, or held) and serial numbers left blank are
 * made up here (ADR-48) and saved on the receipt line.
 */
export function postReceipt(
  db: Db, input: { id: number; version: number; holdForInspection?: boolean }, ctx: Ctx,
): Result<void> {
  return runCommand(db, (tx) => {
    const r = loadDraft(tx, input.id, input.version, 'posted');
    if (!r.ok) return r;
    const lines = tx.select().from(receiptLines).where(eq(receiptLines.receiptId, r.value.id))
      .orderBy(receiptLines.id).all();
    if (lines.length === 0) return err('INVALID_INPUT', 'Add at least one line before posting', 'lines');
    // A lot left blank is made up when the item needs one (lot numbers, expiry, or held lots).
    const given: string[] = [];
    for (const l of lines) {
      const v = getResourcesByIds(tx, [l.resourceId])[0];
      if (!v || l.lot.trim() !== '' || !(v.hasLot || v.hasExpiry || input.holdForInspection)) continue;
      l.lot = newLot(tx, l.resourceId, r.value.receivedDate, given);
      given.push(l.lot);
      tx.update(receiptLines).set({ lot: l.lot }).where(eq(receiptLines.id, l.id)).run();
    }
    // A material may have been given expiry since the draft was saved: the same rule applies.
    const checked = checkLines(tx, lines, false, r.value.receivedDate);
    if (!checked.ok) return checked;
    const units = new Map(listUoms(tx, { includeArchived: true }).map((u) => [u.id, u]));
    const converted: number[] = [];
    for (const l of lines) {
      const view = getResourcesByIds(tx, [l.resourceId])[0];
      // A unit archived since the draft was saved is refused, as Save would; the material's own
      // stock unit stays receivable. A removed conversion is reported by convert() below.
      const unit = units.get(l.uomId);
      if (unit && !unit.active && l.uomId !== view.uomId) {
        return err('INVALID_INPUT', `${view.name} cannot be received in ${unit.code}: that unit is archived`, 'uomId');
      }
      const c = convert(tx, l.quantity, l.uomId, view.uomId, l.resourceId);
      if (!c.ok) return c;
      converted.push(c.value);
      // Serial numbers left blank are made up, one per unit received.
      const q = roundQty(c.value);
      if (view.hasSerial && serialList(l.serials).length === 0 && Number.isInteger(q) && q > 0) {
        const taken = lines.flatMap((x) => (x.resourceId === l.resourceId ? serialList(x.serials) : []));
        l.serials = newSerials(tx, l.resourceId, q, r.value.receivedDate, taken).join('\n');
        tx.update(receiptLines).set({ serials: l.serials }).where(eq(receiptLines.id, l.id)).run();
      }
    }
    const at = ctx.now.toISOString();
    const actor = normaliseActor(ctx.actor);
    const rec = receive(
      tx, lines.map((l, i) => ({ resourceId: l.resourceId, quantity: converted[i], lot: l.lot || null, expiresOn: l.expiresOn, serials: serialList(l.serials) })),
      { receiptId: r.value.id, receiptCode: r.value.code, actor, at },
    );
    if (!rec.ok) return rec;
    lines.forEach((l, i) => {
      tx.update(receiptLines).set({ stockQuantity: converted[i] }).where(eq(receiptLines.id, l.id)).run();
    });
    if (input.holdForInspection) {
      const seen = new Set<string>();
      for (const l of lines) {
        const key = `${l.resourceId}|${l.lot}`;
        if (seen.has(key)) continue;
        seen.add(key);
        // A lot already on hold (an earlier delivery) stays held under its first reason.
        const h = placeHold(tx, { resourceId: l.resourceId, lot: l.lot, reason: `Incoming inspection (${r.value.code})` }, { actor, now: ctx.now });
        if (!h.ok && h.error.code !== 'INVALID_INPUT') return h;
      }
    }
    return save(tx, r.value, { status: 'POSTED', postedAt: at, postedBy: actor });
  });
}

export function cancelReceipt(db: Db, input: { id: number; version: number }, _ctx: Ctx): Result<void> {
  return runCommand(db, (tx) => {
    const r = loadDraft(tx, input.id, input.version, 'cancelled');
    if (!r.ok) return r;
    return save(tx, r.value, { status: 'CANCELLED' });
  });
}

export function isResourceUsed(db: Db | Tx, resourceId: number): boolean {
  return !!db.select({ id: receiptLines.id }).from(receiptLines).where(eq(receiptLines.resourceId, resourceId)).get();
}

export function isUomUsed(db: Db | Tx, uomId: number): boolean {
  return !!db.select({ id: receiptLines.id }).from(receiptLines).where(eq(receiptLines.uomId, uomId)).get();
}
