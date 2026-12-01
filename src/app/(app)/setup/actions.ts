'use server';

/**
 * Setup server actions: create, edit, archive/restore and delete master data. Same contract as
 * `src/app/actions.ts` (a plain ActionResult, never a throw). This is also where the cross-module
 * "is it in use?" checks are composed, because the owning modules may not import each other.
 */
import { revalidatePath } from 'next/cache';
import { authCtx } from '@/lib/session';
import { getDb, type Tx } from '@/shared/db/client';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import * as catalog from '@/modules/catalog';
import * as inventory from '@/modules/inventory';
import * as production from '@/modules/production';
import * as purchasing from '@/modules/purchasing';
import * as workforce from '@/modules/workforce';
import * as customers from '@/modules/customers';
import { hasCustomerAccounts } from '@/modules/identity';
import type { ActionResult } from '@/app/actions';

const UNEXPECTED = 'Something went wrong on the server. Try again.';

type Raw = Record<string, unknown>;
const isRecord = (x: unknown): x is Raw => typeof x === 'object' && x !== null;

function run<T>(label: string, command: () => Result<T>, message: string): ActionResult {
  try {
    const r = command();
    if (!r.ok) {
      return {
        ok: false, error: r.error.message,
        ...(r.error.field === undefined ? {} : { field: r.error.field }),
        // Someone else saved (or deleted) the record since the form opened (ADR-33).
        ...(r.error.code === 'STALE_VERSION' || r.error.code === 'NOT_FOUND' ? { stale: true as const } : {}),
      };
    }
    revalidatePath('/', 'layout');
    return { ok: true, message };
  } catch (e) {
    console.error(`[setup action] ${label} failed`, e);
    return { ok: false, error: UNEXPECTED };
  }
}

const bad = (): ActionResult => ({ ok: false, error: 'Invalid request. Reload the page.' });
const isId = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/** Form text to a number; blank is undefined (so "optional" and "required" are the service's call). */
function num(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  return Number(v);
}
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const idOf = (v: unknown): number | undefined => (v === undefined || v === null || v === '' ? undefined : Number(v));
/** The version the edit form was opened on (ADR-33); an edit without one is refused as malformed. */
const versionOf = (input: Raw): number | null => (isId(input.version) ? input.version : null);

// ---------- units ----------

export async function saveUomAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const { ctx } = auth;
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateUom', () => inventory.updateUom(getDb(), {
      id, name: text(input.name), dimension: text(input.dimension), version,
    }, ctx), 'Unit saved');
  }
  return run('createUom', () => inventory.createUom(getDb(), {
    code: text(input.code), name: text(input.name), dimension: text(input.dimension),
  }, ctx), 'Unit created');
}

export async function setUomActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setUomActive', () => inventory.setUomActive(getDb(), { id, active }), active ? 'Unit restored' : 'Unit archived');
}

export async function deleteUomAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteUom', () => {
    const db = getDb();
    return inventory.deleteUom(db, { id }, (uomId) => purchasing.isUomUsed(db, uomId));
  }, 'Unit deleted');
}

// ---------- conversions ----------

export async function saveConversionAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const { ctx } = auth;
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateConversion', () => inventory.updateConversion(getDb(), { id, factor: num(input.factor) as number, version }, ctx), 'Conversion saved');
  }
  return run('createConversion', () => inventory.createConversion(getDb(), {
    fromUomId: num(input.fromUomId), toUomId: num(input.toUomId), factor: num(input.factor),
    resourceId: num(input.resourceId) ?? null,
  }, ctx), 'Conversion created');
}

export async function deleteConversionAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteConversion', () => inventory.deleteConversion(getDb(), { id }), 'Conversion deleted');
}

// ---------- materials, machines ----------

const KINDS = ['MATERIAL', 'MACHINE'] as const;

export async function saveResourceAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const { ctx } = auth;
  const common = {
    name: text(input.name), uomId: num(input.uomId) as number, description: text(input.description),
    lowStockThreshold: num(input.lowStockThreshold) ?? null,
    // Only the material dialog has the checkbox (ADR-35); a machine type sends nothing.
    ...('hasExpiry' in input ? { hasExpiry: input.hasExpiry === true || input.hasExpiry === 'on' } : {}),
    // ADR-47: lot and serial numbers, also only on the material dialog.
    ...('hasLot' in input ? { hasLot: input.hasLot === true || input.hasLot === 'on' } : {}),
    ...('hasSerial' in input ? { hasSerial: input.hasSerial === true || input.hasSerial === 'on' } : {}),
  };
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateResource', () => {
      const db = getDb();
      return inventory.updateResource(db, { id, ...common, version }, (rid) => resourceUsedElsewhere(db, rid), ctx);
    }, 'Saved');
  }
  const kind = KINDS.find((k) => k === input.kind);
  if (!kind) return bad();
  return run('createResource', () => inventory.createResource(getDb(), { code: text(input.code), kind, ...common }, ctx), 'Created');
}

export async function setResourceActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setResourceActive', () => inventory.setResourceActive(getDb(), { id, active }), active ? 'Restored' : 'Archived');
}

/** Is the resource on any SOP/BOM, order recipe or receipt line? Composed here: modules can't import each other. */
const resourceUsedElsewhere = (db: ReturnType<typeof getDb>, resourceId: number): boolean =>
  catalog.isResourceUsed(db, resourceId) || production.isResourceUsed(db, resourceId)
  || purchasing.isResourceUsed(db, resourceId);

export async function deleteResourceAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteResource', () => {
    const db = getDb();
    return inventory.deleteResource(db, { id }, (resourceId) => resourceUsedElsewhere(db, resourceId));
  }, 'Deleted');
}

// ---------- stations ----------

export async function saveStationAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const { ctx } = auth;
  const capacityMode = text(input.capacityMode) || 'FIXED';
  const common = {
    name: text(input.name), capacityMode: capacityMode as catalog.CapacityMode,
    // Only "Input" has a number; the other modes keep the station's old one (ADR-34).
    capacity: capacityMode === 'FIXED' ? num(input.capacity) as number : undefined,
    isInspection: input.isInspection === true || input.isInspection === 'on',
    needsApproval: input.needsApproval === true || input.needsApproval === 'on', description: text(input.description),
    machines: machinesOf(input),
  };
  const busyOn = { busyOn: (tx: Tx, machineId: number) => production.machineBusyOn(tx, machineId) };
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateStation', () => {
      const db = getDb();
      const current = catalog.listStations(db, { includeArchived: true }).find((s) => s.id === id);
      if (!current) return err('NOT_FOUND', 'That station no longer exists. Reload the page.');
      return catalog.updateStation(db, { id, ...common, sortOrder: current.sortOrder, version }, ctx, busyOn);
    }, 'Station saved');
  }
  return run('createStation', () => catalog.createStation(getDb(), { code: text(input.code), ...common }, ctx, busyOn), 'Station created');
}

export async function setStationActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setStationActive', () => catalog.setStationActive(getDb(), { id, active }), active ? 'Station restored' : 'Station archived');
}

export async function deleteStationAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteStation', () => {
    const db = getDb();
    // A station a labour role works at counts as in use: deleting it would quietly drop the link.
    return catalog.deleteStation(db, { id }, (stationId) => production.isStationUsed(db, stationId) || workforce.isStationLinked(db, stationId));
  }, 'Station deleted');
}

/** Swap a station with its neighbour in board order, renumbering so ties can't stall a move. */
export async function moveStationAction(id: number, direction: 'up' | 'down'): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id) || (direction !== 'up' && direction !== 'down')) return bad();
  // One transaction for the whole renumbering (ADR-33): two people reordering at once never leave
  // a half-applied order or two stations on one position.
  return run('moveStation', () => runCommand(getDb(), () => {
    const db = getDb();
    const all = catalog.listStations(db, { includeArchived: true });
    const from = all.findIndex((s) => s.id === id);
    if (from < 0) return err('NOT_FOUND', 'That station no longer exists. Reload the page.');
    // Step over archived neighbours so the move is always visible when archived stations are hidden.
    const step = direction === 'up' ? -1 : 1;
    let to = from + step;
    while (all[from].active && all[to] && !all[to].active) to += step;
    if (!all[to]) return ok(undefined);
    const order = [...all];
    [order[from], order[to]] = [order[to], order[from]];
    for (const [i, s] of order.entries()) {
      if (s.sortOrder === i + 1) continue;
      const r = catalog.updateStation(db, {
        id: s.id, name: s.name, capacityMode: s.capacityMode, capacity: s.capacity, isInspection: s.isInspection, needsApproval: s.needsApproval,
        description: s.description, sortOrder: i + 1,
      });
      if (!r.ok) return r;
    }
    return ok(undefined);
  }), 'Station moved');
}

/** The station dialog posts one checkbox per machine it showed, named `machine:<id>` (ADR-34). */
function machinesOf(input: Raw): { id: number; here: boolean }[] {
  return Object.entries(input)
    .filter(([k]) => k.startsWith('machine:'))
    .map(([k, v]) => ({ id: Number(k.slice('machine:'.length)), here: v === true || v === 'on' }))
    .filter((m) => isId(m.id));
}

// ---------- customers (ADR-36) ----------

export async function saveCustomerAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const common = {
    name: text(input.name), contactName: text(input.contactName), phone: text(input.phone),
    email: text(input.email), address: text(input.address),
  };
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateCustomer', () => customers.updateCustomer(getDb(), { id, ...common, version }), 'Customer saved');
  }
  return run('createCustomer', () => customers.createCustomer(getDb(), { code: text(input.code), ...common }), 'Customer created');
}

export async function setCustomerActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setCustomerActive', () => customers.setCustomerActive(getDb(), { id, active }), active ? 'Customer restored' : 'Customer archived');
}

export async function deleteCustomerAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteCustomer', () => customers.deleteCustomer(getDb(), { id }, (tx, cid) => production.isCustomerUsed(tx, cid), (tx, cid) => hasCustomerAccounts(tx, cid)), 'Customer deleted');
}

// ---------- machines (ADR-34) ----------

const machineBusy = (tx: Tx, machineId: number) => production.machineBusyOn(tx, machineId);

export async function saveMachineAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const stationId = idOf(input.stationId);
  const typeId = idOf(input.typeId);
  const common = {
    name: text(input.name), typeId: typeId ?? NaN, stationId: stationId ?? null,
  };
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateMachine', () => catalog.updateMachine(getDb(), { id, ...common, version }, machineBusy), 'Machine saved');
  }
  return run('createMachine', () => catalog.createMachine(getDb(), { code: text(input.code), ...common }), 'Machine created');
}

export async function setMachineActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setMachineActive', () => catalog.setMachineActive(getDb(), { id, active }, machineBusy), active ? 'Machine restored' : 'Machine archived');
}

export async function deleteMachineAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteMachine', () => catalog.deleteMachine(getDb(), { id }, (tx, mid) => production.isMachineUsed(tx, mid)), 'Machine deleted');
}

// ---------- labour (ADR-32) ----------

/** The role dialog posts one checkbox per station, named `station:<id>`. */
function stationIdsOf(input: Raw): number[] {
  return Object.entries(input)
    .filter(([k, v]) => k.startsWith('station:') && (v === true || v === 'on'))
    .map(([k]) => Number(k.slice('station:'.length)))
    .filter(isId);
}

export async function saveRoleAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const common = { name: text(input.name), description: text(input.description), stationIds: stationIdsOf(input) };
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateRole', () => workforce.updateRole(getDb(), { id, ...common, version }), 'Role saved');
  }
  return run('createRole', () => workforce.createRole(getDb(), { code: text(input.code), ...common }), 'Role created');
}

export async function setRoleActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setRoleActive', () => workforce.setRoleActive(getDb(), { id, active }), active ? 'Role restored' : 'Role archived');
}

export async function deleteRoleAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteRole', () => workforce.deleteRole(getDb(), { id }), 'Role deleted');
}

export async function saveLabourerAction(input: unknown): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isRecord(input)) return bad();
  const common = { name: text(input.name), roleId: num(input.roleId) as number };
  const id = idOf(input.id);
  if (id !== undefined) {
    const version = versionOf(input);
    if (!isId(id) || version === null) return bad();
    return run('updateLabourer', () => workforce.updateLabourer(getDb(), { id, ...common, version }), 'Saved');
  }
  return run('createLabourer', () => workforce.createLabourer(getDb(), common), 'Added');
}

export async function setLabourerActiveAction(id: number, active: boolean): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('setLabourerActive', () => workforce.setLabourerActive(getDb(), { id, active }, production.busyOn),
    active ? 'Restored' : 'Archived');
}

export async function deleteLabourerAction(id: number): Promise<ActionResult> {
  const auth = await authCtx('setup.manage');
  if ('refused' in auth) return auth.refused;
  if (!isId(id)) return bad();
  return run('deleteLabourer', () => workforce.deleteLabourer(getDb(), { id }, production.isLabourerUsed), 'Deleted');
}
