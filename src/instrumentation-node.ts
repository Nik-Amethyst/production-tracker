import { DB_KEYS, dbExists, getDbFor, setOpenDbKey } from '@/shared/db/client';
import { bootstrap } from '@/seed/seed';
import { DEFAULT_DATASET, isDatasetKey } from '@/seed/dataset-options';

/**
 * Node runtime only (better-sqlite3): migrate, then seed per SEED_MODE (default 'if-empty') with
 * the SEED_DATASET data set (ADR-51; default 'classic').
 */
export function bootstrapFromEnv(): void {
  const wanted = process.env.SEED_DATASET?.trim() || DEFAULT_DATASET;
  if (!isDatasetKey(wanted)) console.warn(`[seed] Unknown SEED_DATASET "${wanted}": using ${DEFAULT_DATASET}`);
  // Seeding is for the demo database only; a workspace (ADR-53) is migrated when it is opened.
  const always = process.env.SEED_MODE === 'always';
  // A full reset on start opens the demo data again; workspaces keep their files (ADR-53).
  if (always) setOpenDbKey('demo');
  bootstrap(
    getDbFor('demo'), always ? 'always' : 'if-empty', new Date(),
    isDatasetKey(wanted) ? wanted : DEFAULT_DATASET,
  );
}

/** Bring workspaces made by an earlier version up to the current schema (ADR-53). */
export function migrateWorkspaces(): void {
  for (const key of DB_KEYS) if (key !== 'demo' && dbExists(key)) getDbFor(key);
}
