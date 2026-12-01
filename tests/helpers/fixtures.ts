import { eq } from 'drizzle-orm';
import { orders, resources, uoms } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { productItemId, receive } from '@/modules/inventory';
import { createMachine, createProduct, createStation, saveDefinition } from '@/modules/catalog';
import { getLabourOptions, getMachineOptions, getOrderRoute, type StepDef } from '@/modules/production';
import { createLabourer, createRole } from '@/modules/workforce';
import { createCustomer } from '@/modules/customers';
import {
  LABOUR, MACHINES, PRODUCTS, RESOURCES, ROLES, STATIONS, STEPS, UOMS, productDefinition, type StationCode,
} from '@/seed/data';

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}

/** seedWorkflow's customer: every test order is for it (ADR-36). */
export const CUSTOMER_ID = 1;

/** The seed's units, inserted; returns code → id. */
export function seedUoms(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  for (const u of UOMS) out[u.code] = db.insert(uoms).values(u).returning({ id: uoms.id }).get().id;
  return out;
}

export type Workflow = {
  /**
   * The 7-station metal route (CRANIAL's, which has the original per-step recipes) keyed by
   * **station**: `id` = `stationId` = the station id, so it compares with orders.currentStepId,
   * ledger and event stepIds. Operation ids are per order — use the order's route for those.
   */
  steps: StepDef[];
  res: Record<string, number>;
  /** Station code → id (all 8, SLS included). */
  st: Record<StationCode, number>;
  /** Product code → id (all 8 seed products, each at revision 1). */
  prod: Record<string, number>;
  /** Labour role code → id, and person name → id (the seed's roles and people, ADR-32). */
  role: Record<string, number>;
  person: Record<string, number>;
  /** Machine ID → id (the seed's machines, ADR-34). Fixture stations keep a typed capacity (FIXED). */
  machine: Record<string, number>;
};

/** §6 definitions: 13 resources, 8 stations, 8 products via the catalog commands; stock via receive. No orders. */
export function seedWorkflow(db: Db): Workflow {
  const res: Record<string, number> = {};
  const uom = seedUoms(db);
  for (const r of RESOURCES) {
    // Definitions only: the fixture keeps its own small stock levels and no thresholds.
    const row = db.insert(resources).values({ code: r.code, name: r.name, kind: r.kind, uomId: uom[r.unit] })
      .returning({ id: resources.id }).get();
    res[r.code] = row.id;
  }
  const st = {} as Record<StationCode, number>;
  STATIONS.forEach((s, i) => {
    st[s.code] = must(createStation(db, {
      code: s.code, name: s.name, capacity: s.capacity, isInspection: s.isInspection, sortOrder: i + 1,
    })).id;
  });
  const ctx = { actor: null, now: new Date('2026-01-01T00:00:00.000Z') };
  const prod: Record<string, number> = {};
  for (const p of PRODUCTS) {
    prod[p.code] = must(createProduct(db, { code: p.code, name: p.name, description: p.description }, ctx)).id;
    must(saveDefinition(db, { id: prod[p.code], revision: 0, definition: productDefinition(p, res, st) }, ctx));
    res[p.code] = productItemId(db, prod[p.code])!;
  }
  const steps: StepDef[] = STEPS.map((s, i) => ({
    id: st[s.code], stationId: st[s.code], code: s.code, name: s.name, sequence: i + 1, capacity: s.capacity,
    isInspection: s.isInspection, needsApproval: false,
    recipe: s.recipe.map(([code, quantityPerUnit]) => ({ resourceId: res[code], quantityPerUnit })),
  }));
  for (const [code, quantity] of [['TI64', 10], ['ARGON', 50], ['PACK', 20], ['PA12', 10]] as const) {
    const r = db.transaction((tx) => receive(
      tx, [{ resourceId: res[code], quantity }],
      { receiptId: null, receiptCode: null, actor: ctx.actor, at: ctx.now.toISOString() },
    ));
    if (!r.ok) throw new Error(r.error.message);
  }
  const role: Record<string, number> = {};
  for (const r of ROLES) {
    role[r.code] = must(createRole(db, { code: r.code, name: r.name, stationIds: r.stations.map((c) => st[c]) })).id;
  }
  const person: Record<string, number> = {};
  for (const p of LABOUR) person[p.name] = must(createLabourer(db, { name: p.name, roleId: role[p.role] })).id;
  // One customer for every test order (ADR-36): the first row of a fresh database, CUSTOMER_ID.
  if (must(createCustomer(db, { code: 'TEST', name: 'Test Hospital' })).id !== CUSTOMER_ID) throw new Error('fixture customer id');
  const machine: Record<string, number> = {};
  for (const m of MACHINES) {
    machine[m.code] = must(createMachine(db, { code: m.code, name: m.name, typeId: res[m.type], stationId: m.station ? st[m.station] : null })).id;
  }
  return { steps, res, st, prod, role, person, machine };
}

/** The first free person who may work at the order's current station (what the Start dialog preselects). */
export function freeLabourFor(db: Db, orderId: number): number {
  const stationId = db.select({ s: orders.currentStepId }).from(orders).where(eq(orders.id, orderId)).get()?.s;
  const who = getLabourOptions(db).find((l) => l.busyOn === null && stationId != null && l.stationIds.includes(stationId));
  if (!who) throw new Error(`Nobody free for order ${orderId} at station ${stationId}`);
  return who.id;
}

/**
 * The first free machine for the order's current step, of a type the step books (what the Start
 * dialog preselects); null when the step uses no machine or none is free.
 */
export function freeMachineFor(db: Db, orderId: number): number | null {
  const o = db.select({ op: orders.currentOperationId, s: orders.currentStepId }).from(orders).where(eq(orders.id, orderId)).get();
  const step = o ? getOrderRoute(db, orderId).find((x) => x.id === o.op) : undefined;
  if (!step) return null;
  const types = new Set(step.recipe.map((r) => r.resourceId));
  return getMachineOptions(db).find((m) => m.busyOn === null && m.stationId === o!.s && types.has(m.typeId))?.id ?? null;
}
