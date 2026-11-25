import { recipeLines, resources, steps as stepsTable } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import { restock } from '@/modules/inventory';
import type { StepDef } from '@/modules/production';
import { RESOURCES, STEPS } from '@/seed/data';

/** §5.4 workflow: 11 resources, 7 steps with recipes, stock via restock. No orders. */
export function seedWorkflow(db: Db): { steps: StepDef[]; res: Record<string, number> } {
  const res: Record<string, number> = {};
  for (const r of RESOURCES) {
    // Definitions only: the fixture keeps its own small stock levels and no thresholds.
    const row = db.insert(resources).values({ code: r.code, name: r.name, kind: r.kind, unit: r.unit })
      .returning({ id: resources.id }).get();
    res[r.code] = row.id;
  }
  const steps: StepDef[] = STEPS.map((s, i) => {
    const row = db.insert(stepsTable).values({
      code: s.code, name: s.name, sequence: i + 1, capacity: s.capacity, isInspection: s.isInspection,
    }).returning({ id: stepsTable.id }).get();
    const recipe = s.recipe.map(([code, quantityPerUnit]) => ({ resourceId: res[code], quantityPerUnit }));
    db.insert(recipeLines).values(recipe.map((l) => ({ stepId: row.id, ...l }))).run();
    return {
      id: row.id, code: s.code, name: s.name, sequence: i + 1, capacity: s.capacity,
      isInspection: s.isInspection, recipe,
    };
  });
  const ctx = { actor: null, now: new Date('2026-01-01T00:00:00.000Z') };
  for (const [code, quantity] of [['TI64', 10], ['ARGON', 50], ['PACK', 20]] as const) {
    const r = restock(db, { resourceId: res[code], quantity }, ctx);
    if (!r.ok) throw new Error(r.error.message);
  }
  return { steps, res };
}
