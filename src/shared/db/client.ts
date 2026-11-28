import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;
/** Drizzle's sync transaction handle (what db.transaction passes to its callback). */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function openDb(dbPath: string): Db {
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  // Another connection writing (a second instance, a script): wait for it instead of failing
  // at once with SQLITE_BUSY (ADR-33).
  sqlite.pragma('busy_timeout = 5000');
  return drizzle(sqlite, { schema });
}

const g = globalThis as unknown as { __mfgDb?: Db };

export function getDb(): Db {
  if (!g.__mfgDb) {
    const p = process.env.DB_PATH ?? './data/app.db';
    if (p !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
    g.__mfgDb = openDb(p);
  }
  return g.__mfgDb;
}

export function runMigrations(db: Db): void {
  migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
}
