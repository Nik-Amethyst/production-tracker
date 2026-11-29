import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { freeLabourFor, freeMachineFor, CUSTOMER_ID, seedWorkflow } from '../helpers/fixtures';
import { orders } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { createStation } from '@/modules/catalog';
import {
  busyOn, cancelOrder, completeStep, createOrder, failInspection, getBoard, getLabourOptions, getOrderRoute,
  isLabourerUsed, startStep,
} from '@/modules/production';
import {
  createLabourer, createRole, deleteLabourer, deleteRole, getLabourer, listLabour, listRoles, qualifiedLabour,
  setLabourerActive, setRoleActive, updateLabourer, updateRole,
} from '@/modules/workforce';
import { describe as describeEvent } from '@/lib/order-history';
import { timeline } from '@/modules/traceability';
import type { StationCode } from '@/seed/data';

let db: Db;
let st: Record<StationCode, number>;
let prod: Record<string, number>;
let role: Record<string, number>;
let person: Record<string, number>;
const ctx = { actor: 'Nok', now: new Date('2026-03-10T10:00:00.000Z') };

beforeEach(() => {
  db = createTestDb();
  ({ st, prod, role, person } = seedWorkflow(db));
});

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);
const order = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;

function create(product = 'CRANIAL'): number {
  return must(createOrder(db, { customerId: CUSTOMER_ID, productId: prod[product], caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2026-03-20', acceptShortage: true }, ctx)).id;
}
const start = (id: number, labourId: number) => startStep(db, { orderId: id, version: order(id).version, labourId, machineId: freeMachineFor(db, id) }, ctx);
const planned = (id: number) => {
  const o = order(id);
  return getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
    .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
};
const complete = (id: number) => completeStep(db, { orderId: id, version: order(id).version, actuals: planned(id) }, ctx);
/** Start and complete the current step with whoever is free, until the order waits at `code`. */
function waitAt(id: number, code: StationCode) {
  while (order(id).currentStepId !== st[code]) {
    must(start(id, freeLabourFor(db, id)));
    must(complete(id));
  }
}

describe('roles and stations', () => {
  it('a station can take several roles, and a role several stations', () => {
    const cnc = qualifiedLabour(db, st.CNC).map((p) => p.roleName);
    expect(new Set(cnc)).toEqual(new Set(['Technician', 'Machinist']));
    expect(listRoles(db).find((r) => r.code === 'MACH')!.stationIds).toEqual([st.POST, st.CNC]);
  });

  it('creates a role with stations, edits them, refuses a duplicate code and an unknown station', () => {
    const id = must(createRole(db, { code: 'weld', name: 'Welder', stationIds: [st.POST, st.POST] })).id;
    expect(listRoles(db).find((r) => r.id === id)).toMatchObject({ code: 'WELD', stationIds: [st.POST], people: 0 });
    must(updateRole(db, { id, name: 'Welder', stationIds: [st.CNC, st.PRINT] }));
    expect(listRoles(db).find((r) => r.id === id)!.stationIds).toEqual([st.PRINT, st.CNC]);
    expect(fail(createRole(db, { code: 'WELD', name: 'Again' }))).toMatchObject({ code: 'INVALID_INPUT', field: 'code' });
    expect(fail(updateRole(db, { id, name: 'Welder', stationIds: [9999] }))).toMatchObject({ code: 'INVALID_INPUT', field: 'stationIds' });
    expect(listRoles(db).find((r) => r.id === id)!.stationIds).toEqual([st.PRINT, st.CNC]);
  });

  it('an archived role qualifies nobody; a role with people cannot be deleted', () => {
    must(setRoleActive(db, { id: role.MACH, active: false }));
    expect(qualifiedLabour(db, st.CNC).map((p) => p.roleName)).not.toContain('Machinist');
    expect(fail(deleteRole(db, { id: role.MACH })).code).toBe('IN_USE');
    const empty = must(createRole(db, { code: 'TEMP', name: 'Temp', stationIds: [st.CNC] })).id;
    must(deleteRole(db, { id: empty }));
    expect(listRoles(db, { includeArchived: true }).some((r) => r.id === empty)).toBe(false);
  });
});

describe('people', () => {
  it('names are unique whatever the case; a person needs an active role', () => {
    expect(fail(createLabourer(db, { name: 'somsak', roleId: role.TECH }))).toMatchObject({ code: 'INVALID_INPUT', field: 'name' });
    expect(fail(createLabourer(db, { name: 'New', roleId: 0 }))).toMatchObject({ field: 'roleId' });
    must(setRoleActive(db, { id: role.QA, active: false }));
    expect(fail(createLabourer(db, { name: 'New', roleId: role.QA }))).toMatchObject({ field: 'roleId' });
    // Someone who already has the archived role keeps it when renamed.
    must(updateLabourer(db, { id: person.Daranee, name: 'Daranee K.', roleId: role.QA }));
    expect(getLabourer(db, person.Daranee)).toMatchObject({ name: 'Daranee K.', roleActive: false, stationIds: [] });
  });

  it('moving someone to another role changes where they may work', () => {
    must(updateLabourer(db, { id: person.Anan, name: 'Anan', roleId: role.QA }));
    expect(qualifiedLabour(db, st.QC).map((p) => p.name)).toContain('Anan');
    expect(qualifiedLabour(db, st.CNC).map((p) => p.name)).not.toContain('Anan');
  });
});

describe('Start with a person (ADR-32)', () => {
  it('records who, shows them on the card and in history, and frees them on completion', () => {
    const id = create();
    must(start(id, person.Kanya));
    expect(order(id).labourId).toBe(person.Kanya);
    const card = getBoard(db, ctx.now).find((c) => c.step.code === 'DESIGN')!.inProgress[0];
    expect(card.labour).toEqual({ id: person.Kanya, name: 'Kanya' });
    expect(busyOn(db, person.Kanya)).toBe(order(id).code);
    expect(getLabourOptions(db).find((l) => l.id === person.Kanya)!.busyOn).toBe(order(id).code);
    const started = timeline(db, id).at(-1)!;
    expect(started.payload).toMatchObject({ labourId: person.Kanya, labourName: 'Kanya', labourRole: 'Design engineer' });
    expect(describeEvent(started, undefined).text).toBe('Started Design Review — Kanya');
    must(complete(id));
    expect(order(id).labourId).toBeNull();
    expect(busyOn(db, person.Kanya)).toBeNull();
    expect(isLabourerUsed(db, person.Kanya)).toBe(true);
  });

  it('one person, one step: a busy person is refused for a second order', () => {
    const a = create();
    const b = create();
    must(start(a, person.Kanya));
    const r = fail(start(b, person.Kanya));
    expect(r).toMatchObject({ code: 'LABOUR_UNAVAILABLE', field: 'labourId' });
    expect(r.message).toBe(`Kanya is already working on ${order(a).code} — choose someone else.`);
    expect(order(b)).toMatchObject({ stage: 'WAITING', labourId: null, version: 0 });
    must(start(b, person.Pim));
  });

  it('refuses someone whose role does not work at the station, an archived person, and no choice', () => {
    const id = create();
    expect(fail(start(id, person.Somsak))).toMatchObject({
      code: 'LABOUR_UNAVAILABLE', message: 'Somsak (Technician) cannot work at Design Review — choose someone else.',
    });
    must(setLabourerActive(db, { id: person.Pim, active: false }, busyOn));
    expect(fail(start(id, person.Pim)).message).toBe('Pim is archived — choose someone else.');
    expect(fail(start(id, 9999)).message).toBe('That person is no longer on the list — choose someone else.');
    expect(fail(startStep(db, { orderId: id, version: 0, labourId: undefined as unknown as number }, ctx)))
      .toMatchObject({ code: 'INVALID_INPUT', message: 'Choose who does this step', field: 'labourId' });
    expect(order(id).stage).toBe('WAITING');
  });

  it('several roles may start the same station: a Machinist and a Technician at CNC', () => {
    const a = create();
    const b = create();
    waitAt(a, 'CNC');
    waitAt(b, 'CNC');
    must(start(a, person.Anan));
    must(start(b, person.Narong));
    expect(new Set([order(a).labourId, order(b).labourId])).toEqual(new Set([person.Anan, person.Narong]));
  });

  it('failing an inspection and cancelling free the person', () => {
    const a = create();
    waitAt(a, 'QC');
    must(start(a, person.Daranee));
    const back = getOrderRoute(db, a).find((s) => s.stationId === st.PRINT)!.id;
    must(failInspection(db, { orderId: a, version: order(a).version, actuals: planned(a), reworkOperationId: back, reason: 'Porosity' }, ctx));
    expect(order(a).labourId).toBeNull();
    must(start(a, person.Somsak));
    must(cancelOrder(db, { orderId: a, version: order(a).version, reason: 'x' }, ctx));
    expect(order(a).labourId).toBeNull();
    expect(busyOn(db, person.Somsak)).toBeNull();
  });

  it('the database refuses a second step for one person even if the check is bypassed', () => {
    const a = create();
    const b = create();
    // Data the service would never write: b names Kanya while only waiting. busyOn sees her free…
    db.update(orders).set({ labourId: person.Kanya }).where(eq(orders.id, b)).run();
    expect(busyOn(db, person.Kanya)).toBeNull();
    // …so the partial unique index is what stops the second assignment, and Start says so plainly.
    const r = fail(start(a, person.Kanya));
    expect(r).toMatchObject({ code: 'LABOUR_UNAVAILABLE', field: 'labourId' });
    expect(order(a)).toMatchObject({ stage: 'WAITING', labourId: null, version: 0 });
    expect(timeline(db, a).map((e) => e.type)).toEqual(['CREATED']);
  });

  it('a station nobody is linked to has no one to offer', () => {
    const lonely = must(createStation(db, { code: 'POLISH', name: 'Polishing', capacity: 1, isInspection: false }));
    expect(qualifiedLabour(db, lonely.id)).toEqual([]);
    expect(getLabourOptions(db).some((l) => l.stationIds.includes(lonely.id))).toBe(false);
  });
});

describe('archive and delete people', () => {
  it('a busy person cannot be archived; once free they can', () => {
    const id = create();
    must(start(id, person.Kanya));
    const r = fail(setLabourerActive(db, { id: person.Kanya, active: false }, busyOn));
    expect(r).toMatchObject({ code: 'IN_USE', message: `Kanya is working on ${order(id).code} — complete that step first.` });
    must(complete(id));
    must(setLabourerActive(db, { id: person.Kanya, active: false }, busyOn));
    expect(listLabour(db).some((p) => p.id === person.Kanya)).toBe(false);
    must(setLabourerActive(db, { id: person.Kanya, active: true }, busyOn));
  });

  it('someone who ever worked on an order is archived, not deleted; a newcomer can be deleted', () => {
    const id = create();
    must(start(id, person.Kanya));
    must(complete(id));
    expect(fail(deleteLabourer(db, { id: person.Kanya }, isLabourerUsed)).code).toBe('IN_USE');
    const newcomer = must(createLabourer(db, { name: 'Newcomer', roleId: role.TECH })).id;
    must(deleteLabourer(db, { id: newcomer }, isLabourerUsed));
    expect(getLabourer(db, newcomer)).toBeNull();
  });
});

describe('migration 0008 (labour leaves the recipe)', () => {
  it('turns LABOUR resources into roles linked to the stations that booked them, and drops labour lines', () => {
    const dir = path.join(process.cwd(), 'drizzle');
    const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    const sqlite = new Database(':memory:');
    const apply = (f: string) => {
      for (const stmt of fs.readFileSync(path.join(dir, f), 'utf8').split('--> statement-breakpoint')) {
        if (stmt.trim()) sqlite.exec(stmt);
      }
    };
    files.filter((f) => f < '0008').forEach(apply);
    sqlite.exec(`
      INSERT INTO uoms (id, code, name, dimension) VALUES (1, 'h', 'Hour', 'TIME');
      INSERT INTO resources (id, code, name, kind, uom_id) VALUES (1, 'TECH', 'Technician', 'LABOUR', 1), (2, 'SLM', 'SLM printer', 'MACHINE', 1);
      INSERT INTO stations (id, code, name, sort_order, capacity) VALUES (10, 'PRINT', 'Print', 1, 2), (11, 'POST', 'Post', 2, 2);
      INSERT INTO products (id, code, name, updated_at) VALUES (1, 'P', 'P', 'x');
      INSERT INTO sop_operations (id, product_id, sequence, station_id) VALUES (1, 1, 1, 10), (2, 1, 2, 11);
      INSERT INTO sop_operation_resources (operation_id, resource_id, quantity_per_unit) VALUES (1, 1, 0.5), (1, 2, 6), (2, 1, 1);
      INSERT INTO orders (id, code, product_id, product_revision, product, case_ref, quantity, priority, due_date, status, stage, created_at, updated_at)
        VALUES (1, 'ORD-0001', 1, 1, 'P', '', 1, 'NORMAL', '2026-01-01', 'ACTIVE', 'IN_PROGRESS', 'x', 'x');
      INSERT INTO order_operations (id, order_id, sequence, station_id, station_name, is_inspection) VALUES (1, 1, 1, 10, 'Print', 0);
      INSERT INTO order_operation_lines (operation_id, resource_id, quantity_per_unit) VALUES (1, 1, 0.5), (1, 2, 6);
      INSERT INTO stock_movements (resource_id, order_id, type, quantity, at) VALUES (1, 1, 'CONSUME', 0.5, 'x');
    `);
    apply(files.find((f) => f.startsWith('0008'))!);
    expect(sqlite.prepare('SELECT code, name FROM labour_roles').all()).toEqual([{ code: 'TECH', name: 'Technician' }]);
    expect(sqlite.prepare('SELECT station_id FROM labour_role_stations ORDER BY station_id').all())
      .toEqual([{ station_id: 10 }, { station_id: 11 }]);
    expect(sqlite.prepare('SELECT resource_id FROM sop_operation_resources').all()).toEqual([{ resource_id: 2 }]);
    expect(sqlite.prepare('SELECT resource_id FROM order_operation_lines').all()).toEqual([{ resource_id: 2 }]);
    expect(sqlite.prepare("SELECT count(*) n FROM resources WHERE kind = 'LABOUR'").get()).toEqual({ n: 0 });
    expect(sqlite.prepare('SELECT count(*) n FROM stock_movements').get()).toEqual({ n: 0 });
    // The order in progress keeps going, with nobody named on it.
    expect(sqlite.prepare('SELECT stage, labour_id FROM orders').get()).toEqual({ stage: 'IN_PROGRESS', labour_id: null });
  });
});
