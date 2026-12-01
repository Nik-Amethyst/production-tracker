import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, assertStockReconciles } from '../helpers/db';
import { resources, stockMovements } from '@/shared/db/schema';
import { eq } from 'drizzle-orm';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import {
  createConversion, createResource, deleteConversion, listConversions, updateConversion, createUom, deleteUom, getResourceByCode, listUoms, setResourceActive, setUomActive, listLotHolds,
} from '@/modules/inventory';
import {
  cancelReceipt, createReceipt, getReceiptByCode, isResourceUsed, isUomUsed, listReceipts,
  postReceipt, updateReceipt,
} from '@/modules/purchasing';

let db: Db;
let uom: Record<string, number>;
let res: Record<string, number>;
const ctx = { actor: 'alice', now: new Date('2026-03-10T10:00:00.000Z') };

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const code = <T>(r: Result<T>) => (r.ok ? 'ok' : r.error.code);

const header = { supplier: 'Acme Gas', supplierRef: 'DN-1', receivedDate: '2026-03-09', note: '' };
const line = (r: string, quantity: number, u: string, lot = '') =>
  ({ resourceId: res[r], quantity, uomId: uom[u], lot });

function draft(lines: (ReturnType<typeof line> & { serials?: string })[] = [line('ARGON', 3, 'cyl', 'L1')], extra = {}) {
  return must(createReceipt(db, { ...header, ...extra, lines }, ctx));
}
const detail = (c: string) => getReceiptByCode(db, c)!;

beforeEach(() => {
  db = createTestDb();
  uom = {};
  for (const [c, name, dimension] of [
    ['kg', 'Kilogram', 'MASS'], ['m³', 'Cubic metre', 'VOLUME'], ['cyl', 'Cylinder', 'COUNT'],
    ['kit', 'Kit', 'COUNT'], ['box', 'Box', 'COUNT'], ['pcs', 'Pieces', 'COUNT'],
  ]) uom[c] = must(createUom(db, { code: c, name, dimension }, ctx)).id;
  res = {};
  for (const [c, name, u] of [['ARGON', 'Argon gas', 'm³'], ['PACK', 'Packaging kit', 'kit'], ['TI64', 'Ti powder', 'kg']]) {
    res[c] = must(createResource(db, {
      code: c, name, kind: 'MATERIAL', uomId: uom[u], description: '', lowStockThreshold: 1,
    }, ctx)).id;
  }
  must(createConversion(db, { fromUomId: uom.cyl, toUomId: uom['m³'], factor: 10, resourceId: res.ARGON }, ctx));
  must(createConversion(db, { fromUomId: uom.box, toUomId: uom.kit, factor: 10, resourceId: res.PACK }, ctx));
});

describe('create and codes', () => {
  it('creates drafts with sequential PR- codes, with or without lines', () => {
    expect(draft().code).toBe('PR-0001');
    expect(draft([]).code).toBe('PR-0002');
    const d = detail('PR-0001');
    expect(d).toMatchObject({ status: 'DRAFT', version: 0, supplier: 'Acme Gas', postedAt: null });
    expect(d.lines).toMatchObject([{ materialName: 'Argon gas', unit: 'cyl', stockUnit: 'm³', stockQuantity: null, lot: 'L1' }]);
  });

  it('lists newest first with line count and totals, filterable by status', () => {
    const a = draft();
    draft([line('ARGON', 1, 'cyl'), line('PACK', 2, 'box')]);
    must(postReceipt(db, { id: a.id, version: 0 }, ctx));
    expect(listReceipts(db).map((r) => [r.code, r.status, r.lineCount])).toEqual([
      ['PR-0002', 'DRAFT', 2], ['PR-0001', 'POSTED', 1],
    ]);
    expect(listReceipts(db)[0].totals).toEqual(expect.arrayContaining([
      { unit: 'box', quantity: 2 }, { unit: 'cyl', quantity: 1 },
    ]));
    expect(listReceipts(db, { status: 'POSTED' }).map((r) => r.code)).toEqual(['PR-0001']);
  });
});

describe('posting', () => {
  it('converts 3 cyl of ARGON to +30 m³ and stores stockQuantity', () => {
    const r = draft();
    must(postReceipt(db, { id: r.id, version: 0 }, ctx));
    expect(getResourceByCode(db, 'ARGON')!.onHand).toBe(30);
    const d = detail('PR-0001');
    expect(d).toMatchObject({ status: 'POSTED', version: 1, postedBy: 'alice', postedAt: ctx.now.toISOString() });
    expect(d.lines[0].stockQuantity).toBe(30);
    assertStockReconciles(db);
  });

  it('writes RESTOCK movements carrying the receipt code and lot', () => {
    draft([line('ARGON', 3, 'cyl', 'L1'), line('TI64', 5, 'kg', 'T9')]);
    must(postReceipt(db, { id: 1, version: 0 }, ctx));
    const moves = db.select().from(stockMovements).all();
    expect(moves.map((m) => [m.type, m.receiptCode, m.lot, m.quantity, m.actor])).toEqual([
      ['RESTOCK', 'PR-0001', 'L1', 30, 'alice'], ['RESTOCK', 'PR-0001', 'T9', 5, 'alice'],
    ]);
    expect(moves.every((m) => m.receiptId === 1)).toBe(true);
  });

  it('is immutable afterwards: update, post and cancel give WRONG_STATUS', () => {
    const r = draft();
    must(postReceipt(db, { id: r.id, version: 0 }, ctx));
    expect(code(updateReceipt(db, { id: r.id, version: 1, ...header, lines: [] }, ctx))).toBe('WRONG_STATUS');
    expect(code(postReceipt(db, { id: r.id, version: 1 }, ctx))).toBe('WRONG_STATUS');
    expect(code(cancelReceipt(db, { id: r.id, version: 1 }, ctx))).toBe('WRONG_STATUS');
    expect(getResourceByCode(db, 'ARGON')!.onHand).toBe(30);
  });

  it('rejects the whole post when one line has no conversion, leaving nothing changed', () => {
    const conv = must(createConversion(db, { fromUomId: uom.box, toUomId: uom.kg, factor: 5, resourceId: res.TI64 }, ctx));
    const r = draft([line('ARGON', 3, 'cyl'), line('TI64', 5, 'box')]);
    must(deleteConversion(db, { id: conv.id }));
    const out = postReceipt(db, { id: r.id, version: 0 }, ctx);
    expect(!out.ok && out.error).toMatchObject({
      code: 'NO_CONVERSION', message: 'No conversion from box to kg for Ti powder',
    });
    expect(getResourceByCode(db, 'ARGON')!.onHand).toBe(0);
    expect(db.select().from(stockMovements).all()).toHaveLength(0);
    expect(detail('PR-0001')).toMatchObject({ status: 'DRAFT', version: 0 });
    expect(detail('PR-0001').lines.every((l) => l.stockQuantity === null)).toBe(true);
  });

  it('rejects posting with 0 lines', () => {
    const r = draft([]);
    expect(code(postReceipt(db, { id: r.id, version: 0 }, ctx))).toBe('INVALID_INPUT');
    expect(detail('PR-0001').status).toBe('DRAFT');
  });

  it('rejects an archived material at post, and at create', () => {
    const r = draft();
    must(setResourceActive(db, { id: res.ARGON, active: false }));
    const out = postReceipt(db, { id: r.id, version: 0 }, ctx);
    expect(!out.ok && out.error.code).toBe('NOT_ACTIVE');
    expect(getResourceByCode(db, 'ARGON')!.onHand).toBe(0);
    expect(code(createReceipt(db, { ...header, lines: [line('ARGON', 1, 'cyl')] }, ctx))).toBe('NOT_ACTIVE');
  });

  it('rejects an unknown, archived or non-convertible unit on create and update (field uomId)', () => {
    const bad = (uomId: number) => createReceipt(db, { ...header, lines: [{ ...line('ARGON', 1, 'cyl'), uomId }] }, ctx);
    for (const out of [bad(9999), bad(uom.kg)]) {
      expect(!out.ok && out.error).toMatchObject({ code: 'INVALID_INPUT', field: 'uomId' });
    }
    must(setUomActive(db, { id: uom.cyl, active: false }));
    const archived = bad(uom.cyl);
    expect(!archived.ok && archived.error).toMatchObject({ code: 'INVALID_INPUT', field: 'uomId' });
    must(setUomActive(db, { id: uom.cyl, active: true }));
    const r = draft();
    const out = updateReceipt(db, { id: r.id, version: 0, ...header, lines: [{ ...line('ARGON', 1, 'cyl'), uomId: 9999 }] }, ctx);
    expect(!out.ok && out.error).toMatchObject({ code: 'INVALID_INPUT', field: 'uomId' });
    expect(detail(r.code).version).toBe(0);
  });

  it('refuses to post a draft whose unit was archived after it was saved, changing nothing', () => {
    const r = draft([line('PACK', 2, 'box')]);
    must(setUomActive(db, { id: uom.box, active: false }));
    const out = postReceipt(db, { id: r.id, version: 0 }, ctx);
    expect(!out.ok && out.error).toMatchObject({
      code: 'INVALID_INPUT', field: 'uomId', message: 'Packaging kit cannot be received in box: that unit is archived',
    });
    expect(detail(r.code)).toMatchObject({ status: 'DRAFT', version: 0 });
    expect(getResourceByCode(db, 'PACK')!.onHand).toBe(0);
    // Restoring the unit lets the same draft post.
    must(setUomActive(db, { id: uom.box, active: true }));
    must(postReceipt(db, { id: r.id, version: 0 }, ctx));
    expect(getResourceByCode(db, 'PACK')!.onHand).toBe(20);
    assertStockReconciles(db);
  });

  it('still allows receiving in the material\'s own stock unit after that unit is archived', () => {
    must(setUomActive(db, { id: uom.kg, active: false }));
    const r = draft([line('TI64', 2, 'kg')]);
    must(postReceipt(db, { id: r.id, version: 0 }, ctx));
    expect(getResourceByCode(db, 'TI64')!.onHand).toBe(2);
    // Another archived unit (not the stock unit) is still refused.
    must(setUomActive(db, { id: uom.cyl, active: false }));
    const out = createReceipt(db, { ...header, lines: [line('ARGON', 1, 'cyl')] }, ctx);
    expect(!out.ok && out.error.field).toBe('uomId');
  });

  it('rounds through roundQty', () => {
    const r = draft([line('PACK', 0.1234, 'box')]);
    must(postReceipt(db, { id: r.id, version: 0 }, ctx));
    expect(getResourceByCode(db, 'PACK')!.onHand).toBe(1.23);
  });
});

describe('update and cancel', () => {
  it('replaces header and all lines of a draft and bumps the version', () => {
    const r = draft();
    must(updateReceipt(db, {
      id: r.id, version: 0, ...header, supplier: 'Other', lines: [line('PACK', 2, 'box', 'P1'), line('TI64', 1, 'kg')],
    }, ctx));
    const d = detail('PR-0001');
    expect(d).toMatchObject({ supplier: 'Other', version: 1 });
    expect(d.lines.map((l) => l.materialCode)).toEqual(['PACK', 'TI64']);
  });

  it('cancels a draft, with no stock change', () => {
    const r = draft();
    must(cancelReceipt(db, { id: r.id, version: 0 }, ctx));
    expect(detail('PR-0001').status).toBe('CANCELLED');
    expect(code(postReceipt(db, { id: r.id, version: 1 }, ctx))).toBe('WRONG_STATUS');
    expect(db.select().from(stockMovements).all()).toHaveLength(0);
  });

  it('reports a missing receipt as NOT_FOUND', () => {
    expect(code(postReceipt(db, { id: 99, version: 0 }, ctx))).toBe('NOT_FOUND');
  });
});

describe('versions', () => {
  const STALE = 'This receipt changed — refreshed.';
  it('a stale version on update or post gives STALE_VERSION with the exact copy', () => {
    const r = draft();
    must(updateReceipt(db, { id: r.id, version: 0, ...header, lines: [line('ARGON', 1, 'cyl')] }, ctx));
    const u = updateReceipt(db, { id: r.id, version: 0, ...header, lines: [] }, ctx);
    expect(!u.ok && u.error).toMatchObject({ code: 'STALE_VERSION', message: STALE });
    const p = postReceipt(db, { id: r.id, version: 0 }, ctx);
    expect(!p.ok && p.error).toMatchObject({ code: 'STALE_VERSION', message: STALE });
    expect(code(cancelReceipt(db, { id: r.id, version: 0 }, ctx))).toBe('STALE_VERSION');
    expect(detail('PR-0001').lines).toHaveLength(1);
  });
});

describe('validation', () => {
  const field = (r: Result<unknown>) => (r.ok ? 'ok' : `${r.error.code}:${r.error.field}`);
  const make = (over: object) => createReceipt(db, { ...header, lines: [], ...over }, ctx);

  it('receivedDate must be a calendar date', () => {
    for (const d of ['2026-02-30', '2026-13-01', 'yesterday', '2026-3-9', '']) {
      expect(field(make({ receivedDate: d }))).toBe('INVALID_INPUT:receivedDate');
    }
    expect(code(make({ receivedDate: '2028-02-29' }))).toBe('ok');
  });

  it('quantity must be > 0 and at most MAX_QTY', () => {
    for (const q of [0, -1, 0.0004, NaN, Infinity, 1_000_001]) {
      expect(field(make({ lines: [line('ARGON', q, 'cyl')] }))).toBe('INVALID_INPUT:quantity');
    }
    expect(code(make({ lines: [line('ARGON', 1_000_000, 'cyl')] }))).toBe('ok');
  });

  it('supplier must be 1-80 characters; reference, lot and note are bounded', () => {
    expect(field(make({ supplier: '   ' }))).toBe('INVALID_INPUT:supplier');
    expect(field(make({ supplier: 'x'.repeat(81) }))).toBe('INVALID_INPUT:supplier');
    expect(code(make({ supplier: 'x'.repeat(80) }))).toBe('ok');
    expect(field(make({ supplierRef: 'x'.repeat(41) }))).toBe('INVALID_INPUT:supplierRef');
    expect(field(make({ lines: [line('ARGON', 1, 'cyl', 'x'.repeat(41))] }))).toBe('INVALID_INPUT:lot');
    expect(field(make({ note: 'x'.repeat(501) }))).toBe('INVALID_INPUT:note');
  });

  it('rejects unknown and non-material resources', () => {
    expect(code(make({ lines: [{ resourceId: 999, quantity: 1, uomId: uom.kg, lot: '' }] }))).toBe('NOT_FOUND');
    const tech = must(createResource(db, {
      code: 'CNC', name: 'CNC', kind: 'MACHINE', uomId: uom.pcs, description: '', lowStockThreshold: null,
    }, ctx)).id;
    expect(code(make({ lines: [{ resourceId: tech, quantity: 1, uomId: uom.pcs, lot: '' }] }))).toBe('INVALID_INPUT');
  });
});

describe('usage checks', () => {
  it('isResourceUsed and isUomUsed follow receipt lines, drafts included', () => {
    expect(isResourceUsed(db, res.ARGON)).toBe(false);
    expect(isUomUsed(db, uom.cyl)).toBe(false);
    draft();
    expect(isResourceUsed(db, res.ARGON)).toBe(true);
    expect(isResourceUsed(db, res.PACK)).toBe(false);
    expect(isUomUsed(db, uom.cyl)).toBe(true);
    expect(isUomUsed(db, uom.box)).toBe(false);
  });

  it('deleteUom, composed with isUomUsed, refuses a unit a receipt line uses', () => {
    draft(); // a draft ARGON line in cyl
    const inUse = (id: number) => isUomUsed(db, id);
    const r = deleteUom(db, { id: uom.cyl }, inUse);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('IN_USE');
      expect(r.error.message).toBe('cyl is in use — archive it instead.');
    }
    expect(listUoms(db, { includeArchived: true }).some((u) => u.id === uom.cyl)).toBe(true);
  });
});

describe('a conversion changed after posting', () => {
  it('leaves posted stock and the posted line as they were; the next post uses the new factor', () => {
    must(postReceipt(db, { id: draft().id, version: 0 }, ctx));
    const c = listConversions(db).find((x) => x.resourceId === res.ARGON)!;
    must(updateConversion(db, { id: c.id, factor: 9 }, ctx));
    expect(detail('PR-0001').lines[0].stockQuantity).toBe(30);
    expect(getResourceByCode(db, 'ARGON')!.onHand).toBe(30);
    must(postReceipt(db, { id: draft().id, version: 0 }, ctx));
    expect(detail('PR-0002').lines[0].stockQuantity).toBe(27);
    expect(getResourceByCode(db, 'ARGON')!.onHand).toBe(57);
    assertStockReconciles(db);
  });
});

describe('posting edge cases', () => {
  it('refuses an update whose body is invalid without touching the draft', () => {
    const r = draft();
    const bad = updateReceipt(db, { id: r.id, version: 0, ...header, supplier: '', lines: [line('ARGON', 3, 'cyl')] }, ctx);
    expect(!bad.ok && bad.error).toMatchObject({ code: 'INVALID_INPUT', field: 'supplier' });
    expect(detail('PR-0001')).toMatchObject({ supplier: 'Acme Gas', version: 0 });
  });

  it('getReceiptByCode returns null for an unknown code', () => {
    expect(getReceiptByCode(db, 'PR-9999')).toBeNull();
  });
});

describe('hold for incoming inspection (ADR-29)', () => {
  it('posts the stock and holds each lot it brought in, once per lot', () => {
    const d = draft([line('ARGON', 1, 'cyl', 'L1'), line('ARGON', 2, 'cyl', 'L1'), line('PACK', 1, 'box', 'P1')]);
    expect(code(postReceipt(db, { id: d.id, version: 0, holdForInspection: true }, ctx))).toBe('ok');
    expect(getResourceByCode(db, 'ARGON')).toMatchObject({ onHand: 30, held: 30, available: 0 });
    expect(getResourceByCode(db, 'PACK')).toMatchObject({ onHand: 10, held: 10, available: 0 });
    expect(listLotHolds(db).map((h) => [h.lot, h.reason, h.heldBy]).sort()).toEqual([
      ['L1', 'Incoming inspection (PR-0001)', 'alice'], ['P1', 'Incoming inspection (PR-0001)', 'alice'],
    ]);
    assertStockReconciles(db);
  });

  it('gives a line without a lot a new one and holds it', () => {
    const d = draft([line('ARGON', 1, 'cyl', 'L1'), line('PACK', 1, 'box', '')]);
    must(postReceipt(db, { id: d.id, version: 0, holdForInspection: true }, ctx));
    expect(detail('PR-0001').lines.map((l) => l.lot)).toEqual(['L1', 'LOT-PACK-260309-01']);
    expect(listLotHolds(db).map((h) => h.lot).sort()).toEqual(['L1', 'LOT-PACK-260309-01']);
  });

  it('a lot already on hold stays held under its first reason', () => {
    const a = draft([line('ARGON', 1, 'cyl', 'L1')]);
    must(postReceipt(db, { id: a.id, version: 0, holdForInspection: true }, ctx));
    const b = draft([line('ARGON', 1, 'cyl', 'L1')]);
    expect(code(postReceipt(db, { id: b.id, version: 0, holdForInspection: true }, ctx))).toBe('ok');
    expect(listLotHolds(db).map((h) => h.reason)).toEqual(['Incoming inspection (PR-0001)']);
    expect(getResourceByCode(db, 'ARGON')).toMatchObject({ held: 20, available: 0 });
  });

  it('without the option nothing is held', () => {
    const d = draft();
    must(postReceipt(db, { id: d.id, version: 0 }, ctx));
    expect(listLotHolds(db)).toEqual([]);
  });
});

describe('lot and serial numbers made up when left blank', () => {
  const flags = (c: string, f: { hasLot?: boolean; hasSerial?: boolean }) =>
    db.update(resources).set(f).where(eq(resources.id, res[c])).run();
  const post = (d: { id: number }) => must(postReceipt(db, { id: d.id, version: 0 }, ctx));

  it('a blank lot on an item with lot numbers gets the next lot of the day received; one typed in is kept', () => {
    flags('PACK', { hasLot: true });
    post(draft([line('PACK', 1, 'kit'), line('PACK', 2, 'kit', 'SUP-9'), line('PACK', 3, 'kit')]));
    expect(detail('PR-0001').lines.map((l) => l.lot)).toEqual(['LOT-PACK-260309-01', 'SUP-9', 'LOT-PACK-260309-02']);
    post(draft([line('PACK', 1, 'kit')]));
    expect(detail('PR-0002').lines[0].lot).toBe('LOT-PACK-260309-03');
    assertStockReconciles(db);
  });

  it('an item without lot numbers keeps a blank lot', () => {
    post(draft([line('ARGON', 1, 'cyl')]));
    expect(detail('PR-0001').lines[0].lot).toBe('');
  });

  it('blank serial numbers are made up, one per unit in the stock unit, continuing from the last', () => {
    flags('PACK', { hasLot: true, hasSerial: true });
    post(draft([line('PACK', 1, 'box')]));
    const first = detail('PR-0001').lines[0].serials.split('\n');
    expect(first).toHaveLength(10);
    expect([first[0], first[9]]).toEqual(['SN-PACK-260309-001', 'SN-PACK-260309-010']);
    post(draft([line('PACK', 2, 'kit')]));
    expect(detail('PR-0002').lines[0].serials.split('\n')).toEqual(['SN-PACK-260309-011', 'SN-PACK-260309-012']);
    expect(getResourceByCode(db, 'PACK')).toMatchObject({ onHand: 12 });
  });

  it('serial numbers typed in are used as they are', () => {
    flags('PACK', { hasLot: true, hasSerial: true });
    post(draft([{ ...line('PACK', 2, 'kit', 'L1'), serials: 'A-1\nA-2' }]));
    expect(detail('PR-0001').lines[0].serials).toBe('A-1\nA-2');
  });
});
