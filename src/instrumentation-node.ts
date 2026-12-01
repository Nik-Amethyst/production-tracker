import { getDb } from '@/shared/db/client';
import { bootstrap } from '@/seed/seed';
import { DEFAULT_DATASET, isDatasetKey } from '@/seed/dataset-options';

/**
 * Node runtime only (better-sqlite3): migrate, then seed per SEED_MODE (default 'if-empty') with
 * the SEED_DATASET data set (ADR-51; default 'classic').
 */
export function bootstrapFromEnv(): void {
  const wanted = process.env.SEED_DATASET?.trim() || DEFAULT_DATASET;
  if (!isDatasetKey(wanted)) console.warn(`[seed] Unknown SEED_DATASET "${wanted}": using ${DEFAULT_DATASET}`);
  bootstrap(
    getDb(), process.env.SEED_MODE === 'always' ? 'always' : 'if-empty', new Date(),
    isDatasetKey(wanted) ? wanted : DEFAULT_DATASET,
  );
}
