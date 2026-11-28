import { asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import { checkVersion, versionField } from '@/shared/versioned';
import { codeSchema, nameSchema } from '@/shared/codes';
import { MAX_TEXT } from '@/shared/limits';
import type { Db, Tx } from '@/shared/db/client';
import { listStations } from '@/modules/catalog';
import { labourers, labourRoles, labourRoleStations } from './schema';

type Reader = Db | Tx;

export type RoleView = {
  id: number; code: string; name: string; description: string; active: boolean; version: number;
  /** Stations this role may work at, in board order. */
  stationIds: number[];
  /** People with this role (archived people included). */
  people: number;
};

export type LabourView = {
  id: number; name: string; active: boolean; version: number;
  roleId: number; roleCode: string; roleName: string; roleActive: boolean;
  /** Stations the person's role may work at (empty while the role is archived). */
  stationIds: number[];
};

function invalid(input: unknown, schema: z.ZodType): Result<never> | null {
  const p = schema.safeParse(input);
  if (p.success) return null;
  const issue = p.error.issues[0];
  return err('INVALID_INPUT', issue.message, issue.path.length ? String(issue.path[0]) : undefined);
}

// ---------- reads ----------

function linksByRole(db: Reader): Map<number, number[]> {
  const order = new Map(listStations(db, { includeArchived: true }).map((s, i) => [s.id, i]));
  const out = new Map<number, number[]>();
  for (const l of db.select().from(labourRoleStations).all()) {
    if (!order.has(l.stationId)) continue; // a station deleted since: not a place anyone can work
    out.set(l.roleId, [...(out.get(l.roleId) ?? []), l.stationId]);
  }
  for (const ids of out.values()) ids.sort((a, b) => order.get(a)! - order.get(b)!);
  return out;
}

export function listRoles(db: Reader, opts: { includeArchived?: boolean } = {}): RoleView[] {
  const links = linksByRole(db);
  const people = new Map(db.select({ roleId: labourers.roleId, n: sql<number>`count(*)` }).from(labourers)
    .groupBy(labourers.roleId).all().map((r) => [r.roleId, r.n]));
  return db.select().from(labourRoles).orderBy(asc(labourRoles.name)).all()
    .filter((r) => opts.includeArchived || r.active)
    .map((r) => ({ ...r, stationIds: links.get(r.id) ?? [], people: people.get(r.id) ?? 0 }));
}

export function listLabour(db: Reader, opts: { includeArchived?: boolean } = {}): LabourView[] {
  const links = linksByRole(db);
  return db.select({ p: labourers, r: labourRoles }).from(labourers)
    .innerJoin(labourRoles, eq(labourRoles.id, labourers.roleId))
    .orderBy(asc(labourers.name)).all()
    .filter(({ p }) => opts.includeArchived || p.active)
    .map(({ p, r }) => ({
      id: p.id, name: p.name, active: p.active, version: p.version, roleId: r.id, roleCode: r.code, roleName: r.name, roleActive: r.active,
      stationIds: r.active ? links.get(r.id) ?? [] : [],
    }));
}

export function getLabourer(db: Reader, id: number): LabourView | null {
  return listLabour(db, { includeArchived: true }).find((l) => l.id === id) ?? null;
}

/** Active people whose active role may work at the station, by name. Busy or not: production decides that. */
export function qualifiedLabour(db: Reader, stationId: number): LabourView[] {
  return listLabour(db).filter((l) => l.stationIds.includes(stationId));
}

/** Does any role work at this station? (Deleting the station would silently drop the link.) */
export function isStationLinked(db: Reader, stationId: number): boolean {
  return !!db.select({ r: labourRoleStations.roleId }).from(labourRoleStations)
    .where(eq(labourRoleStations.stationId, stationId)).get();
}

// ---------- roles ----------

const stationIdsSchema = z.array(z.number().int(), 'Choose stations').default([]);
const roleFields = {
  name: nameSchema,
  description: z.string().max(MAX_TEXT, `Description must be ${MAX_TEXT} characters or fewer`).default(''),
  stationIds: stationIdsSchema,
};
const createRoleSchema = z.object({ code: codeSchema, ...roleFields });
const updateRoleSchema = z.object({ id: z.number().int(), ...roleFields, ...versionField });

function checkStations(tx: Tx, ids: number[]): Result<number[]> {
  const known = new Set(listStations(tx, { includeArchived: true }).map((s) => s.id));
  const unique = [...new Set(ids)];
  return unique.every((id) => known.has(id))
    ? ok(unique)
    : err('INVALID_INPUT', 'A chosen station no longer exists — reload the page.', 'stationIds');
}

function setLinks(tx: Tx, roleId: number, stationIds: number[]): void {
  tx.delete(labourRoleStations).where(eq(labourRoleStations.roleId, roleId)).run();
  if (stationIds.length) tx.insert(labourRoleStations).values(stationIds.map((stationId) => ({ roleId, stationId }))).run();
}

export function createRole(
  db: Db, input: { code: string; name: string; description?: string; stationIds?: number[] },
): Result<{ id: number }> {
  const bad = invalid(input, createRoleSchema);
  if (bad) return bad;
  const v = createRoleSchema.parse(input);
  return runCommand(db, (tx) => {
    if (tx.select().from(labourRoles).where(eq(labourRoles.code, v.code)).get()) {
      return err('INVALID_INPUT', `Code ${v.code} is already used`, 'code');
    }
    const stations = checkStations(tx, v.stationIds);
    if (!stations.ok) return stations;
    const id = tx.insert(labourRoles).values({ code: v.code, name: v.name, description: v.description })
      .returning({ id: labourRoles.id }).get().id;
    setLinks(tx, id, stations.value);
    return ok({ id });
  });
}

export function updateRole(
  db: Db, input: { id: number; name: string; description?: string; stationIds?: number[]; version?: number },
): Result<void> {
  const bad = invalid(input, updateRoleSchema);
  if (bad) return bad;
  const { id, ...v } = updateRoleSchema.parse(input);
  return runCommand(db, (tx) => {
    const r = tx.select().from(labourRoles).where(eq(labourRoles.id, id)).get();
    if (!r) return err('NOT_FOUND', 'Role not found — it may have been deleted.');
    const fresh = checkVersion(r.name, r.version, v.version);
    if (!fresh.ok) return fresh;
    const stations = checkStations(tx, v.stationIds);
    if (!stations.ok) return stations;
    tx.update(labourRoles).set({ name: v.name, description: v.description, version: r.version + 1 }).where(eq(labourRoles.id, id)).run();
    setLinks(tx, id, stations.value);
    return ok(undefined);
  });
}

export function setRoleActive(db: Db, input: { id: number; active: boolean }): Result<void> {
  return runCommand(db, (tx) => {
    const res = tx.update(labourRoles).set({ active: input.active }).where(eq(labourRoles.id, input.id)).run();
    return res.changes === 0 ? err('NOT_FOUND', 'Role not found — it may have been deleted.') : ok(undefined);
  });
}

/** Only a role nobody has: people point at their role, and history keeps the role's name, not its id. */
export function deleteRole(db: Db, input: { id: number }): Result<void> {
  return runCommand(db, (tx) => {
    const r = tx.select().from(labourRoles).where(eq(labourRoles.id, input.id)).get();
    if (!r) return err('NOT_FOUND', 'Role not found — it may have been deleted.');
    if (tx.select({ id: labourers.id }).from(labourers).where(eq(labourers.roleId, r.id)).get()) {
      return err('IN_USE', `${r.name} still has people — give them another role or archive the role instead.`);
    }
    tx.delete(labourRoles).where(eq(labourRoles.id, r.id)).run(); // links cascade
    return ok(undefined);
  });
}

// ---------- people ----------

const roleIdSchema = z.number('Choose a role').int('Choose a role').min(1, 'Choose a role');
const createLabourerSchema = z.object({ name: nameSchema, roleId: roleIdSchema });
const updateLabourerSchema = z.object({ id: z.number().int(), name: nameSchema, roleId: roleIdSchema, ...versionField });

function checkPerson(tx: Tx, name: string, roleId: number, self: number | null, currentRoleId: number | null): Result<void> {
  const clash = tx.select({ id: labourers.id }).from(labourers)
    .where(sql`lower(${labourers.name}) = lower(${name})`).all().find((p) => p.id !== self);
  if (clash) return err('INVALID_INPUT', `${name} is already on the list — use a different name`, 'name');
  const role = tx.select().from(labourRoles).where(eq(labourRoles.id, roleId)).get();
  if (!role) return err('INVALID_INPUT', 'Choose a role', 'roleId');
  // Keeping an archived role is fine; moving someone onto one is not.
  if (!role.active && role.id !== currentRoleId) return err('INVALID_INPUT', `${role.name} is archived`, 'roleId');
  return ok(undefined);
}

export function createLabourer(db: Db, input: { name: string; roleId: number }): Result<{ id: number }> {
  const bad = invalid(input, createLabourerSchema);
  if (bad) return bad;
  const v = createLabourerSchema.parse(input);
  return runCommand(db, (tx) => {
    const c = checkPerson(tx, v.name, v.roleId, null, null);
    if (!c.ok) return c;
    return ok({ id: tx.insert(labourers).values(v).returning({ id: labourers.id }).get().id });
  });
}

/** A change of role applies from the next Start; a step in progress keeps the person on it. */
export function updateLabourer(db: Db, input: { id: number; name: string; roleId: number; version?: number }): Result<void> {
  const bad = invalid(input, updateLabourerSchema);
  if (bad) return bad;
  const { id, version, ...v } = updateLabourerSchema.parse(input);
  return runCommand(db, (tx) => {
    const p = tx.select().from(labourers).where(eq(labourers.id, id)).get();
    if (!p) return err('NOT_FOUND', 'Person not found — they may have been deleted.');
    const fresh = checkVersion(p.name, p.version, version);
    if (!fresh.ok) return fresh;
    const c = checkPerson(tx, v.name, v.roleId, id, p.roleId);
    if (!c.ok) return c;
    tx.update(labourers).set({ ...v, version: p.version + 1 }).where(eq(labourers.id, id)).run();
    return ok(undefined);
  });
}

/**
 * `busyOn` (from production) names the order a person is working on; they cannot be archived
 * until it is done. It runs inside this transaction, so a Start cannot slip in between.
 */
export function setLabourerActive(
  db: Db, input: { id: number; active: boolean }, busyOn: (tx: Tx, labourerId: number) => string | null,
): Result<void> {
  return runCommand(db, (tx) => {
    const p = tx.select().from(labourers).where(eq(labourers.id, input.id)).get();
    if (!p) return err('NOT_FOUND', 'Person not found — they may have been deleted.');
    if (!input.active) {
      const on = busyOn(tx, p.id);
      if (on) return err('IN_USE', `${p.name} is working on ${on} — complete that step first.`);
    }
    if (input.active && p.active === false) {
      const role = tx.select().from(labourRoles).where(eq(labourRoles.id, p.roleId)).get();
      if (role && !role.active) return err('INVALID_INPUT', `${p.name}'s role ${role.name} is archived — restore it or change the role first.`);
    }
    tx.update(labourers).set({ active: input.active }).where(eq(labourers.id, p.id)).run();
    return ok(undefined);
  });
}

/** Only someone no order or history names; otherwise archive. */
export function deleteLabourer(
  db: Db, input: { id: number }, isReferencedElsewhere: (tx: Tx, labourerId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const p = tx.select().from(labourers).where(eq(labourers.id, input.id)).get();
    if (!p) return err('NOT_FOUND', 'Person not found — they may have been deleted.');
    if (isReferencedElsewhere(tx, p.id)) return err('IN_USE', `${p.name} has worked on orders — archive them instead.`);
    tx.delete(labourers).where(eq(labourers.id, p.id)).run();
    return ok(undefined);
  });
}
