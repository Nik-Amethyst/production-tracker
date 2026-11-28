import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { openDb, runMigrations, type Db } from '@/shared/db/client';
import { orders } from '@/shared/db/schema';
import { seedDemo } from '@/seed/seed';
import { listStations } from '@/modules/catalog';
import { capacityOf } from '@/modules/production';
import { assertStockReconciles } from '../helpers/db';

/**
 * Several processes ("users") on one SQLite file at once, each running real commands as fast as it
 * can on the same few orders and people. Within one Node process every command is a synchronous
 * transaction, so races there are impossible; across processes they are real (a second server
 * instance, a script, a restart overlapping a request). The design must turn every collision into
 * a refusal ("This order changed", "already working on …") and never into an error or a broken
 * invariant.
 */
type Outcome = { ok: number; refused: Record<string, number>; thrown: string[] };

const WORKERS = 4;
const OPS = 150;

let dir: string;
let file: string;
let db: Db;
let outcomes: Outcome[];

function runWorker(n: number): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const bin = path.join(process.cwd(), 'node_modules/.bin/tsx');
    const child = spawn(bin, ['tests/race/worker.ts', file, String(n), String(OPS)], { cwd: process.cwd() });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`worker ${n} exited ${code}: ${stderr}`));
      resolve(JSON.parse(stdout.trim().split('\n').at(-1)!) as Outcome);
    });
  });
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'races-'));
  file = path.join(dir, 'race.db');
  db = openDb(file);
  runMigrations(db);
  seedDemo(db, new Date());
  outcomes = await Promise.all(Array.from({ length: WORKERS }, (_, i) => runWorker(i + 1)));
}, 120_000);

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe(`${WORKERS} processes × ${OPS} commands on one database`, () => {
  it('never throws: every collision comes back as a refusal', () => {
    expect(outcomes.flatMap((o) => o.thrown)).toEqual([]);
  });

  it('really collided: some commands were refused as stale or taken, and work still got done', () => {
    const refused = (code: string) => outcomes.reduce((n, o) => n + (o.refused[code] ?? 0), 0);
    expect(outcomes.reduce((n, o) => n + o.ok, 0)).toBeGreaterThan(WORKERS * 10);
    expect(refused('STALE_VERSION') + refused('LABOUR_UNAVAILABLE') + refused('MACHINE_UNAVAILABLE')).toBeGreaterThan(0);
  });

  it('no station is over capacity, and no person or machine is on two steps', () => {
    const working = db.select().from(orders)
      .where(and(eq(orders.status, 'ACTIVE'), eq(orders.stage, 'IN_PROGRESS'))).all();
    for (const s of listStations(db, { includeArchived: true })) {
      const cap = capacityOf(db, s);
      if (cap !== null) expect(working.filter((o) => o.currentStepId === s.id).length, s.name).toBeLessThanOrEqual(cap);
    }
    const machines = working.map((o) => o.machineId).filter((id) => id !== null);
    expect(new Set(machines).size).toBe(machines.length);
    const people = working.map((o) => o.labourId).filter((id) => id !== null);
    expect(new Set(people).size).toBe(people.length);
    expect(working.every((o) => o.labourId !== null)).toBe(true);
  });

  it('stock still reconciles with the ledger, and order codes are unique', () => {
    assertStockReconciles(db);
    const codes = db.select({ code: orders.code }).from(orders).all().map((o) => o.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});
