import { and, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { resources, stockMovements, uomConversions, uoms } from './schema';
import { toUom, type Conversion, type Uom } from './convert';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import { checkVersion, versionField } from '@/shared/versioned';
import { codeSchema, nameSchema, uomCodeSchema } from '@/shared/codes';
import { MAX_QTY, MAX_QTY_TEXT, MAX_TEXT } from '@/shared/limits';
import type { Db, Tx } from '@/shared/db/client';

export type MasterCtx = { actor: string | null; now: Date };

const inUse = (name: string) => err('IN_USE', `${name} is in use — archive it instead.`);

function invalid(input: unknown, schema: z.ZodType): Result<never> | null {
  const p = schema.safeParse(input);
  if (p.success) return null;
  const issue = p.error.issues[0];
  return err('INVALID_INPUT', issue.message, issue.path.length ? String(issue.path[0]) : undefined);
}

const DIMENSIONS = ['MASS', 'VOLUME', 'COUNT', 'TIME'] as const;
const description = z.string().max(MAX_TEXT, `Description must be ${MAX_TEXT} characters or fewer`);

// ---------- units ----------

export function listUoms(db: Db | Tx, opts: { includeArchived?: boolean } = {}): Uom[] {
  return db.select().from(uoms).all().filter((u) => opts.includeArchived || u.active)
    .sort((a, b) => a.code.localeCompare(b.code)).map(toUom);
}

const uomSchema = z.object({
  code: uomCodeSchema, name: nameSchema, dimension: z.enum(DIMENSIONS, 'Choose a dimension'),
});

export function createUom(db: Db, input: unknown, _ctx?: MasterCtx): Result<{ id: number }> {
  const bad = invalid(input, uomSchema);
  if (bad) return bad;
  const v = uomSchema.parse(input);
  return runCommand(db, (tx) => {
    if (tx.select().from(uoms).where(eq(uoms.code, v.code)).get()) {
      return err('INVALID_INPUT', `Unit ${v.code} already exists`, 'code');
    }
    return ok({ id: tx.insert(uoms).values(v).returning({ id: uoms.id }).get().id });
  });
}

export function updateUom(
  db: Db, input: { id: number; name: string; dimension: string; version?: number }, _ctx?: MasterCtx,
): Result<void> {
  const bad = invalid(input, uomSchema.omit({ code: true }).extend({ id: z.number(), ...versionField }));
  if (bad) return bad;
  const v = z.object({ id: z.number(), name: nameSchema, dimension: z.enum(DIMENSIONS), ...versionField }).parse(input);
  return runCommand(db, (tx) => {
    const u = tx.select().from(uoms).where(eq(uoms.id, v.id)).get();
    if (!u) return err('NOT_FOUND', `Unit ${v.id} not found`);
    const fresh = checkVersion(`Unit ${u.code}`, u.version, v.version);
    if (!fresh.ok) return fresh;
    if (u.dimension !== v.dimension && uomUsed(tx, v.id)) {
      return err('INVALID_INPUT', `${u.code} is in use — its dimension cannot change`, 'dimension');
    }
    tx.update(uoms).set({ name: v.name, dimension: v.dimension, version: u.version + 1 }).where(eq(uoms.id, v.id)).run();
    return ok(undefined);
  });
}

export function setUomActive(db: Db, input: { id: number; active: boolean }): Result<void> {
  return runCommand(db, (tx) => {
    if (!tx.select().from(uoms).where(eq(uoms.id, input.id)).get()) return err('NOT_FOUND', `Unit ${input.id} not found`);
    tx.update(uoms).set({ active: input.active }).where(eq(uoms.id, input.id)).run();
    return ok(undefined);
  });
}

function uomUsed(tx: Tx, id: number): boolean {
  return !!tx.select({ id: resources.id }).from(resources).where(eq(resources.uomId, id)).get()
    || !!tx.select({ id: uomConversions.id }).from(uomConversions)
      .where(or(eq(uomConversions.fromUomId, id), eq(uomConversions.toUomId, id))).get();
}

/**
 * `isReferencedElsewhere` covers tables in other modules (purchasing receipt lines); inventory
 * imports none of them, so the caller composes it.
 */
export function deleteUom(
  db: Db, input: { id: number }, isReferencedElsewhere: (uomId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const u = tx.select().from(uoms).where(eq(uoms.id, input.id)).get();
    if (!u) return err('NOT_FOUND', `Unit ${input.id} not found`);
    if (uomUsed(tx, u.id) || isReferencedElsewhere(u.id)) return inUse(u.code);
    tx.delete(uoms).where(eq(uoms.id, u.id)).run();
    return ok(undefined);
  });
}

// ---------- conversions ----------

export function listConversions(db: Db | Tx): Conversion[] {
  return db.select().from(uomConversions).all();
}

const conversionSchema = z.object({
  fromUomId: z.number().int(), toUomId: z.number().int(),
  factor: z.number('Factor must be a number').positive('Factor must be greater than 0')
    .max(MAX_QTY, `Factor must be ${MAX_QTY_TEXT} or less`),
  resourceId: z.number().int().nullish().transform((x) => x ?? null),
});

export function createConversion(db: Db, input: unknown, _ctx?: MasterCtx): Result<{ id: number }> {
  const bad = invalid(input, conversionSchema);
  if (bad) return bad;
  const v = conversionSchema.parse(input);
  return runCommand(db, (tx) => {
    if (v.fromUomId === v.toUomId) return err('INVALID_INPUT', 'Choose two different units', 'toUomId');
    const from = tx.select().from(uoms).where(eq(uoms.id, v.fromUomId)).get();
    const to = tx.select().from(uoms).where(eq(uoms.id, v.toUomId)).get();
    if (!from) return err('NOT_FOUND', `Unit ${v.fromUomId} not found`);
    if (!to) return err('NOT_FOUND', `Unit ${v.toUomId} not found`);
    if (v.resourceId === null) {
      if (from.dimension !== to.dimension) {
        return err('INVALID_INPUT', `${from.code} and ${to.code} measure different things — make it a conversion for one material`, 'toUomId');
      }
    } else if (!tx.select().from(resources).where(eq(resources.id, v.resourceId)).get()) {
      return err('NOT_FOUND', `Resource ${v.resourceId} not found`);
    }
    const scope = v.resourceId === null ? isNull(uomConversions.resourceId) : eq(uomConversions.resourceId, v.resourceId);
    const clash = tx.select().from(uomConversions).where(and(scope, or(
      and(eq(uomConversions.fromUomId, v.fromUomId), eq(uomConversions.toUomId, v.toUomId)),
      and(eq(uomConversions.fromUomId, v.toUomId), eq(uomConversions.toUomId, v.fromUomId)),
    ))).get();
    if (clash) return err('INVALID_INPUT', `A conversion between ${from.code} and ${to.code} already exists`, 'toUomId');
    return ok({ id: tx.insert(uomConversions).values(v).returning({ id: uomConversions.id }).get().id });
  });
}

export function updateConversion(
  db: Db, input: { id: number; factor: number; version?: number }, _ctx?: MasterCtx,
): Result<void> {
  const bad = invalid(input, conversionSchema.pick({ factor: true }).extend({ id: z.number(), ...versionField }));
  if (bad) return bad;
  return runCommand(db, (tx) => {
    const c = tx.select().from(uomConversions).where(eq(uomConversions.id, input.id)).get();
    if (!c) return err('NOT_FOUND', `Conversion ${input.id} not found`);
    const fresh = checkVersion('This conversion', c.version, input.version);
    if (!fresh.ok) return fresh;
    tx.update(uomConversions).set({ factor: input.factor, version: c.version + 1 }).where(eq(uomConversions.id, input.id)).run();
    return ok(undefined);
  });
}

export function deleteConversion(db: Db, input: { id: number }): Result<void> {
  return runCommand(db, (tx) => {
    if (!tx.select().from(uomConversions).where(eq(uomConversions.id, input.id)).get()) {
      return err('NOT_FOUND', `Conversion ${input.id} not found`);
    }
    tx.delete(uomConversions).where(eq(uomConversions.id, input.id)).run();
    return ok(undefined);
  });
}

// ---------- resources ----------

const threshold = z.number('Minimum must be a number').min(0, 'Minimum must be 0 or more')
  .max(MAX_QTY, `Minimum must be ${MAX_QTY_TEXT} or less`).nullish().transform((x) => x ?? null);

const resourceFields = {
  name: nameSchema, uomId: z.number().int('Choose a unit'), description: description.default(''),
  lowStockThreshold: threshold,
  /** ADR-35: materials only; omitted keeps the current setting on an edit. */
  hasExpiry: z.boolean('Has expiry date must be yes or no').optional(),
  /** ADR-47: materials only; omitted keeps the current setting on an edit. */
  hasLot: z.boolean('Has lot number must be yes or no').optional(),
  hasSerial: z.boolean('Has serial number must be yes or no').optional(),
};
const createResourceSchema = z.object({
  code: codeSchema, kind: z.enum(['MATERIAL', 'MACHINE'], 'Choose a kind'), ...resourceFields,
});
const updateResourceSchema = z.object({ id: z.number().int(), ...resourceFields, ...versionField });

function checkUom(tx: Tx, uomId: number, current?: number): Result<void> {
  const u = tx.select().from(uoms).where(eq(uoms.id, uomId)).get();
  if (!u) return err('INVALID_INPUT', 'Choose a unit', 'uomId');
  if (!u.active && uomId !== current) return err('INVALID_INPUT', `${u.code} is archived`, 'uomId');
  return ok(undefined);
}

const thresholdOk = (kind: string, t: number | null, hasExpiry?: boolean, flags: { hasLot?: boolean; hasSerial?: boolean } = {}): Result<void> => {
  if (kind !== 'MATERIAL' && t !== null) return err('INVALID_INPUT', 'Only materials have a minimum stock level', 'lowStockThreshold');
  if (kind !== 'MATERIAL' && hasExpiry) return err('INVALID_INPUT', 'Only materials have an expiry date', 'hasExpiry');
  if (kind !== 'MATERIAL' && (flags.hasLot || flags.hasSerial)) return err('INVALID_INPUT', 'Only materials have lot or serial numbers', 'hasLot');
  return ok(undefined);
};

/** Serial numbers go one per unit (ADR-47), so the unit must count things, not weigh or measure them. */
function serialUnitOk(tx: Tx, hasSerial: boolean | undefined, uomId: number): Result<void> {
  if (!hasSerial) return ok(undefined);
  const u = tx.select().from(uoms).where(eq(uoms.id, uomId)).get();
  return u && u.dimension === 'COUNT' ? ok(undefined)
    : err('INVALID_INPUT', 'Serial numbers go one per unit: choose a unit you count (pieces, kits…)', 'hasSerial');
}

export function createResource(db: Db, input: unknown, _ctx?: MasterCtx): Result<{ id: number }> {
  const bad = invalid(input, createResourceSchema);
  if (bad) return bad;
  const v = createResourceSchema.parse(input);
  return runCommand(db, (tx) => {
    const t = thresholdOk(v.kind, v.lowStockThreshold, v.hasExpiry, v);
    if (!t.ok) return t;
    if (tx.select().from(resources).where(eq(resources.code, v.code)).get()) {
      return err('INVALID_INPUT', `Code ${v.code} is already used`, 'code');
    }
    const u = checkUom(tx, v.uomId);
    if (!u.ok) return u;
    const sn = serialUnitOk(tx, v.hasSerial, v.uomId);
    if (!sn.ok) return sn;
    // An expiry date belongs to a lot: a material with expiry dates has lot numbers (ADR-35, ADR-47).
    const hasLot = (v.hasLot ?? false) || (v.hasExpiry ?? false);
    return ok({
      id: tx.insert(resources).values({ ...v, hasExpiry: v.hasExpiry ?? false, hasLot, hasSerial: v.hasSerial ?? false })
        .returning({ id: resources.id }).get().id,
    });
  });
}

export function updateResource(
  db: Db,
  input: {
    id: number; name: string; uomId: number; description: string; lowStockThreshold: number | null; hasExpiry?: boolean; version?: number;
  },
  isReferencedElsewhere: (resourceId: number) => boolean,
  _ctx?: MasterCtx,
): Result<void> {
  const bad = invalid(input, updateResourceSchema);
  if (bad) return bad;
  const v = updateResourceSchema.parse(input);
  return runCommand(db, (tx) => {
    const r = tx.select().from(resources).where(eq(resources.id, v.id)).get();
    if (!r) return err('NOT_FOUND', `Resource ${v.id} not found`);
    if (r.kind === 'PRODUCT') return err('INVALID_INPUT', `${r.name} is a product — edit it on its product`);
    const fresh = checkVersion(r.name, r.version, v.version);
    if (!fresh.ok) return fresh;
    const t = thresholdOk(r.kind, v.lowStockThreshold, v.hasExpiry, v);
    if (!t.ok) return t;
    const sn = serialUnitOk(tx, v.hasSerial ?? r.hasSerial, v.uomId);
    if (!sn.ok) return sn;
    if (v.uomId !== r.uomId) {
      if (tx.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.resourceId, r.id)).get()) {
        return err('INVALID_INPUT', `${r.name} has stock history — its unit cannot change`, 'uomId');
      }
      // SOP/BOM/receipt quantities are in the stock unit: changing it would silently change what they mean.
      if (isReferencedElsewhere(r.id)) {
        return err('INVALID_INPUT', `${r.name} is used in a recipe, order or receipt — its unit cannot change`, 'uomId');
      }
      const u = checkUom(tx, v.uomId);
      if (!u.ok) return u;
    }
    tx.update(resources).set({
      name: v.name, uomId: v.uomId, description: v.description, lowStockThreshold: v.lowStockThreshold,
      hasExpiry: v.hasExpiry ?? r.hasExpiry,
      hasLot: (v.hasLot ?? r.hasLot) || (v.hasExpiry ?? r.hasExpiry), hasSerial: v.hasSerial ?? r.hasSerial,
      version: r.version + 1,
    }).where(eq(resources.id, v.id)).run();
    return ok(undefined);
  });
}

export function setResourceActive(db: Db, input: { id: number; active: boolean }): Result<void> {
  return runCommand(db, (tx) => {
    const r = tx.select().from(resources).where(eq(resources.id, input.id)).get();
    if (!r) return err('NOT_FOUND', `Resource ${input.id} not found`);
    if (r.kind === 'PRODUCT') return err('INVALID_INPUT', `${r.name} is a product — archive the product instead`);
    tx.update(resources).set({ active: input.active }).where(eq(resources.id, input.id)).run();
    return ok(undefined);
  });
}

/**
 * Hard delete, only when nothing references the resource. Catalog, production and purchasing
 * tables live in other modules, so the caller passes `isReferencedElsewhere` (composed from
 * their isResourceUsed checks) and inventory imports none of them.
 */
export function deleteResource(
  db: Db, input: { id: number }, isReferencedElsewhere: (resourceId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const r = tx.select().from(resources).where(eq(resources.id, input.id)).get();
    if (!r) return err('NOT_FOUND', `Resource ${input.id} not found`);
    if (r.kind === 'PRODUCT') return err('INVALID_INPUT', `${r.name} is a product — delete the product instead`);
    const own = tx.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.resourceId, r.id)).get()
      || tx.select({ id: uomConversions.id }).from(uomConversions).where(eq(uomConversions.resourceId, r.id)).get();
    if (own || isReferencedElsewhere(r.id)) return inUse(r.name);
    tx.delete(resources).where(eq(resources.id, r.id)).run();
    return ok(undefined);
  });
}
