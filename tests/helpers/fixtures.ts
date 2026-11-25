import { recipeLines, resources, steps as stepsTable } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import { restock } from '@/modules/inventory';
import type { StepDef } from '@/modules/production';

const RESOURCES = [
  { code: 'TI64', name: 'Ti-6Al-4V powder', kind: 'MATERIAL', unit: 'kg' },
  { code: 'ARGON', name: 'Argon gas', kind: 'MATERIAL', unit: 'm³' },
  { code: 'PACK', name: 'Sterile packaging kit', kind: 'MATERIAL', unit: 'kit' },
  { code: 'SLM', name: 'SLM printer', kind: 'MACHINE', unit: 'h' },
  { code: 'FURNACE', name: 'Heat-treatment furnace', kind: 'MACHINE', unit: 'h' },
  { code: 'CNC', name: 'CNC machine', kind: 'MACHINE', unit: 'h' },
  { code: 'CMM', name: 'CMM machine', kind: 'MACHINE', unit: 'h' },
  { code: 'STERI', name: 'Sterilisation cycle', kind: 'MACHINE', unit: 'cycle' },
  { code: 'ENG', name: 'Design engineer', kind: 'LABOUR', unit: 'h' },
  { code: 'TECH', name: 'Technician', kind: 'LABOUR', unit: 'h' },
  { code: 'QA', name: 'QA inspector', kind: 'LABOUR', unit: 'h' },
] as const;

const STEPS: {
  code: string; name: string; capacity: number; isInspection: boolean; recipe: [string, number][];
}[] = [
  { code: 'DESIGN', name: 'Design Review', capacity: 3, isInspection: false, recipe: [['ENG', 1.5]] },
  {
    code: 'PRINT', name: '3D Printing (SLM)', capacity: 2, isInspection: false,
    recipe: [['TI64', 0.6], ['ARGON', 2], ['SLM', 6], ['TECH', 0.5]],
  },
  { code: 'POST', name: 'Post-processing', capacity: 3, isInspection: false, recipe: [['FURNACE', 3], ['TECH', 1]] },
  { code: 'CNC', name: 'CNC Finishing', capacity: 2, isInspection: false, recipe: [['CNC', 1.5], ['TECH', 1]] },
  { code: 'QC', name: 'Quality Inspection', capacity: 2, isInspection: true, recipe: [['CMM', 0.5], ['QA', 1]] },
  {
    code: 'CLEAN', name: 'Cleaning & Sterilisation', capacity: 2, isInspection: false,
    recipe: [['STERI', 1], ['TECH', 0.5]],
  },
  { code: 'PACK', name: 'Packaging & Release', capacity: 3, isInspection: false, recipe: [['PACK', 1], ['TECH', 0.25]] },
];

/** §5.4 workflow: 11 resources, 7 steps with recipes, stock via restock. No orders. */
export function seedWorkflow(db: Db): { steps: StepDef[]; res: Record<string, number> } {
  const res: Record<string, number> = {};
  for (const r of RESOURCES) {
    const row = db.insert(resources).values({ ...r }).returning({ id: resources.id }).get();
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
