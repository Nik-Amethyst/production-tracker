import { and, eq, inArray, max } from 'drizzle-orm';
import { z } from 'zod';
import { bomLines, machines, products, sopOperationResources, sopOperations, stations } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import { checkVersion, versionField } from '@/shared/versioned';
import { codeSchema, nameSchema } from '@/shared/codes';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT } from '@/shared/limits';
import type { Db, Tx } from '@/shared/db/client';
import { deleteProductItem, getResourcesByIds, hasStockHistory, productItemId, upsertProductItem } from '@/modules/inventory';
import { assignMachines, type BusyOn } from './machines';
import type { PeriodUnit } from '@/shared/dates';

export type Ctx = { actor: string | null; now: Date };

const STALE_PRODUCT = 'This product changed — refreshed.';
const inUse = (name: string) => err('IN_USE', `${name} is in use — archive it instead.`);

function invalid(input: unknown, schema: z.ZodType): Result<never> | null {
  const p = schema.safeParse(input);
  if (p.success) return null;
  const issue = p.error.issues[0];
  return err('INVALID_INPUT', issue.message, issue.path.length ? String(issue.path[0]) : undefined);
}

const description = z.string().max(MAX_TEXT, `Description must be ${MAX_TEXT} characters or fewer`);

// ---------- stations ----------

export const CAPACITY_MODES = ['MACHINES', 'LABOUR', 'FIXED', 'UNLIMITED'] as const;
export type CapacityMode = (typeof CAPACITY_MODES)[number];

const capacityNumber = z.number('Capacity must be a number').int('Capacity must be a whole number')
  .min(1, 'Capacity must be from 1 to 20').max(20, 'Capacity must be from 1 to 20');
const stationFields = {
  name: nameSchema,
  /** ADR-34: what limits the station. Omitted means "the number in capacity" (FIXED). */
  capacityMode: z.enum(CAPACITY_MODES, 'Choose how capacity is set').default('FIXED'),
  /** Required for FIXED; for the other modes it is kept but not used. */
  capacity: capacityNumber.optional(),
  isInspection: z.boolean('Inspection must be yes or no'),
  /** ADR-43: the customer approves the work of this step before the order moves on. */
  needsApproval: z.boolean('Customer approval must be yes or no').default(false),
  description: description.default(''),
  /** The machines the dialog showed, ticked or not (ADR-34); omitted leaves machines as they are. */
  machines: z.array(z.object({ id: z.number().int(), here: z.boolean() })).optional(),
};
const fixedNeedsNumber = (v: { capacityMode: CapacityMode; capacity?: number }) => v.capacityMode !== 'FIXED' || v.capacity !== undefined;
const needNumber = { message: 'Capacity must be from 1 to 20', path: ['capacity'] };
const createStationSchema = z.object({
  code: codeSchema, ...stationFields, sortOrder: z.number().int('Order must be a whole number').optional(),
}).refine(fixedNeedsNumber, needNumber);
const updateStationSchema = z.object({
  id: z.number().int(), ...stationFields, sortOrder: z.number('Order must be a whole number').int('Order must be a whole number'),
  ...versionField,
}).refine(fixedNeedsNumber, needNumber);

/** Machine assignment needs to know which machines are running a step (production's knowledge). */
export type StationOpts = { busyOn?: BusyOn };

export function createStation(db: Db, input: unknown, _ctx?: Ctx, opts: StationOpts = {}): Result<{ id: number }> {
  const bad = invalid(input, createStationSchema);
  if (bad) return bad;
  const { machines: picks, ...v } = createStationSchema.parse(input);
  return runCommand(db, (tx) => {
    if (tx.select().from(stations).where(eq(stations.code, v.code)).get()) {
      return err('INVALID_INPUT', `Code ${v.code} is already used`, 'code');
    }
    const sortOrder = v.sortOrder ?? (tx.select({ m: max(stations.sortOrder) }).from(stations).get()?.m ?? 0) + 1;
    const id = tx.insert(stations).values({ ...v, capacity: v.capacity ?? 1, sortOrder }).returning({ id: stations.id }).get().id;
    if (picks) {
      if (!opts.busyOn) throw new Error('createStation: machines needs busyOn');
      const a = assignMachines(tx, id, picks, opts.busyOn);
      if (!a.ok) return a;
    }
    return ok({ id });
  });
}

export function updateStation(
  db: Db,
  input: {
    id: number; name: string; capacityMode?: CapacityMode; capacity?: number; isInspection: boolean; needsApproval?: boolean; description: string;
    sortOrder: number; machines?: { id: number; here: boolean }[]; version?: number;
  },
  _ctx?: Ctx,
  opts: StationOpts = {},
): Result<void> {
  const bad = invalid(input, updateStationSchema);
  if (bad) return bad;
  const { id, version, machines: picks, ...v } = updateStationSchema.parse(input);
  return runCommand(db, (tx) => {
    const s = tx.select().from(stations).where(eq(stations.id, id)).get();
    if (!s) return err('NOT_FOUND', `Station ${id} not found`);
    const fresh = checkVersion(s.name, s.version, version);
    if (!fresh.ok) return fresh;
    if (picks) {
      if (!opts.busyOn) throw new Error('updateStation: machines needs busyOn');
      const a = assignMachines(tx, id, picks, opts.busyOn);
      if (!a.ok) return a;
    }
    tx.update(stations).set({ ...v, capacity: v.capacity ?? s.capacity, version: s.version + 1 }).where(eq(stations.id, id)).run();
    return ok(undefined);
  });
}

export function setStationActive(db: Db, input: { id: number; active: boolean }): Result<void> {
  return runCommand(db, (tx) => {
    if (!tx.select().from(stations).where(eq(stations.id, input.id)).get()) return err('NOT_FOUND', `Station ${input.id} not found`);
    tx.update(stations).set({ active: input.active }).where(eq(stations.id, input.id)).run();
    return ok(undefined);
  });
}

/** Does any product's SOP use this station? (Production orders are checked by the caller.) */
export function isStationUsed(db: Db | Tx, stationId: number): boolean {
  return !!db.select({ id: sopOperations.id }).from(sopOperations).where(eq(sopOperations.stationId, stationId)).get();
}

/** Does any product's SOP or BOM use this resource, or is any machine of this type (ADR-34)? */
export function isResourceUsed(db: Db | Tx, resourceId: number): boolean {
  return !!db.select({ id: sopOperationResources.id }).from(sopOperationResources)
    .where(eq(sopOperationResources.resourceId, resourceId)).get()
    || !!db.select({ id: bomLines.id }).from(bomLines).where(eq(bomLines.resourceId, resourceId)).get()
    || !!db.select({ id: machines.id }).from(machines).where(eq(machines.typeId, resourceId)).get();
}

/** Hard delete; `isReferencedElsewhere` covers production and history (orders, routes, movements, events). */
export function deleteStation(
  db: Db, input: { id: number }, isReferencedElsewhere: (stationId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const s = tx.select().from(stations).where(eq(stations.id, input.id)).get();
    if (!s) return err('NOT_FOUND', `Station ${input.id} not found`);
    if (isStationUsed(tx, s.id) || isReferencedElsewhere(s.id)) return inUse(s.name);
    if (tx.select({ id: machines.id }).from(machines).where(eq(machines.stationId, s.id)).get()) {
      return err('IN_USE', `${s.name} has machines — move them to another station or archive the station instead.`);
    }
    tx.delete(stations).where(eq(stations.id, s.id)).run();
    return ok(undefined);
  });
}

// ---------- products ----------

const productFields = { name: nameSchema, description: description.default('') };
const createProductSchema = z.object({ code: codeSchema, ...productFields });
const updateProductSchema = z.object({ id: z.number().int(), ...productFields, ...versionField });

export function createProduct(
  db: Db, input: { code: string; name: string; description: string }, ctx: Ctx,
): Result<{ id: number }> {
  const bad = invalid(input, createProductSchema);
  if (bad) return bad;
  const v = createProductSchema.parse(input);
  return runCommand(db, (tx) => {
    if (tx.select().from(products).where(eq(products.code, v.code)).get()) {
      return err('INVALID_INPUT', `Code ${v.code} is already used`, 'code');
    }
    const p = tx.insert(products).values({ ...v, revision: 0, updatedAt: ctx.now.toISOString() }).returning().get();
    // Its stock item (ADR-47), so other products can use it as a component.
    const item = upsertProductItem(tx, { productId: p.id, code: p.code, name: p.name, hasLot: p.hasLot, hasSerial: p.hasSerial, active: p.active });
    if (!item.ok) return item;
    return ok({ id: p.id });
  });
}

export function updateProduct(
  db: Db, input: { id: number; name: string; description: string; version?: number }, ctx?: Ctx,
): Result<void> {
  const bad = invalid(input, updateProductSchema);
  if (bad) return bad;
  const { id, version, ...v } = updateProductSchema.parse(input);
  return runCommand(db, (tx) => {
    const p = tx.select().from(products).where(eq(products.id, id)).get();
    if (!p) return err('NOT_FOUND', `Product ${id} not found`);
    const fresh = checkVersion(p.name, p.version, version);
    if (!fresh.ok) return fresh;
    tx.update(products).set({ ...v, version: p.version + 1, updatedAt: (ctx?.now ?? new Date()).toISOString() }).where(eq(products.id, id)).run();
    const item = upsertProductItem(tx, { productId: p.id, code: p.code, name: v.name, hasLot: p.hasLot, hasSerial: p.hasSerial, active: p.active });
    if (!item.ok) return item;
    return ok(undefined);
  });
}

export function setProductActive(db: Db, input: { id: number; active: boolean }, ctx?: Ctx): Result<void> {
  return runCommand(db, (tx) => {
    const p = tx.select().from(products).where(eq(products.id, input.id)).get();
    if (!p) return err('NOT_FOUND', `Product ${input.id} not found`);
    tx.update(products).set({ active: input.active, updatedAt: (ctx?.now ?? new Date()).toISOString() })
      .where(eq(products.id, input.id)).run();
    const item = upsertProductItem(tx, { productId: p.id, code: p.code, name: p.name, hasLot: p.hasLot, hasSerial: p.hasSerial, active: input.active });
    if (!item.ok) return item;
    return ok(undefined);
  });
}

/** Hard delete (with its SOP and BOM); `isReferencedElsewhere` covers production orders (required). */
export function deleteProduct(
  db: Db, input: { id: number }, isReferencedElsewhere: (productId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const p = tx.select().from(products).where(eq(products.id, input.id)).get();
    if (!p) return err('NOT_FOUND', `Product ${input.id} not found`);
    if (isReferencedElsewhere(p.id)) return inUse(p.name);
    // Another product's BOM uses it as a component (ADR-47).
    const item = productItemId(tx, p.id);
    if (item !== null && tx.select({ id: bomLines.id }).from(bomLines).where(eq(bomLines.resourceId, item)).get()) return inUse(p.name);
    // Its stock item was received, made or used: the ledger keeps pointing at it.
    if (item !== null && hasStockHistory(tx, item)) return inUse(p.name);
    const opIds = tx.select({ id: sopOperations.id }).from(sopOperations).where(eq(sopOperations.productId, p.id)).all().map((o) => o.id);
    if (opIds.length) tx.delete(sopOperationResources).where(inArray(sopOperationResources.operationId, opIds)).run();
    tx.delete(sopOperations).where(eq(sopOperations.productId, p.id)).run();
    tx.delete(bomLines).where(eq(bomLines.productId, p.id)).run();
    tx.delete(products).where(eq(products.id, p.id)).run();
    deleteProductItem(tx, p.id);
    return ok(undefined);
  });
}

// ---------- product definition ----------

export type ProductDefinition = {
  operations: {
    sequence: number; stationId: number; instructions: string;
    resources: { resourceId: number; quantityPerUnit: number }[];
  }[];
  bom: { resourceId: number; quantityPerUnit: number; operationSeq: number }[];
  /** ADR-35: how long a finished device lasts; null or omitted = no expiry date. */
  shelfLife?: ShelfLife | null;
  /** ADR-36, ADR-47: one lot number per finished order; omitted = yes. */
  hasLot?: boolean;
  /** ADR-36, ADR-47: a serial number per finished unit; omitted = no. */
  hasSerial?: boolean;
};
export type ShelfLife = { amount: number; unit: PeriodUnit };

const qty = z.number('Quantity must be a number').positive('Quantity must be greater than 0')
  .max(MAX_QTY, `Quantity must be ${MAX_QTY_TEXT} or less`);
const definitionSchema = z.object({
  operations: z.array(z.object({
    sequence: z.number('Sequence must be a number').int('Sequence must be a whole number'),
    stationId: z.number('Choose a station').int('Choose a station'),
    instructions: z.string().max(MAX_TEXT, `Instructions must be ${MAX_TEXT} characters or fewer`).default(''),
    resources: z.array(z.object({ resourceId: z.number().int('Choose a resource'), quantityPerUnit: qty })),
  })),
  bom: z.array(z.object({
    resourceId: z.number().int('Choose a material'), quantityPerUnit: qty,
    operationSeq: z.number('Choose an operation').int('Choose an operation'),
  })),
  shelfLife: z.object({
    amount: z.number('Shelf life must be a number').int('Shelf life must be a whole number')
      .min(1, 'Shelf life must be from 1 to 1000').max(1000, 'Shelf life must be from 1 to 1000'),
    unit: z.enum(['DAY', 'MONTH', 'YEAR'], 'Choose days, months or years'),
  }).nullish(),
  hasLot: z.boolean('Has lot must be yes or no').default(true),
  hasSerial: z.boolean('Has serial must be yes or no').default(false),
});
const saveSchema = z.object({ id: z.number().int(), revision: z.number().int(), definition: definitionSchema });

const bad = (message: string, field: string) => err('INVALID_INPUT', message, field);

/** The §4.2 rules, against the current stations and resources. */
function checkDefinition(tx: Tx, def: ProductDefinition, productId: number): Result<void> {
  const ops = def.operations;
  if (ops.length === 0) return bad('Add at least one operation', 'operations');
  const seqs = ops.map((o) => o.sequence).sort((a, b) => a - b);
  if (seqs.some((s, i) => s !== i + 1)) return bad('Operation sequences must run 1, 2, 3 … without gaps', 'operations');

  const stationIds = [...new Set(ops.map((o) => o.stationId))];
  const found = new Map(tx.select().from(stations).where(inArray(stations.id, stationIds)).all().map((s) => [s.id, s]));
  for (const o of ops) {
    const s = found.get(o.stationId);
    if (!s) return bad(`Operation ${o.sequence}: choose a station`, 'operations');
    if (!s.active) return bad(`Station ${s.name} is archived`, 'operations');
  }

  const ids = [...ops.flatMap((o) => o.resources.map((r) => r.resourceId)), ...def.bom.map((b) => b.resourceId)];
  const views = new Map(getResourcesByIds(tx, ids).map((r) => [r.id, r]));
  for (const o of ops) {
    const seen = new Set<number>();
    for (const l of o.resources) {
      const r = views.get(l.resourceId);
      if (!r) return bad(`Operation ${o.sequence}: choose a machine`, 'operations');
      if (r.kind === 'MATERIAL') return bad(`${r.name} is a material — put it in the BOM, not on an operation`, 'operations');
      if (!r.active) return bad(`${r.name} is archived`, 'operations');
      if (seen.has(l.resourceId)) return bad(`Operation ${o.sequence} lists ${r.name} twice`, 'operations');
      seen.add(l.resourceId);
    }
  }
  // Every product consumes material or components: a route with no BOM would never touch stock.
  if (def.bom.length === 0) return bad('Add at least one material to the BOM', 'bom');
  const seenBom = new Set<string>();
  for (const b of def.bom) {
    const r = views.get(b.resourceId);
    if (!r) return bad('Choose a material for every BOM line', 'bom');
    if (r.kind !== 'MATERIAL' && r.kind !== 'PRODUCT') return bad(`${r.name} is not a material — only materials and products go in the BOM`, 'bom');
    if (!r.active) return bad(`${r.name} is archived`, 'bom');
    // Components and serial-numbered materials are counted in whole units (ADR-47).
    if ((r.kind === 'PRODUCT' || r.hasSerial) && !Number.isInteger(b.quantityPerUnit)) {
      return bad(`${r.name} is counted in whole units — use a whole number`, 'bom');
    }
    if (r.kind === 'PRODUCT' && r.productId !== null && madeOf(tx, r.productId).has(productId)) {
      return bad(r.productId === productId ? 'A product cannot be a component of itself' : `${r.name} is made with this product — that would be a loop`, 'bom');
    }
    if (!seqs.includes(b.operationSeq)) return bad(`Choose an operation for ${r.name}`, 'bom');
    const key = `${b.resourceId}:${b.operationSeq}`;
    if (seenBom.has(key)) return bad(`${r.name} appears twice for operation ${b.operationSeq}`, 'bom');
    seenBom.add(key);
  }
  return ok(undefined);
}

/** The product and every product it is made of, all the way down (ADR-47). */
function madeOf(tx: Tx, productId: number, seen = new Set<number>()): Set<number> {
  if (seen.has(productId)) return seen;
  seen.add(productId);
  const ids = tx.select({ id: bomLines.resourceId }).from(bomLines).where(eq(bomLines.productId, productId)).all().map((b) => b.id);
  for (const r of getResourcesByIds(tx, ids)) if (r.kind === 'PRODUCT' && r.productId !== null) madeOf(tx, r.productId, seen);
  return seen;
}

/** Replace the SOP and BOM in one transaction, guarded by the product's revision. */
export function saveDefinition(
  db: Db, input: { id: number; revision: number; definition: ProductDefinition }, ctx: Ctx,
): Result<{ revision: number }> {
  const badInput = invalid(input, saveSchema);
  if (badInput) return badInput;
  const { id, revision, definition } = saveSchema.parse(input);
  return runCommand(db, (tx) => {
    const p = tx.select().from(products).where(eq(products.id, id)).get();
    if (!p) return err('NOT_FOUND', `Product ${id} not found`);
    if (p.revision !== revision) return err('STALE_VERSION', STALE_PRODUCT);
    const valid = checkDefinition(tx, definition, id);
    if (!valid.ok) return valid;

    const oldOps = tx.select({ id: sopOperations.id }).from(sopOperations).where(eq(sopOperations.productId, id)).all().map((o) => o.id);
    if (oldOps.length) tx.delete(sopOperationResources).where(inArray(sopOperationResources.operationId, oldOps)).run();
    tx.delete(sopOperations).where(eq(sopOperations.productId, id)).run();
    tx.delete(bomLines).where(eq(bomLines.productId, id)).run();

    for (const o of [...definition.operations].sort((a, b) => a.sequence - b.sequence)) {
      const opId = tx.insert(sopOperations).values({
        productId: id, sequence: o.sequence, stationId: o.stationId, instructions: o.instructions,
      }).returning({ id: sopOperations.id }).get().id;
      if (o.resources.length) {
        tx.insert(sopOperationResources).values(o.resources.map((r) => ({ operationId: opId, ...r }))).run();
      }
    }
    if (definition.bom.length) tx.insert(bomLines).values(definition.bom.map((b) => ({ productId: id, ...b }))).run();

    const next = p.revision + 1;
    const res = tx.update(products).set({
      revision: next, updatedAt: ctx.now.toISOString(),
      shelfLifeAmount: definition.shelfLife?.amount ?? null, shelfLifeUnit: definition.shelfLife?.unit ?? null,
      hasLot: definition.hasLot, hasSerial: definition.hasSerial,
    })
      .where(and(eq(products.id, id), eq(products.revision, revision))).run();
    if (res.changes === 0) return err('STALE_VERSION', STALE_PRODUCT);
    const item = upsertProductItem(tx, { productId: p.id, code: p.code, name: p.name, hasLot: definition.hasLot, hasSerial: definition.hasSerial, active: p.active });
    if (!item.ok) return item;
    return ok({ revision: next });
  });
}
