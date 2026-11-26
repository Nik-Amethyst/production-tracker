import { resources, uoms } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { receive } from '@/modules/inventory';
import { createProduct, createStation, saveDefinition } from '@/modules/catalog';
import type { StepDef } from '@/modules/production';
import {
  PRODUCTS, RESOURCES, STATIONS, STEPS, UOMS, productDefinition, type StationCode,
} from '@/seed/data';

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}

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
  /** Product code → id (all 8 seed products, each at revision 2). */
  prod: Record<string, number>;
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
    must(saveDefinition(db, { id: prod[p.code], revision: 1, definition: productDefinition(p, res, st) }, ctx));
  }
  const steps: StepDef[] = STEPS.map((s, i) => ({
    id: st[s.code], stationId: st[s.code], code: s.code, name: s.name, sequence: i + 1, capacity: s.capacity,
    isInspection: s.isInspection,
    recipe: s.recipe.map(([code, quantityPerUnit]) => ({ resourceId: res[code], quantityPerUnit })),
  }));
  for (const [code, quantity] of [['TI64', 10], ['ARGON', 50], ['PACK', 20], ['PA12', 10]] as const) {
    const r = db.transaction((tx) => receive(
      tx, [{ resourceId: res[code], quantity }],
      { receiptId: null, receiptCode: null, actor: ctx.actor, at: ctx.now.toISOString() },
    ));
    if (!r.ok) throw new Error(r.error.message);
  }
  return { steps, res, st, prod };
}
