import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { machines, stations } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import { checkVersion, versionField } from '@/shared/versioned';
import { codeSchema, nameSchema } from '@/shared/codes';
import type { Db, Tx } from '@/shared/db/client';
import { getResourcesByIds } from '@/modules/inventory';

/**
 * Physical machines (ADR-34). A machine has an ID people read off it, a name, a type (the MACHINE
 * resource that product steps book hours on) and the station it stands at. Whether a machine is
 * busy is production's to say, so commands that would pull a machine out from under a step take
 * a `busyOn` callback, as workforce does for people.
 */
export type MachineView = {
  id: number; code: string; name: string; typeId: number; typeName: string;
  stationId: number | null; stationName: string | null; active: boolean; version: number;
};

/** Returns the order code a machine is running, or null. */
export type BusyOn = (tx: Tx, machineId: number) => string | null;

const NOT_FOUND = 'Machine not found — it may have been deleted.';

export function listMachines(db: Db | Tx, opts: { includeArchived?: boolean } = {}): MachineView[] {
  const rows = db.select({ m: machines, stationName: stations.name }).from(machines)
    .leftJoin(stations, eq(machines.stationId, stations.id))
    .orderBy(asc(machines.code)).all()
    .filter((r) => opts.includeArchived || r.m.active);
  const types = new Map(getResourcesByIds(db, rows.map((r) => r.m.typeId)).map((t) => [t.id, t.name]));
  return rows.map(({ m, stationName }) => ({
    id: m.id, code: m.code, name: m.name, typeId: m.typeId, typeName: types.get(m.typeId) ?? `Type ${m.typeId}`,
    stationId: m.stationId, stationName: stationName ?? null, active: m.active, version: m.version,
  }));
}

export function getMachine(db: Db | Tx, id: number): MachineView | null {
  return listMachines(db, { includeArchived: true }).find((m) => m.id === id) ?? null;
}

/** Active machines at a station: what "Number of machines" counts. */
export function countMachinesAt(db: Db | Tx, stationId: number): number {
  return db.select({ n: sql<number>`count(*)` }).from(machines)
    .where(and(eq(machines.stationId, stationId), eq(machines.active, true))).get()?.n ?? 0;
}

const machineFields = {
  name: nameSchema,
  typeId: z.number('Choose a machine type').int('Choose a machine type'),
  stationId: z.number().int().nullable(),
};
const createSchema = z.object({ code: codeSchema, ...machineFields });
const updateSchema = z.object({ id: z.number().int(), ...machineFields, ...versionField });

function invalid(input: unknown, schema: z.ZodType): Result<never> | null {
  const p = schema.safeParse(input);
  if (p.success) return null;
  const issue = p.error.issues[0];
  return err('INVALID_INPUT', issue.message, issue.path.length ? String(issue.path[0]) : undefined);
}

function checkType(tx: Tx, typeId: number): Result<void> {
  const t = getResourcesByIds(tx, [typeId])[0];
  if (!t || t.kind !== 'MACHINE') return err('INVALID_INPUT', 'Choose a machine type', 'typeId');
  if (!t.active) return err('INVALID_INPUT', `${t.name} is archived — restore it or choose another type`, 'typeId');
  return ok(undefined);
}

function checkStation(tx: Tx, stationId: number | null): Result<void> {
  if (stationId === null) return ok(undefined);
  const s = tx.select().from(stations).where(eq(stations.id, stationId)).get();
  if (!s) return err('INVALID_INPUT', 'Choose a station', 'stationId');
  if (!s.active) return err('INVALID_INPUT', `${s.name} is archived — choose another station`, 'stationId');
  return ok(undefined);
}

export function createMachine(db: Db, input: unknown): Result<{ id: number }> {
  const bad = invalid(input, createSchema);
  if (bad) return bad;
  const v = createSchema.parse(input);
  return runCommand(db, (tx) => {
    if (tx.select().from(machines).where(eq(machines.code, v.code)).get()) {
      return err('INVALID_INPUT', `Machine ID ${v.code} is already used`, 'code');
    }
    const t = checkType(tx, v.typeId);
    if (!t.ok) return t;
    const s = checkStation(tx, v.stationId);
    if (!s.ok) return s;
    return ok({ id: tx.insert(machines).values(v).returning({ id: machines.id }).get().id });
  });
}

/** Edit name, type or station. Moving or retyping a machine that is running a step is refused. */
export function updateMachine(db: Db, input: unknown, busyOn: BusyOn): Result<void> {
  const bad = invalid(input, updateSchema);
  if (bad) return bad;
  const { id, version, ...v } = updateSchema.parse(input);
  return runCommand(db, (tx) => {
    const m = tx.select().from(machines).where(eq(machines.id, id)).get();
    if (!m) return err('NOT_FOUND', NOT_FOUND);
    const fresh = checkVersion(m.code, m.version, version);
    if (!fresh.ok) return fresh;
    if (v.typeId !== m.typeId) {
      const t = checkType(tx, v.typeId);
      if (!t.ok) return t;
    }
    if (v.stationId !== m.stationId) {
      const s = checkStation(tx, v.stationId);
      if (!s.ok) return s;
    }
    if (v.stationId !== m.stationId || v.typeId !== m.typeId) {
      const on = busyOn(tx, m.id);
      if (on) return err('IN_USE', `${m.code} is running ${on} — complete that step first.`, 'stationId');
    }
    tx.update(machines).set({ ...v, version: m.version + 1 }).where(eq(machines.id, id)).run();
    return ok(undefined);
  });
}

export function setMachineActive(db: Db, input: { id: number; active: boolean }, busyOn: BusyOn): Result<void> {
  return runCommand(db, (tx) => {
    const m = tx.select().from(machines).where(eq(machines.id, input.id)).get();
    if (!m) return err('NOT_FOUND', NOT_FOUND);
    if (!input.active) {
      const on = busyOn(tx, m.id);
      if (on) return err('IN_USE', `${m.code} is running ${on} — complete that step first.`);
    }
    tx.update(machines).set({ active: input.active, version: m.version + 1 }).where(eq(machines.id, m.id)).run();
    return ok(undefined);
  });
}

/** Only a machine no order or history names; otherwise archive. */
export function deleteMachine(
  db: Db, input: { id: number }, isReferencedElsewhere: (tx: Tx, machineId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const m = tx.select().from(machines).where(eq(machines.id, input.id)).get();
    if (!m) return err('NOT_FOUND', NOT_FOUND);
    if (isReferencedElsewhere(tx, m.id)) return err('IN_USE', `${m.code} has run orders — archive it instead.`);
    tx.delete(machines).where(eq(machines.id, m.id)).run();
    return ok(undefined);
  });
}

/**
 * Inside a station edit: one entry per machine the dialog showed, ticked (`here`) or not. Ticked
 * machines move here from wherever they were; shown machines that were here and are unticked
 * become unassigned. Machines the dialog did not show are left alone, so one added elsewhere
 * after the dialog opened is never pulled away by it. Moving a busy machine is refused.
 */
export function assignMachines(tx: Tx, stationId: number, picks: { id: number; here: boolean }[], busyOn: BusyOn): Result<void> {
  const want = new Map(picks.map((p) => [p.id, p.here]));
  if (want.size === 0) return ok(undefined);
  const rows = tx.select().from(machines).where(inArray(machines.id, [...want.keys()])).all();
  if (rows.length !== want.size) return err('NOT_FOUND', 'A machine in this list was deleted — refreshed.', 'machines');
  const moving = rows.filter((m) => (want.get(m.id) ? m.stationId !== stationId : m.stationId === stationId));
  for (const m of moving) {
    const on = busyOn(tx, m.id);
    if (on) return err('IN_USE', `${m.code} is running ${on} — complete that step before moving it.`, 'machines');
  }
  for (const m of moving) {
    tx.update(machines).set({ stationId: want.get(m.id) ? stationId : null, version: m.version + 1 })
      .where(eq(machines.id, m.id)).run();
  }
  return ok(undefined);
}
