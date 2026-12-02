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

/**
 * Which database is open (ADR-53): the demo copy, which Change demo data reloads, or one of three
 * workspaces an interviewer fills from empty and keeps. Each is its own SQLite file next to the
 * demo one (`app.db`, `app-workspace-1.db`, …); a small `<demo file>.open` file remembers the choice.
 */
export const DB_KEYS = ['demo', 'workspace-1', 'workspace-2', 'workspace-3'] as const;
export type DbKey = (typeof DB_KEYS)[number];
export const isDbKey = (v: unknown): v is DbKey => typeof v === 'string' && (DB_KEYS as readonly string[]).includes(v);

const g = globalThis as unknown as { __mfgDbs?: Map<DbKey, Db>; __mfgOpen?: DbKey };

const demoPath = () => process.env.DB_PATH ?? './data/app.db';
/** In-memory databases (tests) have no files to switch between: only the demo one exists. */
export const hasWorkspaces = () => demoPath() !== ':memory:';

export function dbPathFor(key: DbKey): string {
  const base = demoPath();
  if (key === 'demo' || !hasWorkspaces()) return base;
  const ext = path.extname(base);
  return path.join(path.dirname(base), `${path.basename(base, ext)}-${key}${ext || '.db'}`);
}

const openFile = () => `${demoPath()}.open`;

/** The database every request uses right now. */
export function openDbKey(): DbKey {
  if (!hasWorkspaces()) return 'demo';
  if (g.__mfgOpen === undefined) {
    let saved: string | undefined;
    try { saved = fs.readFileSync(openFile(), 'utf8').trim(); } catch { saved = undefined; }
    g.__mfgOpen = isDbKey(saved) ? saved : 'demo';
  }
  return g.__mfgOpen;
}

/** Make `key` the database every request uses, and remember it across restarts. */
export function setOpenDbKey(key: DbKey): void {
  if (!hasWorkspaces()) return;
  // On a fresh machine this can run before any database is opened, so the folder may not exist yet.
  fs.mkdirSync(path.dirname(path.resolve(openFile())), { recursive: true });
  fs.writeFileSync(openFile(), key);
  g.__mfgOpen = key;
}

/** Whether a workspace's file exists yet (it is made the first time it is opened). */
export const dbExists = (key: DbKey) => key === 'demo' || fs.existsSync(dbPathFor(key));

/** The connection for one database, opened once per process; a workspace is migrated on first open. */
export function getDbFor(key: DbKey): Db {
  g.__mfgDbs ??= new Map();
  let db = g.__mfgDbs.get(key);
  if (!db) {
    const p = dbPathFor(key);
    if (p !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(p)), { recursive: true });
    db = openDb(p);
    if (key !== 'demo') runMigrations(db);
    g.__mfgDbs.set(key, db);
  }
  return db;
}

/** The open database (see openDbKey). */
export function getDb(): Db {
  return getDbFor(openDbKey());
}

export function runMigrations(db: Db): void {
  migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
}
