import { listStations } from '@/modules/catalog';
import type { Db, Tx } from '@/shared/db/client';
import { recipeLines } from './schema';
import type { StepDef } from './domain/machine';

export type WorkflowStation = Omit<StepDef, 'recipe'> & { description: string };

/**
 * The one global workflow every order runs through today: the stations that have recipe lines,
 * in sortOrder (archived ones included, so orders already there can finish). `sequence` is the
 * 1-based position in that list, so the engine sees no gaps. Task 4 replaces this with
 * per-product routes.
 */
export function workflowStations(db: Db | Tx): WorkflowStation[] {
  const used = new Set(db.select({ id: recipeLines.stepId }).from(recipeLines).all().map((l) => l.id));
  return listStations(db, { includeArchived: true }).filter((s) => used.has(s.id)).map((s, i) => ({
    id: s.id, code: s.code, name: s.name, sequence: i + 1, capacity: s.capacity,
    isInspection: s.isInspection, description: s.description,
  }));
}
