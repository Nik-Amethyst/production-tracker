import { desc, eq } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import { roundQty } from '@/shared/qty';
import { getResourcesByIds, listUoms } from '@/modules/inventory';
import { purchaseReceipts, receiptLines } from './schema';
import type { ReceiptStatus } from './service';

export type ReceiptSummary = {
  id: number; code: string; supplier: string; supplierRef: string; receivedDate: string;
  status: ReceiptStatus; createdAt: string; postedAt: string | null;
  lineCount: number;
  /** Line quantities summed per unit as entered, e.g. [{ unit: 'cyl', quantity: 3 }]. */
  totals: { unit: string; quantity: number }[];
};

export type ReceiptLineView = {
  id: number; resourceId: number; materialName: string; materialCode: string; quantity: number;
  uomId: number; unit: string; lot: string; stockQuantity: number | null; stockUnit: string;
  /** ADR-35: the line's expiry date, and whether its material takes one. */
  expiresOn: string | null; hasExpiry: boolean;
  /** ADR-47: the serials received on this line, one per line of text. */
  serials: string;
};

export type ReceiptDetail = Omit<ReceiptSummary, 'lineCount' | 'totals'> & {
  note: string; version: number; postedBy: string | null; lines: ReceiptLineView[];
};

export function listReceipts(db: Db, opts: { status?: ReceiptStatus } = {}): ReceiptSummary[] {
  const rows = db.select().from(purchaseReceipts)
    .where(opts.status ? eq(purchaseReceipts.status, opts.status) : undefined)
    .orderBy(desc(purchaseReceipts.id)).all();
  const lines = db.select().from(receiptLines).all();
  const unit = new Map(listUoms(db, { includeArchived: true }).map((u) => [u.id, u.code]));
  return rows.map((r) => {
    const mine = lines.filter((l) => l.receiptId === r.id);
    const totals = new Map<string, number>();
    for (const l of mine) {
      const u = unit.get(l.uomId) ?? String(l.uomId);
      totals.set(u, roundQty((totals.get(u) ?? 0) + l.quantity));
    }
    return {
      id: r.id, code: r.code, supplier: r.supplier, supplierRef: r.supplierRef, receivedDate: r.receivedDate,
      status: r.status as ReceiptStatus, createdAt: r.createdAt, postedAt: r.postedAt,
      lineCount: mine.length, totals: [...totals].map(([u, quantity]) => ({ unit: u, quantity })),
    };
  });
}

export function getReceiptByCode(db: Db, code: string): ReceiptDetail | null {
  const r = db.select().from(purchaseReceipts).where(eq(purchaseReceipts.code, code)).get();
  if (!r) return null;
  const rows = db.select().from(receiptLines).where(eq(receiptLines.receiptId, r.id))
    .orderBy(receiptLines.id).all();
  const views = getResourcesByIds(db, rows.map((l) => l.resourceId));
  const unit = new Map(listUoms(db, { includeArchived: true }).map((u) => [u.id, u.code]));
  return {
    id: r.id, code: r.code, supplier: r.supplier, supplierRef: r.supplierRef, receivedDate: r.receivedDate,
    status: r.status as ReceiptStatus, createdAt: r.createdAt, postedAt: r.postedAt, note: r.note,
    version: r.version, postedBy: r.postedBy,
    lines: rows.map((l) => {
      const v = views.find((x) => x.id === l.resourceId);
      return {
        id: l.id, resourceId: l.resourceId, materialName: v?.name ?? String(l.resourceId),
        materialCode: v?.code ?? '', quantity: l.quantity, uomId: l.uomId,
        unit: unit.get(l.uomId) ?? String(l.uomId), lot: l.lot, stockQuantity: l.stockQuantity,
        stockUnit: v?.unit ?? '', expiresOn: l.expiresOn, hasExpiry: v?.hasExpiry ?? false, serials: l.serials,
      };
    }),
  };
}
