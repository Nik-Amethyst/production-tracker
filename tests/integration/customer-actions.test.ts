import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { openDb, type Db } from '@/shared/db/client';
import { customerOrders, orderOperations, orders, products, securityEvents, users } from '@/shared/db/schema';
import { bootstrap } from '@/seed/seed';
import { DEMO_PASSWORD } from '@/modules/identity';
import { listCustomers } from '@/modules/customers';
import { productItemId } from '@/modules/inventory';
import { completeStep, getLabourOptions, getOrderByCode, startStep } from '@/modules/production';
import { signUpCustomer } from '@/lib/customer-signup';
import { portalOrders } from '@/lib/portal-orders';
import { localYmd } from '@/shared/dates';
import {
  jar, nextCacheMock, nextHeadersMock, nextNavigationMock, signInAs, signOutJar, useDb,
} from '../helpers/action-session';

vi.mock('next/headers', () => nextHeadersMock());
vi.mock('next/cache', () => nextCacheMock());
vi.mock('next/navigation', () => nextNavigationMock());

// Imported after the mocks: these are the real server actions, with the real session checks.
const portal = await import('@/app/(portal)/portal/actions');
const staff = await import('@/app/actions');
const setup = await import('@/app/(app)/setup/actions');
const productsA = await import('@/app/(app)/setup/products/actions');
const usersA = await import('@/app/(app)/users/actions');
const lotsA = await import('@/app/(app)/lots/actions');
const receiptsA = await import('@/app/(app)/receipts/actions');

/**
 * The customer, through the same server actions the portal's buttons call (ADR-38, 41, 43): what a
 * customer may do, what they may not, and that one customer never reaches another's orders. Each
 * test starts from the full demo data (Lakeside Medical Centre is the demo customer, `customer`).
 */
let db: Db;
let lsmc: number;
const inAWeek = () => localYmd(new Date(Date.now() + 7 * 86_400_000));
const productId = (code: string) => db.select().from(products).where(eq(products.code, code)).get()!.id;
const orderRow = (code: string) => db.select().from(orders).where(eq(orders.code, code)).get()!;

beforeEach(() => {
  db = openDb(':memory:');
  bootstrap(db, 'always', new Date());
  useDb(db);
  lsmc = listCustomers(db).find((c) => c.code === 'LSMC')!.id;
  signInAs(db, 'customer', DEMO_PASSWORD);
});

/** A second customer, Riverside, signed up through the real sign-up, with one order of their own. */
function riverside(): { customerId: number; orderCode: string } {
  const r = signUpCustomer(db, {
    organisation: 'Riverside Bone Clinic', name: 'Dr. Pim', username: 'pim', email: 'pim@riverside.example', phone: '', password: 'a-good-password',
  }, new Date());
  if (!r.ok) throw new Error(r.error.message);
  return { customerId: r.value.customerId, orderCode: '' };
}

/** Every row of every table except the security log a refusal writes (and its id counter) and sessions. */
function snapshot(): string {
  const client = (db as unknown as { $client: { prepare: (s: string) => { all: () => unknown[] } } }).$client;
  const tables = (client.prepare("select name from sqlite_master where type='table' and name not in ('security_events','sessions','sqlite_sequence') order by name").all() as { name: string }[]).map((t) => t.name);
  return JSON.stringify(tables.map((t) => [t, client.prepare(`select * from "${t}"`).all()]));
}

describe('placing an order', () => {
  it('goes to the signed-in customer, whatever customer the request names', async () => {
    const other = riverside();
    const r = await portal.placeOrderAction({
      customerId: other.customerId, caseRef: 'LSMC-9', dueDate: inAWeek(), items: [{ productId: productId('CRANIAL'), quantity: 1 }],
    });
    expect(r).toMatchObject({ ok: true });
    const co = db.select().from(customerOrders).where(eq(customerOrders.code, (r as { code: string }).code)).get()!;
    expect(co.customerId).toBe(lsmc);
    expect(co.createdBy).toBe('Dr. Mali');
    expect(portalOrders(db, other.customerId, new Date())).toHaveLength(0);
  });

  it('is normal priority and on the line at once, even when the request asks for urgent', async () => {
    const r = await portal.placeOrderAction({
      caseRef: '', dueDate: inAWeek(), priority: 'URGENT', items: [{ productId: productId('CRANIAL'), quantity: 2 }],
    });
    if (!r.ok) throw new Error(r.error);
    const item = portalOrders(db, lsmc, new Date()).find((o) => o.code === r.code)!.items[0];
    expect(item).toMatchObject({ priority: 'NORMAL', quantity: 2, status: 'ACTIVE' });
  });

  it.each([
    ['no items', { items: [] }, 'items'],
    ['a past date', { dueDate: '2020-01-01' }, 'dueDate'],
    ['a date that does not exist', { dueDate: '2026-02-30' }, 'dueDate'],
    ['quantity 0', { items: [{ productId: 'CRANIAL', quantity: 0 }] }, 'items.0.quantity'],
    ['quantity over 100', { items: [{ productId: 'CRANIAL', quantity: 101 }] }, 'items.0.quantity'],
    ['a fraction', { items: [{ productId: 'CRANIAL', quantity: 1.5 }] }, 'items.0.quantity'],
    ['an unknown product', { items: [{ productId: 999_999, quantity: 1 }] }, 'items.0.productId'],
    ['the same product twice', { items: [{ productId: 'CRANIAL', quantity: 1 }, { productId: 'CRANIAL', quantity: 1 }] }, 'items.1.productId'],
    ['a case reference over 40 characters', { caseRef: 'x'.repeat(41) }, 'caseRef'],
    ['items that are not a list', { items: 'CRANIAL' }, 'items'],
    ['more than 20 items', { items: Array.from({ length: 21 }, (_, i) => ({ productId: i + 1, quantity: 1 })) }, 'items'],
  ])('refuses %s, names the field, and makes nothing', async (_, over, field) => {
    const before = snapshot();
    const input: Record<string, unknown> = { caseRef: '', dueDate: inAWeek(), items: [{ productId: 'CRANIAL', quantity: 1 }], ...over };
    input.items = Array.isArray(input.items)
      ? (input.items as { productId: unknown; quantity: unknown }[]).map((i) => ({ ...i, productId: i.productId === 'CRANIAL' ? productId('CRANIAL') : i.productId }))
      : input.items;
    const r = await portal.placeOrderAction(input);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.field).toBe(field);
    expect(snapshot()).toBe(before);
  });

  it('refuses a product the factory no longer offers', async () => {
    db.update(products).set({ active: false }).where(eq(products.code, 'CRANIAL')).run();
    const r = await portal.placeOrderAction({ dueDate: inAWeek(), items: [{ productId: productId('CRANIAL'), quantity: 1 }] });
    expect(r.ok).toBe(false);
  });

  it('an archived customer still sees their orders but cannot place new ones, and is told why', async () => {
    signInAs(db, 'admin', DEMO_PASSWORD);
    expect((await setup.setCustomerActiveAction(lsmc, false)).ok).toBe(true);
    signInAs(db, 'customer', DEMO_PASSWORD);
    expect(await portal.placeOrderAction({ dueDate: inAWeek(), items: [{ productId: productId('CRANIAL'), quantity: 1 }] }))
      .toEqual({ ok: false, error: 'Your organisation can no longer place orders here. Contact the manufacturer.' });
    expect(portalOrders(db, lsmc, new Date()).length).toBeGreaterThan(0);
  });

  it('a request that is not an object is refused, not a crash', async () => {
    for (const junk of [null, 'x', 42, [], { items: null }]) {
      expect((await portal.placeOrderAction(junk)).ok).toBe(false);
    }
  });

  it('needs a signed-in, active customer account', async () => {
    signOutJar();
    expect(await portal.placeOrderAction({})).toMatchObject({ ok: false, error: 'Your session has ended. Sign in again.' });

    jar.set('session', 'forged-token');
    expect(await portal.placeOrderAction({})).toMatchObject({ ok: false, error: 'Your session has ended. Sign in again.' });

    signInAs(db, 'customer', DEMO_PASSWORD);
    db.update(users).set({ active: false }).where(eq(users.username, 'customer')).run();
    expect(await portal.placeOrderAction({})).toMatchObject({ ok: false, error: 'Your session has ended. Sign in again.' });
  });

  it('staff cannot place portal orders (they use New order, with a customer)', async () => {
    for (const who of ['admin', 'planner', 'operator', 'qa']) {
      signInAs(db, who, DEMO_PASSWORD);
      const r = await portal.placeOrderAction({ dueDate: inAWeek(), items: [{ productId: productId('CRANIAL'), quantity: 1 }] });
      expect(r.ok, who).toBe(false);
    }
  });
});

describe('approving a design', () => {
  // The demo has customer approval off (ADR-46); here Lakeside asked for it on ORD-0014, which waits
  // at Design Review, so running that step holds the order for them.
  beforeEach(() => {
    const w = orderRow('ORD-0014');
    const who = getLabourOptions(db).find((l) => l.busyOn === null && l.stationIds.includes(w.currentStepId!))!;
    const s = startStep(db, { orderId: w.id, version: w.version, labourId: who.id }, { actor: 'Ploy', now: new Date() });
    if (!s.ok) throw new Error(s.error.message);
    const o = orderRow('ORD-0014');
    db.update(orderOperations).set({ needsApproval: true }).where(eq(orderOperations.id, o.currentOperationId!)).run();
    const r = completeStep(db, { orderId: o.id, version: o.version, actuals: [] }, { actor: 'Ploy', now: new Date() });
    if (!r.ok || !r.value.awaitingApproval) throw new Error('ORD-0014 was not held for approval');
  });

  it('the customer approves their own held order, and it moves on', async () => {
    const o = getOrderByCode(db, 'ORD-0014', new Date())!;
    expect(o.stage).toBe('APPROVAL');
    const r = await portal.decideApprovalAction('ORD-0014', o.version, 'approve', '');
    expect(r).toMatchObject({ ok: true, message: 'Design Review approved — ORD-0014 moves on' });
    expect(orderRow('ORD-0014').stage).toBe('WAITING');
  });

  it('asking for changes needs a reason', async () => {
    const v = orderRow('ORD-0014').version;
    expect(await portal.decideApprovalAction('ORD-0014', v, 'changes', '   ')).toMatchObject({ ok: false, field: 'reason' });
    expect(await portal.decideApprovalAction('ORD-0014', v, 'changes', 'Thicker plate')).toMatchObject({ ok: true });
    expect(orderRow('ORD-0014')).toMatchObject({ stage: 'WAITING', reworkCount: 1 });
  });

  it("another customer cannot decide on Lakeside's order: it looks like no order at all", async () => {
    riverside();
    signInAs(db, 'pim', 'a-good-password');
    const before = snapshot();
    const v = orderRow('ORD-0014').version;
    for (const d of ['approve', 'changes'] as const) {
      expect(await portal.decideApprovalAction('ORD-0014', v, d, 'x')).toEqual({ ok: false, error: 'Order not found. Reload the page.', stale: true });
    }
    expect(await portal.decideApprovalAction('ORD-9999', v, 'approve', '')).toEqual({ ok: false, error: 'Order not found. Reload the page.', stale: true });
    expect(snapshot()).toBe(before);
  });

  it('a page left open after someone else answered is refused as stale', async () => {
    const v = orderRow('ORD-0014').version;
    expect((await portal.decideApprovalAction('ORD-0014', v, 'approve', '')).ok).toBe(true);
    expect(await portal.decideApprovalAction('ORD-0014', v, 'approve', '')).toMatchObject({ ok: false, stale: true });
  });

  it('an order not waiting for approval cannot be approved', async () => {
    const o = orderRow('ORD-0008');
    const r = await portal.decideApprovalAction('ORD-0008', o.version, 'approve', '');
    expect(r.ok).toBe(false);
    expect(orderRow('ORD-0008')).toEqual(o);
  });

  it('a malformed request is refused before anything is read', async () => {
    const v = orderRow('ORD-0014').version;
    const call = portal.decideApprovalAction as (...a: unknown[]) => ReturnType<typeof portal.decideApprovalAction>;
    for (const args of [
      [42, v, 'approve', ''], ['ORD-0014', '1', 'approve', ''], ['ORD-0014', 1.5, 'approve', ''], ['ORD-0014', v, 'delete', ''],
    ]) {
      expect(await call(...args)).toEqual({ ok: false, error: 'Invalid request. Reload the page.' });
    }
    expect(orderRow('ORD-0014').stage).toBe('APPROVAL');
  });

  it('staff use Record approval, not the customer action', async () => {
    signInAs(db, 'planner', DEMO_PASSWORD);
    expect((await portal.decideApprovalAction('ORD-0014', orderRow('ORD-0014').version, 'approve', '')).ok).toBe(false);
  });
});

describe('a customer session and the staff actions', () => {
  const id = () => 1;
  /** Every staff action, called with plausible arguments a crafted request could send. */
  const calls: [string, () => Promise<unknown>][] = [
    ['createOrderAction', () => staff.createOrderAction({ productId: 1, customerId: 1, quantity: 1, priority: 'URGENT', dueDate: inAWeek() })],
    ['startStepAction', () => (staff.startStepAction as (...a: unknown[]) => Promise<unknown>)(orderRow('ORD-0008').id, orderRow('ORD-0008').version, 1)],
    ['completeStepAction', () => (staff.completeStepAction as (...a: unknown[]) => Promise<unknown>)(orderRow('ORD-0008').id, orderRow('ORD-0008').version, [])],
    ['failInspectionAction', () => (staff.failInspectionAction as (...a: unknown[]) => Promise<unknown>)(orderRow('ORD-0008').id, orderRow('ORD-0008').version, [], 1, 'x')],
    ['cancelOrderAction', () => (staff.cancelOrderAction as (...a: unknown[]) => Promise<unknown>)(orderRow('ORD-0014').id, orderRow('ORD-0014').version, 'x')],
    ['recordApprovalAction', () => staff.recordApprovalAction(orderRow('ORD-0014').id, orderRow('ORD-0014').version, 'approve', 'Email')],
    ['shipCustomerOrderAction', () => staff.shipCustomerOrderAction('CO-0001', 'x')],
    ['resetDemoAction', () => staff.resetDemoAction()],
    ['openWorkspaceAction', () => staff.openWorkspaceAction('workspace-1')],
    ['holdLotAction', () => lotsA.holdLotAction(1, 'TI64-2611-A', 'x')],
    ['releaseLotAction', () => lotsA.releaseLotAction(1, 'TI64-2611-A')],
    ['createReceiptAction', () => receiptsA.createReceiptAction({})],
    ['saveReceiptAction', () => receiptsA.saveReceiptAction(1, 0, {})],
    ['postReceiptAction', () => receiptsA.postReceiptAction(1, 0, {})],
    ['cancelReceiptAction', () => receiptsA.cancelReceiptAction(1, 0)],
    // Read-only: a refusal is an empty preview, not an error.
    ['previewLinesAction', async () => ((await receiptsA.previewLinesAction([{ resourceId: 1, uomId: 1, quantity: 1 }])).length === 0 ? { ok: false } : { ok: true })],
    ['saveUomAction', () => setup.saveUomAction({ code: 'X', name: 'x', dimension: 'COUNT' })],
    ['setUomActiveAction', () => setup.setUomActiveAction(id(), false)],
    ['deleteUomAction', () => setup.deleteUomAction(id())],
    ['saveConversionAction', () => setup.saveConversionAction({})],
    ['deleteConversionAction', () => setup.deleteConversionAction(id())],
    ['saveResourceAction', () => setup.saveResourceAction({})],
    ['setResourceActiveAction', () => setup.setResourceActiveAction(id(), false)],
    ['deleteResourceAction', () => setup.deleteResourceAction(id())],
    ['saveStationAction', () => setup.saveStationAction({})],
    ['setStationActiveAction', () => setup.setStationActiveAction(id(), false)],
    ['deleteStationAction', () => setup.deleteStationAction(id())],
    ['moveStationAction', () => setup.moveStationAction(id(), 'down')],
    ['saveCustomerAction', () => setup.saveCustomerAction({ id: lsmc, name: 'Hacked' })],
    ['setCustomerActiveAction', () => setup.setCustomerActiveAction(lsmc, false)],
    ['deleteCustomerAction', () => setup.deleteCustomerAction(lsmc)],
    ['saveMachineAction', () => setup.saveMachineAction({})],
    ['setMachineActiveAction', () => setup.setMachineActiveAction(id(), false)],
    ['deleteMachineAction', () => setup.deleteMachineAction(id())],
    ['saveRoleAction', () => setup.saveRoleAction({})],
    ['setRoleActiveAction', () => setup.setRoleActiveAction(id(), false)],
    ['deleteRoleAction', () => setup.deleteRoleAction(id())],
    ['saveLabourerAction', () => setup.saveLabourerAction({})],
    ['setLabourerActiveAction', () => setup.setLabourerActiveAction(id(), false)],
    ['deleteLabourerAction', () => setup.deleteLabourerAction(id())],
    ['saveProductAction', () => productsA.saveProductAction({})],
    ['setProductActiveAction', () => productsA.setProductActiveAction(productId('CRANIAL'), false)],
    ['deleteProductAction', () => productsA.deleteProductAction(productId('CRANIAL'))],
    ['saveDefinitionAction', () => (productsA.saveDefinitionAction as (...a: unknown[]) => Promise<unknown>)(productId('CRANIAL'), 0, {})],
    ['saveUserAction', () => usersA.saveUserAction({ username: 'evil', name: 'Evil', role: 'ADMIN', password: 'a-good-password' })],
    ['setUserActiveAction', () => usersA.setUserActiveAction(1, false)],
    ['deleteUserAction', () => usersA.deleteUserAction(1)],
  ];

  it('covers every staff action', () => {
    const exported = [staff, setup, productsA, usersA, lotsA, receiptsA].flatMap((m) => Object.keys(m));
    expect(calls.map(([n]) => n).sort()).toEqual(exported.sort());
  });

  it.each(calls)('%s is refused for a customer, changes nothing, and is logged', async (name, call) => {
    const before = snapshot();
    const refusals = () => db.select().from(securityEvents).where(eq(securityEvents.type, 'REFUSED')).all().length;
    const logged = refusals();
    const r = await call() as { ok?: boolean };
    expect(r?.ok, name).toBe(false);
    expect(snapshot(), name).toBe(before);
    expect(refusals(), name).toBe(logged + 1);
  });
});

describe('staff and customer accounts', () => {
  it('a customer that has a portal account cannot be deleted, even with no orders yet', async () => {
    const { customerId } = riverside();
    signInAs(db, 'admin', DEMO_PASSWORD);
    expect(await setup.deleteCustomerAction(customerId)).toMatchObject({
      ok: false, error: 'Riverside Bone Clinic has a portal account — archive the customer instead (an account that never signed in can be deleted on Users first).',
    });
    const pim = db.select().from(users).where(eq(users.username, 'pim')).get()!;
    expect((await usersA.deleteUserAction(pim.id)).ok).toBe(true);
    expect(await setup.deleteCustomerAction(customerId)).toMatchObject({ ok: true });
  });
});

describe('a product on a draft receipt (ADR-47)', () => {
  it('is in use: deleting it would leave the receipt line pointing at nothing', async () => {
    signInAs(db, 'admin', DEMO_PASSWORD);
    expect((await productsA.saveProductAction({ code: 'LOOSE', name: 'Loose part', description: '' })).ok).toBe(true);
    const id = productId('LOOSE');
    const item = productItemId(db, id)!;
    expect((await receiptsA.createReceiptAction({ resourceId: item, supplier: 'Acme', receivedDate: localYmd(new Date()) })).ok).toBe(true);
    expect(await productsA.deleteProductAction(id)).toMatchObject({ ok: false });
    expect(productItemId(db, id)).toBe(item);
  });
});

describe('what the portal reads', () => {
  it("lists only this customer's orders, and none for a customer with none", () => {
    const now = new Date();
    const mine = portalOrders(db, lsmc, now);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.flatMap((o) => o.items).every((i) => i.customer?.id === lsmc)).toBe(true);
    expect(portalOrders(db, riverside().customerId, now)).toEqual([]);
  });

  it('newest first, whether the customer ordered it or staff entered it for them', async () => {
    const placed = await portal.placeOrderAction({ dueDate: inAWeek(), items: [{ productId: productId('CRANIAL'), quantity: 1 }] });
    if (!placed.ok) throw new Error(placed.error);
    signInAs(db, 'planner', DEMO_PASSWORD);
    const staffMade = await staff.createOrderAction({ productId: productId('KNEE-GUIDE'), customerId: lsmc, quantity: 1, priority: 'NORMAL', dueDate: inAWeek(), caseRef: '', acceptShortage: true });
    if (!staffMade.ok) throw new Error(staffMade.error);
    expect(portalOrders(db, lsmc, new Date()).slice(0, 2).map((o) => o.code)).toEqual([staffMade.code, placed.code]);
  });

  it("searching another customer's order code or name finds nothing", () => {
    const now = new Date();
    const other = getOrderByCode(db, 'ORD-0001', now)!;
    expect(other.customer?.id).not.toBe(lsmc);
    expect(portalOrders(db, lsmc, now, { q: 'ORD-0001' })).toEqual([]);
    expect(portalOrders(db, lsmc, now, { q: other.customer!.name })).toEqual([]);
  });
});
