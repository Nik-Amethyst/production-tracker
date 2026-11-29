/**
 * One "user" in the multi-process race test (tests/integration/races.test.ts). It opens its own
 * connection to the shared database file and, for `ops` rounds, acts on whatever it finds: start a
 * waiting order with a qualified person (often one that another worker is also choosing), complete
 * an order in progress, or create a new order. Every outcome is counted; a thrown error (for example
 * SQLITE_BUSY) is a failure of the concurrency design, a refusal is the design working.
 *
 * Run: tsx tests/race/worker.ts <dbPath> <workerNo> <ops>
 * Prints one JSON line: { ok, refused: { CODE: n }, thrown: [messages] }.
 */
import { eq } from 'drizzle-orm';
import { openDb } from '@/shared/db/client';
import { orders } from '@/shared/db/schema';
import {
  completeStep, createOrder, getLabourOptions, getMachineOptions, getOrderRoute, startStep,
} from '@/modules/production';
import { listProducts } from '@/modules/catalog';
import { listCustomers } from '@/modules/customers';

const [dbPath, workerNo, opsArg] = process.argv.slice(2);
const db = openDb(dbPath);
const ops = Number(opsArg);
let seed = Number(workerNo) * 7919 + 17;
const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };

const out = { ok: 0, refused: {} as Record<string, number>, thrown: [] as string[] };
const ctx = () => ({ actor: `worker-${workerNo}`, now: new Date() });

function act() {
  const active = db.select().from(orders).where(eq(orders.status, 'ACTIVE')).all();
  const roll = rand(10);
  if (roll === 0 || active.length === 0) {
    const products = listProducts(db).filter((p) => p.orderable);
    const p = products[rand(products.length)];
    return createOrder(db, { productId: p.id, customerId: listCustomers(db)[0].id, caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2030-01-01', acceptShortage: true }, ctx());
  }
  // Everyone works the oldest orders first, so the workers collide on the same rows and people.
  const o = active.sort((a, b) => a.id - b.id)[rand(Math.min(3, active.length))];
  if (o.stage === 'WAITING') {
    const qualified = getLabourOptions(db).filter((l) => l.stationIds.includes(o.currentStepId!));
    if (qualified.length === 0) return null;
    // Prefer the first free person, like the dialog; sometimes pick a busy one on purpose.
    const free = qualified.filter((l) => l.busyOn === null);
    const who = free.length && rand(4) ? free[0] : qualified[rand(qualified.length)];
    // Same for the machine (ADR-34): the first free one of the step's type, sometimes a busy one.
    const step = getOrderRoute(db, o.id).find((s) => s.id === o.currentOperationId)!;
    const types = new Set(step.recipe.map((r) => r.resourceId));
    const fit = getMachineOptions(db).filter((m) => m.stationId === o.currentStepId && types.has(m.typeId));
    const freeM = fit.filter((m) => m.busyOn === null);
    const machine = fit.length === 0 ? null : (freeM.length && rand(4) ? freeM[0] : fit[rand(fit.length)]);
    return startStep(db, { orderId: o.id, version: o.version, labourId: who.id, machineId: machine?.id ?? null }, ctx());
  }
  const step = getOrderRoute(db, o.id).find((s) => s.id === o.currentOperationId)!;
  const actuals = step.recipe.map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
  return completeStep(db, { orderId: o.id, version: o.version, actuals }, ctx());
}

for (let i = 0; i < ops; i++) {
  try {
    const r = act();
    if (r === null) continue;
    if (r.ok) out.ok++;
    else out.refused[r.error.code] = (out.refused[r.error.code] ?? 0) + 1;
  } catch (e) {
    out.thrown.push(e instanceof Error ? `${(e as { code?: string }).code ?? e.name}: ${e.message}` : String(e));
  }
}
process.stdout.write(`${JSON.stringify(out)}\n`);
