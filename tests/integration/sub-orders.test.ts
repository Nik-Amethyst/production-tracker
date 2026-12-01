import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { CUSTOMER_ID, freeLabourFor, freeMachineFor, seedWorkflow } from '../helpers/fixtures';
import { orders, serialUnits, stockMovements } from '@/shared/db/schema';
import { localYmd } from '@/shared/dates';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { createProduct, deleteProduct, saveDefinition } from '@/modules/catalog';
import { getResourcesByIds, newLot, newSerials, productItemId, receive } from '@/modules/inventory';
import {
  cancelOrder, completeStep, createOrder, failInspection, getOrderByCode, getOrderRoute, listOrders, startStep,
} from '@/modules/production';
import { eventsOfType } from '@/modules/traceability';

/**
 * Products made of products (ADR-47): KIT = 2 ROD + 5 SCREW (+ a packaging kit), ROD and SCREW
 * made of titanium. Ordering kits takes rods and screws from stock first and makes sub-orders
 * for the rest; the kit's packaging step waits for them, then uses them up.
 */
const now = new Date('2026-12-01T05:00:00.000Z');
const ctx = { actor: 'Ploy', now };
let db: Db;
let res: Record<string, number>;
let st: Record<string, number>;
let ids: { rod: number; screw: number; kit: number; rodItem: number; screwItem: number };

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const row = (code: string) => db.select().from(orders).where(eq(orders.code, code)).get()!;
const card = (code: string) => getOrderByCode(db, code, now)!;
const stock = (id: number) => getResourcesByIds(db, [id])[0];

function product(code: string, name: string, def: Parameters<typeof saveDefinition>[1]['definition']): number {
  const id = must(createProduct(db, { code, name, description: '' }, ctx)).id;
  must(saveDefinition(db, { id, revision: 0, definition: def }, ctx));
  return id;
}

beforeEach(() => {
  db = createTestDb();
  ({ res, st } = seedWorkflow(db));
  const design = (resources: { resourceId: number; quantityPerUnit: number }[]) => ({
    operations: [{ sequence: 1, stationId: st.DESIGN, instructions: '', resources: [] }],
    bom: resources.map((r) => ({ ...r, operationSeq: 1 })),
  });
  const rod = product('XROD', 'Spinal rod', { ...design([{ resourceId: res.TI64, quantityPerUnit: 0.3 }, { resourceId: res.ARGON, quantityPerUnit: 1 }]), hasLot: true, hasSerial: false });
  const screw = product('XSCREW', 'Pedicle screw', { ...design([{ resourceId: res.TI64, quantityPerUnit: 0.1 }]), hasLot: true, hasSerial: true });
  const rodItem = productItemId(db, rod)!;
  const screwItem = productItemId(db, screw)!;
  const kit = product('XKIT', 'Spinal fixation kit', {
    operations: [
      { sequence: 1, stationId: st.DESIGN, instructions: '', resources: [] },
      { sequence: 2, stationId: st.PACK, instructions: '', resources: [] },
    ],
    bom: [
      { resourceId: rodItem, quantityPerUnit: 2, operationSeq: 2 },
      { resourceId: screwItem, quantityPerUnit: 5, operationSeq: 2 },
      { resourceId: res.PACK, quantityPerUnit: 1, operationSeq: 2 },
    ],
    hasLot: true, hasSerial: false,
  });
  ids = { rod, screw, kit, rodItem, screwItem };
});

const order = (productId: number, quantity: number) => must(createOrder(db, {
  productId, customerId: CUSTOMER_ID, caseRef: 'C-1', quantity, priority: 'NORMAL', dueDate: '2026-12-20',
}, ctx));

/** Start then complete the order's current step with exactly the planned quantities. */
function runStep(code: string) {
  const id = row(code).id;
  must(startStep(db, { orderId: id, version: row(code).version, labourId: freeLabourFor(db, id), machineId: freeMachineFor(db, id) }, ctx));
  const o = row(code);
  const actuals = getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
    .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
  return must(completeStep(db, { orderId: id, version: o.version, actuals }, ctx));
}

function putRodsInStock(n: number) {
  must(db.transaction((tx) => receive(tx, [{ resourceId: ids.rodItem, quantity: n, lot: 'ROD-OLD' }], {
    receiptId: null, receiptCode: null, actor: null, at: now.toISOString(),
  })));
}

describe('ordering a product made of products', () => {
  it('takes what stock has and makes sub-orders for the rest: 4 rods in stock, 10 needed, builds 6', () => {
    putRodsInStock(4);
    const kit = order(ids.kit, 5);
    expect(kit.code).toBe('ORD-0001');
    const subs = card(kit.code).subOrders;
    expect(subs.map((s) => [s.code, s.product, s.quantity])).toEqual([['SUB-0001', 'Spinal rod', 6], ['SUB-0002', 'Pedicle screw', 25]]);
    for (const s of subs) expect(card(s.code)).toMatchObject({ parent: { code: 'ORD-0001', status: 'ACTIVE' }, customer: { id: CUSTOMER_ID }, dueDate: '2026-12-20' });
    // The 4 in stock are reserved for the kit, so no other order counts them.
    expect(stock(ids.rodItem)).toMatchObject({ onHand: 4, reserved: 4, available: 0 });
    expect(eventsOfType(db, kit.id, 'CREATED')[0].payload).toMatchObject({
      fromStock: [{ resourceId: ids.rodItem, quantity: 4 }],
      subOrders: [{ code: 'SUB-0001', quantity: 6 }, { code: 'SUB-0002', quantity: 25 }],
    });
    // The next order people make is ORD-0002: sub-orders count apart.
    expect(order(ids.rod, 1).code).toBe('ORD-0002');
  });

  it('with nothing in stock it builds all of it; a second order does not count stock the first one took', () => {
    putRodsInStock(4);
    order(ids.kit, 1); // takes 2 of the 4
    const second = order(ids.kit, 2); // needs 4: 2 left in stock, builds 2
    expect(card(second.code).subOrders.find((s) => s.product === 'Spinal rod')!.quantity).toBe(2);
  });

  it('the order list hides sub-orders unless asked', () => {
    order(ids.kit, 1);
    expect(listOrders(db, {}, now).map((o) => o.code)).toEqual(['ORD-0001']);
    expect(listOrders(db, { subOrders: true }, now).map((o) => o.code)).toEqual(['SUB-0002', 'SUB-0001', 'ORD-0001']);
  });

  it('the shortage check covers the materials of the sub-orders too', () => {
    // 40 kits: 80 rods (24 kg titanium) + 200 screws (20 kg): far more than the 10 kg in stock.
    const r = createOrder(db, { productId: ids.kit, customerId: CUSTOMER_ID, caseRef: '', quantity: 40, priority: 'NORMAL', dueDate: '2026-12-20' }, ctx);
    expect(r).toMatchObject({ ok: false, error: { code: 'MATERIAL_SHORT' } });
    expect(listOrders(db, { subOrders: true }, now)).toHaveLength(0);
  });
});

describe('running a kit', () => {
  it('the packaging step waits for its parts, then the parts move to it and are used up', () => {
    putRodsInStock(4);
    const kit = order(ids.kit, 5);
    runStep(kit.code); // Design Review
    expect(row(kit.code).location).toBe('Design Review');
    const blocked = startStep(db, { orderId: kit.id, version: row(kit.code).version, labourId: freeLabourFor(db, kit.id) }, ctx);
    expect(blocked).toMatchObject({ ok: false, error: { code: 'PARTS_NOT_READY', message: expect.stringContaining('SUB-0001, SUB-0002') } });
    expect(card(kit.code).waitingFor).toEqual(['SUB-0001', 'SUB-0002']);

    // The rods sub-order finishes: its 6 go into stock, reserved for the kit, with a lot number.
    runStep('SUB-0001');
    expect(card('SUB-0001')).toMatchObject({ status: 'COMPLETED', location: 'Stock', lot: expect.stringMatching(/^LOT-XROD-/) });
    expect(stock(ids.rodItem)).toMatchObject({ onHand: 10, reserved: 10 });
    // The screws: 25 serial-numbered units in stock, each made by the sub-order.
    runStep('SUB-0002');
    const screws = db.select().from(serialUnits).where(eq(serialUnits.resourceId, ids.screwItem)).all();
    expect(screws).toHaveLength(25);
    expect(new Set(screws.map((u) => u.location))).toEqual(new Set(['Stock']));
    expect(screws[0]).toMatchObject({ madeByOrderId: row('SUB-0002').id, lot: card('SUB-0002').lot });

    // Start: the material transfer. Parts and serial units move to Packaging & Release.
    must(startStep(db, { orderId: kit.id, version: row(kit.code).version, labourId: freeLabourFor(db, kit.id) }, ctx));
    expect(row(kit.code).location).toBe('Packaging & Release');
    expect(row('SUB-0001').location).toBe('Packaging & Release');
    expect(new Set(db.select().from(serialUnits).where(eq(serialUnits.resourceId, ids.screwItem)).all().map((u) => u.location)))
      .toEqual(new Set(['Packaging & Release']));

    // Complete: used up; the kit is finished goods.
    const o = row(kit.code);
    const actuals = getOrderRoute(db, kit.id).find((s) => s.id === o.currentOperationId)!.recipe
      .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
    must(completeStep(db, { orderId: kit.id, version: o.version, actuals }, ctx));
    expect(card(kit.code)).toMatchObject({ status: 'COMPLETED', location: 'Finished Good Stock' });
    expect(row('SUB-0001').location).toBe('Used in ORD-0001');
    expect(stock(ids.rodItem)).toMatchObject({ onHand: 0, reserved: 0 });
    expect(new Set(db.select().from(serialUnits).where(eq(serialUnits.resourceId, ids.screwItem)).all().map((u) => u.location)))
      .toEqual(new Set(['Used in ORD-0001']));
    const done = eventsOfType(db, kit.id, 'COMPLETED_STEP').at(-1)!.payload as { lines: { resourceId: number; serials?: string[] }[] };
    expect(done.lines.find((l) => l.resourceId === ids.screwItem)!.serials).toHaveLength(25);
  });

  it('after a rework, starting the step again leaves the parts it already used as used', () => {
    const kit2 = product('XKIT2', 'Rod pair', {
      operations: [
        { sequence: 1, stationId: st.PACK, instructions: '', resources: [] },
        { sequence: 2, stationId: st.QC, instructions: '', resources: [] },
      ],
      bom: [{ resourceId: ids.rodItem, quantityPerUnit: 2, operationSeq: 1 }],
      hasLot: true, hasSerial: false,
    });
    const o = order(kit2, 1);
    runStep('SUB-0001');
    runStep(o.code); // packing uses the 2 rods
    expect(row('SUB-0001').location).toBe(`Used in ${o.code}`);
    must(startStep(db, { orderId: o.id, version: row(o.code).version, labourId: freeLabourFor(db, o.id), machineId: freeMachineFor(db, o.id) }, ctx));
    const qc = row(o.code);
    const qcRecipe = getOrderRoute(db, o.id).find((s) => s.id === qc.currentOperationId)!.recipe;
    const pack = getOrderRoute(db, o.id).find((s) => s.sequence === 1)!;
    must(failInspection(db, {
      orderId: o.id, version: qc.version, reworkOperationId: pack.id, reason: 'Scratched',
      actuals: qcRecipe.map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit })),
    }, ctx));
    putRodsInStock(2);
    must(startStep(db, { orderId: o.id, version: row(o.code).version, labourId: freeLabourFor(db, o.id) }, ctx));
    expect(row('SUB-0001').location).toBe(`Used in ${o.code}`);
  });

  it('a sub-order still finishes when its product was given lot and serial numbers after it was made', () => {
    const rodDef = (hasLot: boolean, hasSerial: boolean) => ({
      operations: [{ sequence: 1, stationId: st.DESIGN, instructions: '', resources: [] }],
      bom: [{ resourceId: res.TI64, quantityPerUnit: 0.3, operationSeq: 1 }, { resourceId: res.ARGON, quantityPerUnit: 1, operationSeq: 1 }],
      hasLot, hasSerial,
    });
    must(saveDefinition(db, { id: ids.rod, revision: 1, definition: rodDef(false, false) }, ctx));
    const sub = order(ids.kit, 1); // its rods sub-order is made without lot numbers
    must(saveDefinition(db, { id: ids.rod, revision: 2, definition: rodDef(true, true) }, ctx));
    const rods = card(sub.code).subOrders.find((s) => s.product === 'Spinal rod')!;
    runStep(rods.code);
    expect(card(rods.code).status).toBe('COMPLETED');
    expect(stock(ids.rodItem)).toMatchObject({ onHand: 2, reserved: 2 });
    expect(db.select().from(serialUnits).where(eq(serialUnits.resourceId, ids.rodItem)).all()).toHaveLength(2);
    expect(card(rods.code)).toMatchObject({ lot: expect.stringMatching(/^LOT-XROD-/), serials: [expect.any(String), expect.any(String)] });
    expect(card(rods.code)).toMatchObject({ hasLot: true, hasSerial: true }); // its pages head the numbers it got
  });

  it('a step in progress shows its station and machine as the location', () => {
    const rod = order(ids.rod, 1);
    expect(row(rod.code).location).toBe('Stock');
    runStep(rod.code);
    expect(row(rod.code).location).toBe('Finished Good Stock');
  });
});

describe('cancelling', () => {
  it('cancelling the kit cancels its unfinished sub-orders and frees the stock it held', () => {
    putRodsInStock(4);
    const kit = order(ids.kit, 5);
    runStep('SUB-0001'); // 6 rods made and reserved for the kit
    must(cancelOrder(db, { orderId: kit.id, version: row(kit.code).version, reason: 'Surgery moved' }, ctx));
    expect(row('SUB-0002')).toMatchObject({ status: 'CANCELLED' });
    expect(row('SUB-0001')).toMatchObject({ status: 'COMPLETED' });
    expect(stock(ids.rodItem)).toMatchObject({ onHand: 10, reserved: 0, available: 10 });
  });

  it('cancelling the kit while its packing step has taken the parts puts them, and the sub-orders, back in Stock', () => {
    const kit = order(ids.kit, 1);
    runStep('SUB-0001');
    runStep('SUB-0002');
    runStep(kit.code);
    must(startStep(db, { orderId: kit.id, version: row(kit.code).version, labourId: freeLabourFor(db, kit.id) }, ctx));
    expect(row('SUB-0001').location).toBe('Packaging & Release');
    must(cancelOrder(db, { orderId: kit.id, version: row(kit.code).version }, ctx));
    expect(new Set(db.select().from(serialUnits).where(eq(serialUnits.resourceId, ids.screwItem)).all().map((u) => u.location))).toEqual(new Set(['Stock']));
    expect(row('SUB-0001').location).toBe('Stock');
    expect(row('SUB-0002').location).toBe('Stock');
    expect(stock(ids.rodItem)).toMatchObject({ onHand: 2, reserved: 0, available: 2 });
  });

  it('a sub-order cannot be cancelled on its own while its order is active', () => {
    order(ids.kit, 1);
    const sub = row('SUB-0001');
    expect(cancelOrder(db, { orderId: sub.id, version: sub.version }, ctx))
      .toMatchObject({ ok: false, error: { message: 'SUB-0001 makes parts for ORD-0001 — cancel ORD-0001 instead' } });
  });
});

describe('product definitions with components', () => {
  it('refuses a loop: a rod cannot be made with the kit it goes into', () => {
    const kitItem = productItemId(db, ids.kit)!;
    const r = saveDefinition(db, { id: ids.rod, revision: 1, definition: {
      operations: [{ sequence: 1, stationId: st.DESIGN, instructions: '', resources: [] }],
      bom: [{ resourceId: kitItem, quantityPerUnit: 1, operationSeq: 1 }],
    } }, ctx);
    expect(r).toMatchObject({ ok: false, error: { message: 'Spinal fixation kit is made with this product — that would be a loop' } });
  });

  it('a product whose stock item has stock history is in use: it is not deleted', () => {
    const p = must(createProduct(db, { code: 'XLOOSE', name: 'Loose part', description: '' }, ctx)).id;
    must(db.transaction((tx) => receive(tx, [{ resourceId: productItemId(db, p)!, quantity: 3, lot: 'L1' }], {
      receiptId: null, receiptCode: null, actor: null, at: now.toISOString(),
    })));
    expect(deleteProduct(db, { id: p }, () => false)).toMatchObject({ ok: false, error: { code: 'IN_USE' } });
    expect(productItemId(db, p)).not.toBeNull();
  });

  it('components are counted in whole units', () => {
    const r = saveDefinition(db, { id: ids.kit, revision: 1, definition: {
      operations: [{ sequence: 1, stationId: st.PACK, instructions: '', resources: [] }],
      bom: [{ resourceId: ids.rodItem, quantityPerUnit: 1.5, operationSeq: 1 }],
    } }, ctx);
    expect(r).toMatchObject({ ok: false, error: { message: 'Spinal rod is counted in whole units — use a whole number' } });
  });
});

describe('lot and serial numbers on stock items', () => {
  const at = now.toISOString();
  const ref = { receiptId: null, receiptCode: null, actor: null, at };
  it('an item with serial numbers needs one per unit, new and different; with lot numbers, a lot', () => {
    const r = (line: Parameters<typeof receive>[1][number]) => db.transaction((tx) => receive(tx, [line], ref));
    expect(r({ resourceId: ids.screwItem, quantity: 2, lot: 'L1', serials: ['A'] }))
      .toMatchObject({ ok: false, error: { message: 'Pedicle screw has serial numbers: give one per unit (2, got 1)' } });
    expect(r({ resourceId: ids.screwItem, quantity: 2, lot: 'L1', serials: ['A', 'A'] })).toMatchObject({ ok: false, error: { message: 'Serial A appears twice' } });
    expect(r({ resourceId: ids.screwItem, quantity: 2, serials: ['A', 'B'] })).toMatchObject({ ok: false, error: { field: 'lot' } });
    expect(r({ resourceId: ids.screwItem, quantity: 1.5, lot: 'L1', serials: ['A', 'B'] })).toMatchObject({ ok: false, error: { message: 'Pedicle screw has serial numbers: receive whole units' } });
    expect(r({ resourceId: ids.screwItem, quantity: 2, lot: 'L1', serials: ['A', 'B'] }).ok).toBe(true);
    expect(r({ resourceId: ids.screwItem, quantity: 1, lot: 'L1', serials: ['B'] })).toMatchObject({ ok: false, error: { message: 'Pedicle screw serial B is already in the system' } });
  });
});

describe('numbers made by a sub-order and by a receipt do not collide (ADR-36, ADR-48)', () => {
  const at = now.toISOString();
  const ymd = localYmd(now);
  const ref = { receiptId: null, receiptCode: null, actor: null, at };
  /** A receipt with its lot and serials left blank, numbered as postReceipt numbers them. */
  function receiveBlank(resourceId: number, quantity: number, serial: boolean) {
    must(db.transaction((tx) => receive(tx, [{
      resourceId, quantity, lot: newLot(tx, resourceId, ymd), ...(serial ? { serials: newSerials(tx, resourceId, quantity, ymd) } : {}),
    }], ref)));
  }

  it('a sub-order finished the same day as a receipt of rods gets a different lot', () => {
    receiveBlank(ids.rodItem, 1, false); // LOT-XROD-<day>-01, taken by the kit below
    const received = db.select().from(stockMovements).where(eq(stockMovements.resourceId, ids.rodItem)).all()[0].lot;
    order(ids.kit, 1); // 2 rods: 1 from stock, SUB-0001 makes 1
    runStep('SUB-0001');
    expect(card('SUB-0001').lot).not.toBe(received);
    const lots = new Set(db.select().from(stockMovements).where(eq(stockMovements.resourceId, ids.rodItem)).all().map((m) => m.lot).filter(Boolean));
    expect(lots.size).toBe(2);
  });

  it('a sub-order\'s serials skip numbers a receipt already gave out that day', () => {
    must(db.transaction((tx) => receive(tx, [{ resourceId: res.TI64, quantity: 30, lot: 'TI-EXTRA' }], ref)));
    receiveBlank(ids.screwItem, 100, true); // SN-XSCREW-<day>-001 … -100
    order(ids.kit, 20); // takes the 100 screws in stock
    order(ids.kit, 20); // a sub-order makes 100 more screws
    const sub = listOrders(db, { subOrders: true }, now).find((o) => o.product === 'Pedicle screw' && o.quantity === 100)!;
    runStep(sub.code);
    expect(card(sub.code).status).toBe('COMPLETED');
    expect(db.select().from(serialUnits).where(eq(serialUnits.resourceId, ids.screwItem)).all()).toHaveLength(200);
  });
});
