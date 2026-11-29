import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { freeLabourFor, freeMachineFor, CUSTOMER_ID, seedWorkflow } from '../helpers/fixtures';
import { orders } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { getProductByCode, saveDefinition } from '@/modules/catalog';
import {
  createResource, getFreeLots, getResourceByCode, getResourcesByIds, listLots, updateResource,
} from '@/modules/inventory';
import { createReceipt, getReceiptByCode, postReceipt } from '@/modules/purchasing';
import {
  completeStep, createOrder, getOrderByCode, getOrderRoute, startStep,
} from '@/modules/production';
import { eventsOfType } from '@/modules/traceability';
import { productDefinition, PRODUCTS, type StationCode } from '@/seed/data';

/** Expiry dates on material lots and finished devices (ADR-35). */
const origTz = process.env.TZ;
process.env.TZ = 'Asia/Bangkok';
// 29 Nov 2026, 12:00 Bangkok: "today" for every expiry check below.
const now = new Date('2026-11-29T05:00:00.000Z');
const ctx = { actor: 'Somchai', now };
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now); });
afterAll(() => {
  vi.useRealTimers();
  if (origTz === undefined) delete process.env.TZ; else process.env.TZ = origTz;
});

let db: Db;
let res: Record<string, number>;
let st: Record<StationCode, number>;
let prod: Record<string, number>;

beforeEach(() => {
  db = createTestDb();
  ({ res, st, prod } = seedWorkflow(db));
});

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);
const view = (code: string) => getResourceByCode(db, code)!;
function setExpiry(code: string, hasExpiry: boolean) {
  const r = view(code);
  must(updateResource(db, {
    id: r.id, name: r.name, uomId: r.uomId, description: r.description, lowStockThreshold: r.lowStockThreshold, hasExpiry, version: r.version,
  }, () => false));
}
type Line = { code: string; quantity: number; lot: string; expiresOn?: string | null };
const receiptOf = (lines: Line[], receivedDate = '2026-11-29') => ({
  supplier: 'MedPack Ltd', supplierRef: '', receivedDate, note: '',
  lines: lines.map((l) => ({ resourceId: res[l.code], quantity: l.quantity, uomId: view(l.code).uomId, lot: l.lot, expiresOn: l.expiresOn ?? null })),
});
function receiveNow(lines: Line[], at = now) {
  const id = must(createReceipt(db, receiptOf(lines), { actor: 'Somchai', now: at })).id;
  return postReceipt(db, { id, version: 0 }, { actor: 'Somchai', now: at });
}

describe('materials with an expiry date', () => {
  it('a draft may lack them, but posting needs a lot and an expiry date not before the date received', () => {
    setExpiry('PACK', true);
    const post = (id: number) => postReceipt(db, { id, version: 0 }, ctx);
    const noLot = must(createReceipt(db, receiptOf([{ code: 'PACK', quantity: 5, lot: '', expiresOn: '2027-01-01' }]), ctx)).id;
    expect(fail(post(noLot)))
      .toMatchObject({ code: 'INVALID_INPUT', message: 'Line 1: Sterile packaging kit has an expiry date, so give it a lot', field: 'lot' });
    const noDate = must(createReceipt(db, receiptOf([{ code: 'PACK', quantity: 5, lot: 'PK-1' }]), ctx)).id;
    expect(fail(post(noDate)))
      .toMatchObject({ message: 'Line 1: enter the expiry date of Sterile packaging kit', field: 'expiresOn' });
    expect(view('PACK').onHand).toBe(20);
    expect(fail(createReceipt(db, receiptOf([{ code: 'PACK', quantity: 5, lot: 'PK-1', expiresOn: '2026-11-28' }]), ctx)))
      .toMatchObject({ message: 'Line 1: Sterile packaging kit expires before the date received', field: 'expiresOn' });
    expect(fail(createReceipt(db, receiptOf([{ code: 'PACK', quantity: 5, lot: 'PK-1', expiresOn: '2027-02-30' }]), ctx)).field)
      .toBe('expiresOn');
  });

  it('posting records the lot expiry; a material without expiry drops a stray date', () => {
    setExpiry('PACK', true);
    must(receiveNow([{ code: 'PACK', quantity: 5, lot: 'PK-1', expiresOn: '2027-03-01' }, { code: 'ARGON', quantity: 1, lot: 'AR-9', expiresOn: '2027-01-01' }]));
    const lots = listLots(db);
    expect(lots.find((l) => l.lot === 'PK-1')).toMatchObject({ expiresOn: '2027-03-01', expired: false });
    expect(lots.find((l) => l.lot === 'AR-9')).toMatchObject({ expiresOn: null });
    expect(getReceiptByCode(db, 'PR-0001')!.lines.map((l) => l.expiresOn)).toEqual(['2027-03-01', null]);
  });

  it('a later delivery of the same lot must carry the same date', () => {
    setExpiry('PACK', true);
    must(receiveNow([{ code: 'PACK', quantity: 5, lot: 'PK-1', expiresOn: '2027-03-01' }]));
    expect(fail(receiveNow([{ code: 'PACK', quantity: 5, lot: 'PK-1', expiresOn: '2027-04-01' }]))).toMatchObject({
      code: 'INVALID_INPUT', message: 'Sterile packaging kit lot PK-1 already expires on 2027-03-01 — use that date or another lot',
    });
    must(receiveNow([{ code: 'PACK', quantity: 5, lot: 'PK-1', expiresOn: '2027-03-01' }]));
  });

  it('only materials can have an expiry date', () => {
    const r = fail(createResource(db, { code: 'LATHE', name: 'Lathe', kind: 'MACHINE', uomId: view('CNC').uomId, hasExpiry: true }));
    expect(r).toMatchObject({ message: 'Only materials have an expiry date', field: 'hasExpiry' });
  });
});

describe('use by expiry first, and expired lots are blocked', () => {
  /** PACK: 20 from the fixture (no lot, no date) plus the lots given here. */
  function packLots() {
    setExpiry('PACK', true);
    // Received yesterday so the dates can be in the past by today.
    const id = must(createReceipt(db, receiptOf([
      { code: 'PACK', quantity: 4, lot: 'LATE', expiresOn: '2027-06-01' },
      { code: 'PACK', quantity: 3, lot: 'SOON', expiresOn: '2027-01-15' },
      { code: 'PACK', quantity: 6, lot: 'GONE', expiresOn: '2026-11-28' },
    ], '2026-11-20'), ctx)).id;
    must(postReceipt(db, { id, version: 0 }, ctx));
  }

  it('an expired lot is on hand but not available', () => {
    packLots();
    expect(view('PACK')).toMatchObject({ onHand: 33, expired: 6, available: 27, hasExpiry: true });
    expect(getResourcesByIds(db, [res.PACK])[0].expired).toBe(6);
  });

  it('the lots list and the free lots go soonest expiry first; expired lots are not free', () => {
    packLots();
    expect(listLots(db).filter((l) => l.resourceCode === 'PACK').map((l) => [l.lot, l.expired]))
      .toEqual([['GONE', true], ['SOON', false], ['LATE', false], ['', false]]);
    expect(getFreeLots(db).get(res.PACK)!.map((l) => l.lot)).toEqual(['SOON', 'LATE', '']);
  });

  it('consumption takes the earliest-expiring lot first and never an expired one', () => {
    packLots();
    const id = must(createOrder(db, { customerId: CUSTOMER_ID, productId: prod.CRANIAL, caseRef: '', quantity: 5, priority: 'NORMAL', dueDate: '2026-12-20', acceptShortage: true }, ctx)).id;
    const order = () => db.select().from(orders).where(eq(orders.id, id)).get()!;
    while (order().status === 'ACTIVE') {
      if (order().stage === 'WAITING') must(startStep(db, { orderId: id, version: order().version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx));
      const o = order();
      const actuals = getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
        .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
      must(completeStep(db, { orderId: id, version: o.version, actuals }, ctx));
    }
    // 5 kits: all 3 of SOON, then 2 of LATE; GONE untouched.
    const left = Object.fromEntries(listLots(db).filter((l) => l.resourceCode === 'PACK').map((l) => [l.lot, l.remaining]));
    expect(left).toMatchObject({ SOON: 0, LATE: 2, GONE: 6, '': 20 });
  });

  it('a lot that expires overnight stops being available the next morning', () => {
    packLots();
    expect(view('PACK').available).toBe(27);
    vi.setSystemTime(new Date('2027-01-15T16:59:00.000Z')); // 23:59 on 15 Jan, Bangkok
    expect(view('PACK').available).toBe(27);
    vi.setSystemTime(new Date('2027-01-15T17:00:00.000Z')); // 00:00 on 16 Jan
    expect(view('PACK')).toMatchObject({ expired: 9, available: 24 });
    vi.setSystemTime(now);
  });
});

describe('product shelf life', () => {
  function finish(product: string, at: Date) {
    const c = { actor: 'Nok', now: at };
    const id = must(createOrder(db, { customerId: CUSTOMER_ID, productId: prod[product], caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2026-12-20', acceptShortage: true }, c)).id;
    const order = () => db.select().from(orders).where(eq(orders.id, id)).get()!;
    while (order().status === 'ACTIVE') {
      if (order().stage === 'WAITING') must(startStep(db, { orderId: id, version: order().version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, c));
      const o = order();
      const actuals = getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
        .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
      must(completeStep(db, { orderId: id, version: o.version, actuals }, c));
    }
    return order();
  }

  it('the user example: 6 months, finished on 29 Nov 2026, expires 29 May 2027', () => {
    expect(getProductByCode(db, 'KNEE-GUIDE')!.shelfLife).toEqual({ amount: 6, unit: 'MONTH' });
    const o = finish('KNEE-GUIDE', now);
    expect(o.expiresOn).toBe('2027-05-29');
    expect(eventsOfType(db, o.id, 'FINISHED')[0].payload).toMatchObject({ expiresOn: '2027-05-29' });
    expect(getOrderByCode(db, o.code, now)).toMatchObject({ expiresOn: '2027-05-29', expired: false, shelfLife: { amount: 6, unit: 'MONTH' } });
  });

  it('the order keeps the shelf life it was created with; a product without one gives no date', () => {
    const p = getProductByCode(db, 'CRANIAL')!;
    const def = productDefinition(PRODUCTS.find((x) => x.code === 'CRANIAL')!, res, st);
    must(saveDefinition(db, { id: p.id, revision: p.revision, definition: { ...def, shelfLife: null } }, ctx));
    expect(getProductByCode(db, 'CRANIAL')!.shelfLife).toBeNull();
    expect(finish('CRANIAL', now).expiresOn).toBeNull();
    must(saveDefinition(db, { id: p.id, revision: p.revision + 1, definition: { ...def, shelfLife: { amount: 90, unit: 'DAY' } } }, ctx));
    expect(finish('CRANIAL', now).expiresOn).toBe('2027-02-27');
  });

  it('refuses a shelf life that is not a whole number from 1 to 1000', () => {
    const p = getProductByCode(db, 'CRANIAL')!;
    const def = productDefinition(PRODUCTS.find((x) => x.code === 'CRANIAL')!, res, st);
    for (const amount of [0, 1.5, 1001]) {
      expect(fail(saveDefinition(db, { id: p.id, revision: p.revision, definition: { ...def, shelfLife: { amount, unit: 'MONTH' } } }, ctx)).code)
        .toBe('INVALID_INPUT');
    }
  });
});
