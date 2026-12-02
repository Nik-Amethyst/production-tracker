/**
 * Demo seed and startup bootstrap.
 *
 * Documented exception to the module boundary: this file writes module tables directly, but
 * only for definitions (units, resources, conversions) and the wipe. Stations and products go
 * through the catalog commands; all order history and every stock movement go through the public
 * commands with a back-dated ctx.now, so the ledger, stock caches and event log are consistent by
 * construction.
 *
 * Every write uses `db` — the one connection — and the whole seed runs inside one outer
 * `db.transaction`; each command's own transaction nests in it as a savepoint (better-sqlite3).
 */
import { eq, sql } from 'drizzle-orm';
import { runMigrations, type Db } from '@/shared/db/client';
import {
  appMeta, users, orderEvents, orderOperationLines, orderOperations, orders, purchaseReceipts, receiptLines, resources,
  stockMovements, uomConversions, uoms, lotHolds, labourers, labourRoles, labourRoleStations, machines, lotExpiries, deviceIds, customers, customerOrders, serialUnits,
} from '@/shared/db/schema';
import {
  bomLines, products, sopOperationResources, sopOperations, stations as stationsTable,
} from '@/shared/db/schema';
import type { Result } from '@/shared/result';
import { createReceipt, postReceipt } from '@/modules/purchasing';
import { createMachine, createProduct, createStation, saveDefinition } from '@/modules/catalog';
import { productItemId } from '@/modules/inventory';
import { createLabourer, createRole } from '@/modules/workforce';
import { createCustomer, listCustomers } from '@/modules/customers';
import { ensureDemoCustomer, ensureDemoUsers, resetCustomerAccounts } from '@/modules/identity';
import {
  approveStep, cancelOrder, completeStep, createCustomerOrder, createOrder, failInspection, getLabourOptions, getMachineOptions, getOrderRoute,
  shipCustomerOrder, startStep, type Ctx,
} from '@/modules/production';
import { productDefinition, productLines, type SeedOrder, type SeedProduct, type SeedReceipt } from './data';
import { CLASSIC, DATASETS, type SeedDataset } from './datasets';
import { DEFAULT_DATASET, isDatasetKey, type DatasetKey } from './dataset-options';

const HOUR = 3_600_000;
const HISTORY_DAYS = 12;
const SEEDED_AT = 'seeded_at';
/** Which demo data set is loaded (ADR-53), written with seeded_at. */
const DATASET = 'dataset';
/** When a workspace was made (ADR-53): it starts empty, so it has no seeded_at. */
const WORKSPACE_AT = 'workspace_created_at';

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

type Defs = {
  res: Record<string, number>; uom: Record<string, number>; step: Record<string, number>;
  product: Record<string, number>; customer: Record<string, number>;
};

/**
 * Units, resources and conversions (direct inserts), then stations and products through the
 * catalog commands. No stock — that goes through receipts. Runs as one transaction on `db`; inside
 * seedDemo it nests in the outer seed transaction as a savepoint.
 */
export function insertDefinitions(db: Db, d: SeedDataset = CLASSIC): Defs {
  return db.transaction(() => {
    const uom: Record<string, number> = {};
    for (const u of d.uoms) uom[u.code] = db.insert(uoms).values(u).returning({ id: uoms.id }).get().id;
    const res: Record<string, number> = {};
    for (const r of d.resources) {
      res[r.code] = db.insert(resources).values({
        code: r.code, name: r.name, kind: r.kind, uomId: uom[r.unit], lowStockThreshold: r.lowStockThreshold,
        hasExpiry: r.hasExpiry ?? false, hasLot: r.kind === 'MATERIAL',
      }).returning({ id: resources.id }).get().id;
    }
    for (const c of d.conversions) {
      db.insert(uomConversions).values({
        fromUomId: uom[c.from], toUomId: uom[c.to], factor: c.factor,
        resourceId: c.resource ? res[c.resource] : null,
      }).run();
    }
    const step: Record<string, number> = {};
    const ctx = { actor: null, now: new Date() };
    // Stations in board order (classic: SLS sits right after PRINT).
    d.stations.forEach((s, i) => {
      step[s.code] = must(createStation(db, {
        code: s.code, name: s.name, capacityMode: s.capacityMode ?? 'MACHINES', capacity: s.capacity,
        isInspection: s.isInspection, needsApproval: s.needsApproval ?? false, description: s.description, sortOrder: i + 1,
      }, ctx), `station ${s.code}`).id;
    });
    const product: Record<string, number> = {};
    for (const p of d.products) {
      const id = must(createProduct(db, { code: p.code, name: p.name, description: p.description }, ctx), `product ${p.code}`).id;
      must(saveDefinition(db, { id, revision: 0, definition: productDefinition(p, res, step, d) }, ctx), `definition ${p.code}`);
      product[p.code] = id;
      // Its stock item, so later products can use it as a component (ADR-47).
      res[p.code] = productItemId(db, id)!;
    }
    // Labour roles, the stations they work at, and the people (ADR-32), through the workforce commands.
    const role: Record<string, number> = {};
    for (const r of d.roles) {
      role[r.code] = must(createRole(db, {
        code: r.code, name: r.name, description: r.description, stationIds: r.stations.map((c) => step[c]),
      }), `role ${r.code}`).id;
    }
    for (const p of d.labour) must(createLabourer(db, { name: p.name, roleId: role[p.role] }), `labour ${p.name}`);
    const customer: Record<string, number> = {};
    for (const c of d.customers) customer[c.code] = must(createCustomer(db, c), `customer ${c.code}`).id;
    for (const m of d.machines) {
      must(createMachine(db, {
        code: m.code, name: m.name, typeId: res[m.type], stationId: m.station ? step[m.station] : null,
      }), `machine ${m.code}`);
    }
    return { res, uom, step, product, customer };
  });
}

function receiptInput(r: SeedReceipt, defs: Defs, at: Date, now: Date) {
  return {
    supplier: r.supplier, supplierRef: r.supplierRef, receivedDate: localYmd(at, 0), note: r.note,
    lines: r.lines.map((l) => ({
      resourceId: defs.res[l.resource], quantity: l.quantity, uomId: defs.uom[l.unit], lot: l.lot,
      expiresOn: l.expiresInDays === undefined ? null : localYmd(now, l.expiresInDays),
    })),
  };
}

/** Post a just-created draft (its version is still 0). */
function postById(db: Db, id: number, ctx: Ctx, what: string): void {
  must(postReceipt(db, { id, version: 0 }, ctx), what);
}

// ---------- history plan ----------

type Action =
  | { type: 'create' }
  | { type: 'start' }
  | { type: 'complete'; step: string }
  | { type: 'fail'; at: string; to: string; reason: string }
  | { type: 'cancel'; reason: string }
  | { type: 'approve' }
  /** Ship the order's customer order (ADR-50). */
  | { type: 'ship'; reference: string };

const productOf = (d: SeedDataset, o: SeedOrder<string>): SeedProduct<string> => d.products.find((p) => p.code === o.product)!;

type Planned = { at: number; orderIndex: number; seq: number; action: Action };

/** The ordered list of commands for one order along its product's route, each with a delay (h). */
function script(d: SeedDataset, o: SeedOrder<string>, orderIndex: number): { delayH: number; action: Action }[] {
  const out: { delayH: number; action: Action }[] = [{ delayH: 0, action: { type: 'create' } }];
  const wait = () => 2 + ((orderIndex + out.length) % 3);
  const route = productOf(d, o).route.map((code) => d.stations.find((s) => s.code === code)!);
  let reworked = false;
  for (let i = 0; i < route.length; i++) {
    const s = route[i];
    const stopHere = o.end.kind !== 'COMPLETED' && o.end.step === s.code && (!o.rework || reworked);
    if (stopHere && o.end.kind === 'AT' && o.end.stage === 'WAITING') return out;
    out.push({ delayH: wait(), action: { type: 'start' } });
    if (stopHere && o.end.kind === 'AT' && o.end.stage === 'APPROVAL') {
      out.push({ delayH: s.hours, action: { type: 'complete', step: s.code } });
      return out;
    }
    if (stopHere) {
      if (o.end.kind === 'CANCELLED') out.push({ delayH: 3, action: { type: 'cancel', reason: o.end.reason } });
      return out;
    }
    if (s.isInspection && o.rework && !reworked) {
      reworked = true;
      out.push({ delayH: s.hours, action: { type: 'fail', at: s.code, to: o.rework.to, reason: o.rework.reason } });
      i = route.findIndex((x) => x.code === o.rework!.to) - 1;
      continue;
    }
    out.push({ delayH: s.hours, action: { type: 'complete', step: s.code } });
    // ADR-43: the surgeon approves the design an hour later.
    if (s.needsApproval && i < route.length - 1) out.push({ delayH: 1, action: { type: 'approve' } });
  }
  return out;
}

function plan(d: SeedDataset, start: number, now: Date): Planned[] {
  const all: Planned[] = [];
  const lastAt: number[] = [];
  d.orders.forEach((o, orderIndex) => {
    let at = start + o.createdAtHour * HOUR;
    script(d, o, orderIndex).forEach(({ delayH, action }, seq) => {
      at += delayH * HOUR;
      if (at > now.getTime()) throw new Error(`Seed plan for order ${orderIndex + 1} runs past now`);
      all.push({ at, orderIndex, seq, action });
    });
    lastAt[orderIndex] = at;
  });
  // A customer order ships some hours after its last item finished (ADR-50).
  for (const s of d.shipments) {
    const items = d.orders.flatMap((o, i) => (o.customerOrder === s.customerOrder ? [i] : []));
    if (items.length === 0) throw new Error(`Seed shipment for unknown customer order ${s.customerOrder}`);
    const at = Math.max(...items.map((i) => lastAt[i])) + s.afterHours * HOUR;
    if (at > now.getTime()) throw new Error(`Seed shipment of ${s.customerOrder} runs past now`);
    all.push({ at, orderIndex: items[0], seq: Number.MAX_SAFE_INTEGER, action: { type: 'ship', reference: s.reference } });
  }
  return all.sort((a, b) => a.at - b.at || a.orderIndex - b.orderIndex || a.seq - b.seq);
}

// ---------- seed ----------

function wipe(db: Db): void {
  db.delete(orderEvents).run();
  db.delete(stockMovements).run();
  db.delete(serialUnits).run();
  db.delete(lotHolds).run();
  db.delete(lotExpiries).run();
  db.delete(receiptLines).run();
  db.delete(purchaseReceipts).run();
  db.delete(orderOperationLines).run();
  db.delete(orderOperations).run();
  db.delete(deviceIds).run();
  db.delete(orders).run();
  db.delete(customerOrders).run();
  db.delete(customers).run();
  db.delete(machines).run();
  db.delete(labourers).run();
  db.delete(labourRoleStations).run();
  db.delete(labourRoles).run();
  db.delete(sopOperationResources).run();
  db.delete(sopOperations).run();
  db.delete(bomLines).run();
  db.delete(products).run();
  db.delete(stationsTable).run();
  db.delete(uomConversions).run();
  db.delete(resources).run();
  db.delete(uoms).run();
  db.delete(appMeta).run();
  // sqlite_sequence is deliberately kept: ids are never reused after a reset, so a stale tab
  // acting on an old order id gets "Order not found" instead of hitting a different new order.
}

/**
 * Wipe all module tables + app_meta, then seed definitions, stock and 12 days of order history from
 * the chosen data set (ADR-51; default classic) — all in one transaction, so a failure anywhere
 * leaves the previous data (and seeded_at) intact. The commands' own transactions nest inside it as
 * savepoints (better-sqlite3), so a refused command still rolls back only itself.
 */
export function seedDemo(db: Db, now: Date, dataset: DatasetKey = DEFAULT_DATASET): void {
  if (!isDatasetKey(dataset)) throw new Error(`Unknown demo data set: ${String(dataset)}`);
  db.transaction(() => {
    seedInTransaction(db, now, DATASETS[dataset].data);
    db.insert(appMeta).values({ key: DATASET, value: dataset }).run();
  }, { behavior: 'immediate' });
}

function seedInTransaction(db: Db, now: Date, d: SeedDataset): void {
  wipe(db);
  const defs = insertDefinitions(db, d);
  // Every customer was just replaced, so customer accounts are too: only the demo one comes back (ADR-38).
  resetCustomerAccounts(db, defs.customer[d.demoCustomer], now);
  const MACHINE_TYPES = new Set(d.resources.filter((r) => r.kind === 'MACHINE').map((r) => defs.res[r.code]));
  const start = now.getTime() - HISTORY_DAYS * HOUR * 24;

  // PR-0001: the opening stock, one posted receipt with a lot per material.
  const opening = new Date(start);
  const openingId = must(createReceipt(db, {
    supplier: 'Initial stock count', supplierRef: '', receivedDate: localYmd(opening, 0), note: 'Opening stock',
    lines: d.openingLots.map((l) => {
      // A component (ADR-47) is counted in pieces.
      const r = d.resources.find((x) => x.code === l.resource) ?? { code: l.resource, unit: 'pcs' };
      return {
        resourceId: defs.res[r.code], quantity: l.quantity, uomId: defs.uom[r.unit], lot: l.lot,
        expiresOn: l.expiresInDays === undefined ? null : localYmd(now, l.expiresInDays),
      };
    }),
  }, { actor: 'Somchai', now: opening }), 'receipt PR-0001').id;
  postById(db, openingId, { actor: 'Somchai', now: opening }, 'post PR-0001');

  // Later posted receipts are applied in time order, between the order commands.
  const later = d.receipts.filter((r) => r.daysAgo !== null)
    .map((r) => ({ r, at: new Date(now.getTime() - r.daysAgo! * 24 * HOUR) }))
    .sort((x, y) => x.at.getTime() - y.at.getTime());
  const receiveDue = (until: number) => {
    while (later.length && later[0].at.getTime() <= until) {
      const { r, at } = later.shift()!;
      const ctx: Ctx = { actor: 'Somchai', now: at };
      const id = must(createReceipt(db, receiptInput(r, defs, at, now), ctx), 'receipt').id;
      postById(db, id, ctx, 'post receipt');
    }
  };

  const ids: number[] = [];
  const version = (orderIndex: number) =>
    db.select({ v: orders.version }).from(orders).where(eq(orders.id, ids[orderIndex])).get()!.v;

  // An order's customer: its own, else the customers in turn.
  const customerOf = (i: number) => d.orders[i].customer ?? d.customers[i % d.customers.length].code;
  for (const p of plan(d, start, now)) {
    receiveDue(p.at);
    const o = d.orders[p.orderIndex];
    const ctx: Ctx = { actor: d.actors[(p.orderIndex + p.seq) % d.actors.length], now: new Date(p.at) };
    const what = `order ${p.orderIndex + 1} ${p.action.type}`;
    const a = p.action;
    // The plan comes from the product's definition, which is exactly what the order copied.
    const actuals = (code: string) => productLines(productOf(d, o), code, d.stations).map(([res, qpu]) => ({
      resourceId: defs.res[res], quantity: d.actualPerUnit(p.orderIndex, code, res, qpu) * o.quantity,
    }));
    switch (a.type) {
      case 'create': {
        if (o.customerOrder !== undefined) {
          // One customer order (ADR-49) for all its items, created with the first; the others skip.
          if (ids[p.orderIndex] !== undefined) break;
          const group = d.orders.flatMap((x, i) => (x.customerOrder === o.customerOrder ? [i] : []));
          const made = must(createCustomerOrder(db, {
            customerId: defs.customer[customerOf(p.orderIndex)], caseRef: o.caseRef, dueDate: localYmd(now, o.dueInDays),
            priority: o.priority, acceptShortage: true,
            items: group.map((i) => ({ productId: defs.product[d.orders[i].product], quantity: d.orders[i].quantity })),
          }, ctx), what);
          group.forEach((i, k) => { ids[i] = made.orders[k].id; });
          break;
        }
        ids[p.orderIndex] = must(createOrder(db, {
          productId: defs.product[o.product], customerId: defs.customer[customerOf(p.orderIndex)], caseRef: o.caseRef, quantity: o.quantity, priority: o.priority,
          dueDate: localYmd(now, o.dueInDays),
          // History replays what people did: an order created while short was accepted then.
          acceptShortage: true,
        }, ctx), what).id;
        break;
      }
      case 'start': {
        // The first free person who may work at the order's current station, like the dialog's default.
        const cur = db.select({ s: orders.currentStepId, op: orders.currentOperationId }).from(orders)
          .where(eq(orders.id, ids[p.orderIndex])).get()!;
        const stationId = cur.s;
        const who = getLabourOptions(db).find((l) => l.busyOn === null && l.stationIds.includes(stationId!));
        if (!who) throw new Error(`Seed failed at ${what}: nobody free for station ${stationId}`);
        // And the first free machine of a type the step books, when it books one (ADR-34).
        const op = getOrderRoute(db, ids[p.orderIndex]).find((s) => s.id === cur.op)!;
        const types = new Set(op.recipe.map((r) => r.resourceId));
        const usesMachine = op.recipe.some((r) => MACHINE_TYPES.has(r.resourceId));
        const machine = usesMachine
          ? getMachineOptions(db).find((m) => m.busyOn === null && m.stationId === stationId && types.has(m.typeId))
          : undefined;
        if (usesMachine && !machine) throw new Error(`Seed failed at ${what}: no free machine at station ${stationId}`);
        must(startStep(db, {
          orderId: ids[p.orderIndex], version: version(p.orderIndex), labourId: who.id, machineId: machine?.id ?? null,
        }, ctx), what);
        break;
      }
      case 'complete':
        must(completeStep(db, {
          orderId: ids[p.orderIndex], version: version(p.orderIndex), actuals: actuals(a.step),
        }, ctx), what);
        break;
      case 'fail':
        must(failInspection(db, {
          orderId: ids[p.orderIndex], version: version(p.orderIndex), actuals: actuals(a.at),
          reworkOperationId: getOrderRoute(db, ids[p.orderIndex]).find((s) => s.stationId === defs.step[a.to])!.id,
          reason: a.reason,
        }, ctx), what);
        break;
      case 'approve':
        must(approveStep(db, { orderId: ids[p.orderIndex], version: version(p.orderIndex) },
          { ...ctx, actor: d.customers.find((c) => c.code === customerOf(p.orderIndex))!.contactName }), what);
        break;
      case 'ship': {
        const co = db.select({ code: customerOrders.code }).from(customerOrders)
          .innerJoin(orders, eq(orders.customerOrderId, customerOrders.id)).where(eq(orders.id, ids[p.orderIndex])).get()!;
        must(shipCustomerOrder(db, { code: co.code, reference: a.reference }, ctx), what);
        break;
      }
      case 'cancel':
        must(cancelOrder(db, { orderId: ids[p.orderIndex], version: version(p.orderIndex), reason: a.reason }, ctx), what);
        break;
    }
  }

  receiveDue(now.getTime());
  // Drafts are created last, left for the user to post.
  for (const r of d.receipts.filter((x) => x.daysAgo === null)) {
    must(createReceipt(db, receiptInput(r, defs, now, now), { actor: null, now }), 'draft receipt');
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

/**
 * Run migrations, then seed `dataset` (ADR-51) when mode is 'always' or the database was never
 * (fully) seeded.
 */
export function bootstrap(db: Db, mode: 'if-empty' | 'always', now: Date, dataset: DatasetKey = DEFAULT_DATASET): void {
  runMigrations(db);
  if (mode === 'always' || isEmpty(db)) seedDemo(db, now, dataset);
  // Users are not demo data: Reset demo keeps them, so it signs nobody out (ADR-30). A start with
  // SEED_MODE=always is a full reset, so it puts the demo accounts back too.
  ensureDemoUsers(db, now, mode === 'always');
  // The demo customer account (ADR-38), linked to its seeded customer when that exists: the demo
  // customer of whichever data set is in the database.
  const all = listCustomers(db, { includeArchived: true });
  const demo = Object.values(DATASETS).map((x) => all.find((c) => c.code === x.data.demoCustomer)).find((c) => c !== undefined);
  if (demo) ensureDemoCustomer(db, demo.id, now);
}

/** The demo data set in this database (ADR-53), or null if it was seeded before that was recorded. */
export function getLoadedDataset(db: Db): DatasetKey | null {
  const v = db.select().from(appMeta).where(eq(appMeta.key, DATASET)).get()?.value;
  return isDatasetKey(v) ? v : null;
}

/** Units every empty workspace starts with, so the first material can be added straight away. */
const WORKSPACE_UOMS = [
  { code: 'kg', name: 'Kilogram', dimension: 'MASS' },
  { code: 'g', name: 'Gram', dimension: 'MASS' },
  { code: 'L', name: 'Litre', dimension: 'VOLUME' },
  { code: 'mL', name: 'Millilitre', dimension: 'VOLUME' },
  { code: 'pcs', name: 'Pieces', dimension: 'COUNT' },
  { code: 'box', name: 'Box', dimension: 'COUNT' },
  { code: 'h', name: 'Hour', dimension: 'TIME' },
  { code: 'min', name: 'Minute', dimension: 'TIME' },
] as const;
const WORKSPACE_CONVERSIONS = [['kg', 'g', 1000], ['L', 'mL', 1000], ['h', 'min', 60]] as const;

/**
 * Get a workspace ready to open (ADR-53): on first use (or with `empty`, starting it over) it holds
 * only the standard units; the demo staff accounts are added if it has none, so the admin who
 * switches to it can be signed in there.
 */
export function prepareWorkspace(db: Db, now: Date, empty = false): void {
  runMigrations(db);
  db.transaction(() => {
    if (empty) {
      // Customer accounts belong to customers, which go with everything else.
      db.run(sql`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'CUSTOMER')`);
      db.delete(users).where(eq(users.role, 'CUSTOMER')).run();
      wipe(db);
    }
    if (db.select().from(appMeta).where(eq(appMeta.key, WORKSPACE_AT)).get()) return;
    const id: Record<string, number> = {};
    for (const u of WORKSPACE_UOMS) id[u.code] = db.insert(uoms).values(u).returning({ id: uoms.id }).get().id;
    for (const [from, to, factor] of WORKSPACE_CONVERSIONS) {
      db.insert(uomConversions).values({ fromUomId: id[from], toUomId: id[to], factor, resourceId: null }).run();
    }
    db.insert(appMeta).values({ key: WORKSPACE_AT, value: now.toISOString() }).run();
  }, { behavior: 'immediate' });
  ensureDemoUsers(db, now);
}

/** What a workspace holds, for the Change demo data dialog (ADR-53). */
export function workspaceSummary(db: Db): { products: number; orders: number } {
  return {
    products: db.select({ id: products.id }).from(products).all().length,
    orders: db.select({ id: orders.id }).from(orders).all().length,
  };
}
