import { getDb } from '@/shared/db/client';
import { bootstrap } from '@/seed/seed';

/** Node runtime only (better-sqlite3): migrate, then seed per SEED_MODE (default 'if-empty'). */
export function bootstrapFromEnv(): void {
  bootstrap(getDb(), process.env.SEED_MODE === 'always' ? 'always' : 'if-empty', new Date());
}
