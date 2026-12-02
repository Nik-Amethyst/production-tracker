import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appMeta, customers, products, uoms, users } from '@/shared/db/schema';
import { dbPathFor, getDbFor, openDbKey, setOpenDbKey } from '@/shared/db/client';
import { createTestDb } from '../helpers/db';
import { getLoadedDataset, prepareWorkspace, seedDemo, workspaceSummary } from '@/seed/seed';
import { openSessionAs, userForSession } from '@/modules/identity';

const now = new Date('2026-12-02T08:00:00.000Z');

describe('prepareWorkspace (ADR-53)', () => {
  it('makes an empty factory: standard units and the staff accounts, nothing else', () => {
    const db = createTestDb();
    prepareWorkspace(db, now);
    expect(db.select().from(uoms).all().map((u) => u.code)).toEqual(['kg', 'g', 'L', 'mL', 'pcs', 'box', 'h', 'min']);
    expect(db.select().from(products).all()).toEqual([]);
    expect(db.select().from(users).all().map((u) => u.username)).toEqual(['admin', 'planner', 'operator', 'qa']);
    expect(workspaceSummary(db)).toEqual({ products: 0, orders: 0 });
  });

  it('opening it again keeps what was added; emptying it starts over', () => {
    const db = createTestDb();
    prepareWorkspace(db, now);
    db.insert(customers).values({ code: 'RIVER', name: 'Riverside Clinic' }).run();
    prepareWorkspace(db, now);
    expect(db.select().from(customers).all()).toHaveLength(1);
    expect(db.select().from(uoms).all()).toHaveLength(8);

    prepareWorkspace(db, now, true);
    expect(db.select().from(customers).all()).toEqual([]);
    expect(db.select().from(uoms).all()).toHaveLength(8);
    expect(db.select().from(users).all()).toHaveLength(4);
  });

  it('empties a workspace holding a whole demo factory, customer accounts included', () => {
    const db = createTestDb();
    seedDemo(db, now, 'dental');
    prepareWorkspace(db, now, true);
    expect(workspaceSummary(db)).toEqual({ products: 0, orders: 0 });
    expect(db.select().from(users).all().every((u) => u.role !== 'CUSTOMER')).toBe(true);
    expect(db.select().from(appMeta).all().map((m) => m.key)).toEqual(['workspace_created_at']);
  });
});

describe('the loaded data set is recorded', () => {
  it('getLoadedDataset names the data set seedDemo loaded', () => {
    const db = createTestDb();
    expect(getLoadedDataset(db)).toBeNull();
    seedDemo(db, now, 'dental');
    expect(getLoadedDataset(db)).toBe('dental');
  });
});

describe('openSessionAs', () => {
  it('signs in as the same username in the other database, else its admin; never a customer', () => {
    const db = createTestDb();
    prepareWorkspace(db, now);
    const same = openSessionAs(db, 'planner', now)!;
    expect(userForSession(db, same.token, now)?.username).toBe('planner');
    const fallback = openSessionAs(db, 'someone-new', now)!;
    expect(userForSession(db, fallback.token, now)?.username).toBe('admin');
  });
});

describe('database files', () => {
  const saved = process.env.DB_PATH;
  afterEach(() => {
    process.env.DB_PATH = saved;
    const g = globalThis as unknown as { __mfgDbs?: Map<string, unknown>; __mfgOpen?: string };
    g.__mfgDbs = undefined;
    g.__mfgOpen = undefined;
  });

  it('each workspace is its own file next to the demo one, and the open one survives a restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'));
    process.env.DB_PATH = path.join(dir, 'app.db');
    const g = globalThis as unknown as { __mfgDbs?: Map<string, unknown>; __mfgOpen?: string };
    g.__mfgDbs = undefined;
    g.__mfgOpen = undefined;
    expect(dbPathFor('workspace-2')).toBe(path.join(dir, 'app-workspace-2.db'));
    expect(openDbKey()).toBe('demo');
    prepareWorkspace(getDbFor('workspace-2'), now);
    expect(fs.existsSync(path.join(dir, 'app-workspace-2.db'))).toBe(true);
    setOpenDbKey('workspace-2');
    g.__mfgOpen = undefined; // a restart reads the saved choice
    expect(openDbKey()).toBe('workspace-2');
    fs.writeFileSync(path.join(dir, 'app.db.open'), 'nonsense');
    g.__mfgOpen = undefined;
    expect(openDbKey()).toBe('demo');
  });

  it('remembering the open database works before its folder exists (a first start)', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-')), 'not-yet', 'data');
    process.env.DB_PATH = path.join(dir, 'app.db');
    const g = globalThis as unknown as { __mfgDbs?: Map<string, unknown>; __mfgOpen?: string };
    g.__mfgDbs = undefined;
    g.__mfgOpen = undefined;
    setOpenDbKey('demo');
    expect(fs.readFileSync(path.join(dir, 'app.db.open'), 'utf8')).toBe('demo');
    fs.writeFileSync(path.join(dir, 'app.db.open'), 'nonsense');
    g.__mfgOpen = undefined;
    expect(openDbKey()).toBe('demo');
  });
});
