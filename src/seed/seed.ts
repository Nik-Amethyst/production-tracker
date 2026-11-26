/**
 * Demo seed and startup bootstrap.
 *
 * Documented exception to the module boundary: this file writes module tables directly, but
 * only for definitions (resources, steps, recipe lines) and the wipe. All order history and
 * every stock movement go through the public commands with a back-dated ctx.now, so the ledger,
 * stock caches and event log are consistent by construction.
 */
import { eq } from 'drizzle-orm';
import { runMigrations, type Db } from '@/shared/db/client';
import {
  appMeta, orderEvents, orders, recipeLines, resources, stockMovements, steps as stepsTable,
  uomConversions, uoms,
} from '@/shared/db/schema';
import type { Result } from '@/shared/result';
import { receive } from '@/modules/inventory';
import {
  cancelOrder, completeStep, createOrder, failInspection, startStep, type Ctx,
} from '@/modules/production';
import {
  ACTORS, CONVERSIONS, ORDERS, RESOURCES, STEPS, UOMS, actualPerUnit, type SeedOrder, type StepCode,
} from './data';

const HOUR = 3_600_000;
const HISTORY_DAYS = 12;
const SEEDED_AT = 'seeded_at';

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`Seed failed at ${what}: ${r.error.code} ${r.error.message}`);
  return r.value;
}

function localYmd(now: Date, plusDays: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + plusDays);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- definitions ----------

type Defs = { res: Record<string, number>; step: Record<StepCode, number> };

/** Insert the resources, steps and recipe lines (no stock — that goes through receive). */
export function insertDefinitions(db: Db): Defs {
  return db.transaction((tx) => {
    const uom: Record<string, number> = {};
    for (const u of UOMS) uom[u.code] = tx.insert(uoms).values(u).returning({ id: uoms.id }).get().id;
    const res: Record<string, number> = {};
    for (const r of RESOURCES) {
      res[r.code] = tx.insert(resources).values({
        code: r.code, name: r.name, kind: r.kind, uomId: uom[r.unit], lowStockThreshold: r.lowStockThreshold,
      }).returning({ id: resources.id }).get().id;
    }
    for (const c of CONVERSIONS) {
      tx.insert(uomConversions).values({
        fromUomId: uom[c.from], toUomId: uom[c.to], factor: c.factor,
        resourceId: c.resource ? res[c.resource] : null,
      }).run();
    }
    const step = {} as Record<StepCode, number>;
    STEPS.forEach((s, i) => {
      const id = tx.insert(stepsTable).values({
        code: s.code, name: s.name, sequence: i + 1, capacity: s.capacity,
        isInspection: s.isInspection, description: s.description,
      }).returning({ id: stepsTable.id }).get().id;
      step[s.code] = id;
      tx.insert(recipeLines).values(
        s.recipe.map(([code, quantityPerUnit]) => ({ stepId: id, resourceId: res[code], quantityPerUnit })),
      ).run();
    });
    return { res, step };
  });
}

// ---------- history plan ----------

type Action =
  | { type: 'create' }
  | { type: 'start' }
  | { type: 'complete'; step: StepCode }
  | { type: 'fail'; to: StepCode; reason: string }
  | { type: 'cancel'; reason: string };

type Planned = { at: number; orderIndex: number; seq: number; action: Action };

/** The ordered list of commands for one order, each with a delay (h) after the previous one. */
function script(o: SeedOrder, orderIndex: number): { delayH: number; action: Action }[] {
  const out: { delayH: number; action: Action }[] = [{ delayH: 0, action: { type: 'create' } }];
  const wait = () => 2 + ((orderIndex + out.length) % 3);
  let reworked = false;
  for (let i = 0; i < STEPS.length; i++) {
    const s = STEPS[i];
    const stopHere = o.end.kind !== 'COMPLETED' && o.end.step === s.code && (!o.rework || reworked);
    if (stopHere && o.end.kind === 'AT' && o.end.stage === 'WAITING') return out;
    out.push({ delayH: wait(), action: { type: 'start' } });
    if (stopHere) {
      if (o.end.kind === 'CANCELLED') out.push({ delayH: 3, action: { type: 'cancel', reason: o.end.reason } });
      return out;
    }
    if (s.isInspection && o.rework && !reworked) {
      reworked = true;
      out.push({ delayH: s.hours, action: { type: 'fail', to: o.rework.to, reason: o.rework.reason } });
      i = STEPS.findIndex((x) => x.code === o.rework!.to) - 1;
      continue;
    }
    out.push({ delayH: s.hours, action: { type: 'complete', step: s.code } });
  }
  return out;
}

function plan(start: number, now: Date): Planned[] {
  const all: Planned[] = [];
  ORDERS.forEach((o, orderIndex) => {
    let at = start + o.createdAtHour * HOUR;
    script(o, orderIndex).forEach(({ delayH, action }, seq) => {
      at += delayH * HOUR;
      if (at > now.getTime()) throw new Error(`Seed plan for order ${orderIndex + 1} runs past now`);
      all.push({ at, orderIndex, seq, action });
    });
  });
  return all.sort((a, b) => a.at - b.at || a.orderIndex - b.orderIndex || a.seq - b.seq);
}

// ---------- seed ----------

function wipe(db: Db): void {
  db.delete(orderEvents).run();
  db.delete(stockMovements).run();
  db.delete(orders).run();
  db.delete(recipeLines).run();
  db.delete(stepsTable).run();
  db.delete(uomConversions).run();
  db.delete(resources).run();
  db.delete(uoms).run();
  db.delete(appMeta).run();
  // sqlite_sequence is deliberately kept: ids are never reused after a reset, so a stale tab
  // acting on an old order id gets "Order not found" instead of hitting a different new order.
}

/**
 * Wipe all module tables + app_meta, then seed definitions, stock and 12 days of order history —
 * all in one transaction, so a failure anywhere leaves the previous data (and seeded_at) intact.
 * The commands' own transactions nest inside it as savepoints (better-sqlite3), so a refused
 * command still rolls back only itself.
 */
export function seedDemo(db: Db, now: Date): void {
  db.transaction(() => seedInTransaction(db, now));
}

function seedInTransaction(db: Db, now: Date): void {
  wipe(db);
  const defs = insertDefinitions(db);
  const start = now.getTime() - HISTORY_DAYS * HOUR * 24;

  for (const r of RESOURCES) {
    if (r.initialStock === null) continue;
    // Temporary until receipts arrive: opening stock goes through receive with the receipt fields null.
    must(db.transaction((tx) => receive(
      tx, [{ resourceId: defs.res[r.code], quantity: r.initialStock! }],
      { receiptId: null, receiptCode: null, actor: 'Somchai', at: new Date(start).toISOString() },
    )), `receive ${r.code}`);
  }

  const ids: number[] = [];
  const version = (orderIndex: number) =>
    db.select({ v: orders.version }).from(orders).where(eq(orders.id, ids[orderIndex])).get()!.v;
  const recipeOf = (code: StepCode) => STEPS.find((s) => s.code === code)!;

  for (const p of plan(start, now)) {
    const o = ORDERS[p.orderIndex];
    const ctx: Ctx = { actor: ACTORS[(p.orderIndex + p.seq) % ACTORS.length], now: new Date(p.at) };
    const what = `order ${p.orderIndex + 1} ${p.action.type}`;
    const a = p.action;
    const actuals = (code: StepCode) => recipeOf(code).recipe.map(([res, qpu]) => ({
      resourceId: defs.res[res], quantity: actualPerUnit(p.orderIndex, code, res, qpu) * o.quantity,
    }));
    switch (a.type) {
      case 'create':
        ids[p.orderIndex] = must(createOrder(db, {
          product: o.product, caseRef: o.caseRef, quantity: o.quantity, priority: o.priority,
          dueDate: localYmd(now, o.dueInDays),
        }, ctx), what).id;
        break;
      case 'start':
        must(startStep(db, { orderId: ids[p.orderIndex], version: version(p.orderIndex) }, ctx), what);
        break;
      case 'complete':
        must(completeStep(db, {
          orderId: ids[p.orderIndex], version: version(p.orderIndex), actuals: actuals(a.step),
        }, ctx), what);
        break;
      case 'fail':
        must(failInspection(db, {
          orderId: ids[p.orderIndex], version: version(p.orderIndex), actuals: actuals('QC'),
          reworkStepId: defs.step[a.to], reason: a.reason,
        }, ctx), what);
        break;
      case 'cancel':
        must(cancelOrder(db, { orderId: ids[p.orderIndex], version: version(p.orderIndex), reason: a.reason }, ctx), what);
        break;
    }
  }

  db.insert(appMeta).values({ key: SEEDED_AT, value: now.toISOString() }).run();
}

/** Not seeded yet: seeded_at is written last, in the same transaction as everything else. */
export function isEmpty(db: Db): boolean {
  return getSeededAt(db) === null;
}

export function getSeededAt(db: Db): string | null {
  return db.select().from(appMeta).where(eq(appMeta.key, SEEDED_AT)).get()?.value ?? null;
}

/** Run migrations, then seed when mode is 'always' or the database was never (fully) seeded. */
export function bootstrap(db: Db, mode: 'if-empty' | 'always', now: Date): void {
  runMigrations(db);
  if (mode === 'always' || isEmpty(db)) seedDemo(db, now);
}
