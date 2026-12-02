import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { freeLabourFor, freeMachineFor, CUSTOMER_ID, seedWorkflow } from '../helpers/fixtures';
import { orders } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import {
  createMachine, createStation, deleteMachine, deleteStation, getMachine, isResourceUsed, listMachines, listStations,
  setMachineActive, updateMachine, updateStation,
} from '@/modules/catalog';
import { createResource, getResourceByCode } from '@/modules/inventory';
import {
  cancelOrder, capacityOf, completeStep, createOrder, failInspection, getBoard, getMachineOptions, getOrderRoute,
  getWip, isMachineUsed, machineBusyOn, startStep,
} from '@/modules/production';
import { setLabourerActive } from '@/modules/workforce';
import { timeline } from '@/modules/traceability';
import { historyRows } from '@/lib/order-history';
import type { StationCode } from '@/seed/data';

/** Machines as units at a station, and station capacity modes (ADR-34). */
let db: Db;
let st: Record<StationCode, number>;
let prod: Record<string, number>;
let res: Record<string, number>;
let person: Record<string, number>;
let machine: Record<string, number>;
const ctx = { actor: 'Ploy', now: new Date('2026-03-10T10:00:00.000Z') };

beforeEach(() => {
  db = createTestDb();
  ({ st, prod, res, person, machine } = seedWorkflow(db));
});

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);
const order = (id: number) => db.select().from(orders).where(eq(orders.id, id)).get()!;
const station = (code: StationCode) => listStations(db, { includeArchived: true }).find((s) => s.id === st[code])!;
const create = (product = 'CRANIAL') =>
  must(createOrder(db, { customerId: CUSTOMER_ID, productId: prod[product], caseRef: '', quantity: 1, priority: 'NORMAL', dueDate: '2026-03-20', acceptShortage: true }, ctx)).id;
const start = (id: number, machineId: number | null | undefined = freeMachineFor(db, id), labourId = freeLabourFor(db, id)) =>
  startStep(db, { orderId: id, version: order(id).version, labourId, machineId }, ctx);
const planned = (id: number) => {
  const o = order(id);
  return getOrderRoute(db, id).find((s) => s.id === o.currentOperationId)!.recipe
    .map((r) => ({ resourceId: r.resourceId, quantity: r.quantityPerUnit * o.quantity }));
};
const complete = (id: number) => must(completeStep(db, { orderId: id, version: order(id).version, actuals: planned(id) }, ctx));
function waitAt(id: number, code: StationCode) {
  while (order(id).currentStepId !== st[code]) {
    if (order(id).stage === 'WAITING') must(start(id));
    complete(id);
  }
}
/** Save a station's capacity setting, keeping everything else as it is. */
function setMode(code: StationCode, capacityMode: 'MACHINES' | 'LABOUR' | 'FIXED' | 'UNLIMITED', capacity?: number) {
  const s = station(code);
  return updateStation(db, {
    id: s.id, name: s.name, capacityMode, capacity, isInspection: s.isInspection, description: s.description,
    sortOrder: s.sortOrder, version: s.version,
  });
}
const neverBusy = () => null;

describe('machines in Setup', () => {
  it('lists each machine with its ID, name, type and station', () => {
    expect(listMachines(db).find((m) => m.code === 'CNC-01')).toMatchObject({
      name: '5-axis mill', typeName: 'CNC machine', stationId: st.CNC, stationName: 'CNC Finishing', active: true,
    });
    expect(getMachine(db, machine['CNC-03'])).toMatchObject({ stationId: null, stationName: null });
  });

  it('refuses a duplicate ID, a type that is not a machine, and an archived station', () => {
    expect(fail(createMachine(db, { code: 'cnc-01', name: 'X', typeId: res.CNC, stationId: null })))
      .toMatchObject({ code: 'INVALID_INPUT', message: 'Machine ID CNC-01 is already used', field: 'code' });
    expect(fail(createMachine(db, { code: 'CNC-09', name: 'X', typeId: res.TI64, stationId: null })))
      .toMatchObject({ message: 'Choose a machine type', field: 'typeId' });
    const old = must(createStation(db, { code: 'OLD', name: 'Old cell', capacity: 1, isInspection: false }));
    db.run(`update stations set active = 0 where id = ${old.id}`);
    expect(fail(createMachine(db, { code: 'CNC-09', name: 'X', typeId: res.CNC, stationId: old.id })))
      .toMatchObject({ message: 'Old cell is archived — choose another station', field: 'stationId' });
  });

  it('a machine on a step cannot be moved, retyped or archived; renaming it is fine', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-01']));
    const m = getMachine(db, machine['CNC-01'])!;
    const busy = (tx: unknown, mid: number) => machineBusyOn(db, mid);
    expect(fail(updateMachine(db, { id: m.id, name: m.name, typeId: m.typeId, stationId: st.POST, version: m.version }, busy)))
      .toMatchObject({ code: 'IN_USE', message: `CNC-01 is running ${order(id).code} — complete that step first.` });
    expect(fail(setMachineActive(db, { id: m.id, active: false }, busy)).code).toBe('IN_USE');
    must(updateMachine(db, { id: m.id, name: '5-axis mill (DMU)', typeId: m.typeId, stationId: st.CNC, version: m.version }, busy));
    expect(getMachine(db, m.id)!.name).toBe('5-axis mill (DMU)');
  });

  it('a stale edit is refused; a machine that ran a step is archived, not deleted', () => {
    const m = getMachine(db, machine['CNC-03'])!;
    must(updateMachine(db, { id: m.id, name: 'Spare', typeId: m.typeId, stationId: null, version: m.version }, neverBusy));
    expect(fail(updateMachine(db, { id: m.id, name: 'Other', typeId: m.typeId, stationId: null, version: m.version }, neverBusy)).code)
      .toBe('STALE_VERSION');
    must(deleteMachine(db, { id: m.id }, (tx, mid) => isMachineUsed(tx, mid)));
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-02']));
    complete(id);
    expect(fail(deleteMachine(db, { id: machine['CNC-02'] }, (tx, mid) => isMachineUsed(tx, mid))))
      .toMatchObject({ code: 'IN_USE', message: 'CNC-02 has run orders — archive it instead.' });
  });

  it('a machine type that machines still have cannot be deleted', () => {
    expect(isResourceUsed(db, res.CNC)).toBe(true);
    const lone = must(createResource(db, { code: 'LATHE', name: 'Lathe', kind: 'MACHINE', uomId: getResourceByCode(db, 'CNC')!.uomId }));
    expect(isResourceUsed(db, lone.id)).toBe(false);
    must(createMachine(db, { code: 'LATHE-01', name: 'Lathe', typeId: lone.id, stationId: null }));
    expect(isResourceUsed(db, lone.id)).toBe(true);
  });

  it('a new station can take machines, refusing one that is running a step', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-01']));
    const busy = { busyOn: (_tx: unknown, mid: number) => machineBusyOn(db, mid) };
    const input = (code: string, ticked: number) => ({
      code, name: code, capacityMode: 'MACHINES' as const, isInspection: false, machines: [{ id: ticked, here: true }],
    });
    expect(fail(createStation(db, input('CELL-A', machine['CNC-01']), undefined, busy)).code).toBe('IN_USE');
    const s = must(createStation(db, input('CELL-B', machine['CNC-03']), undefined, busy));
    expect(getMachine(db, machine['CNC-03'])!.stationId).toBe(s.id);
  });

  it('a station with machines cannot be deleted', () => {
    const s = must(createStation(db, { code: 'CELL', name: 'Cell', capacity: 1, isInspection: false }));
    must(createMachine(db, { code: 'CNC-10', name: 'X', typeId: res.CNC, stationId: s.id }));
    expect(fail(deleteStation(db, { id: s.id }, () => false)).code).toBe('IN_USE');
  });
});

describe('ticking machines in the station dialog', () => {
  /** The dialog shows every machine; `ticked` are the boxes left ticked. */
  const save = (code: StationCode, ticked: number[], busyOn: (tx: unknown, id: number) => string | null = neverBusy, shown = Object.values(machine)) => {
    const s = station(code);
    return updateStation(db, {
      id: s.id, name: s.name, capacityMode: s.capacityMode, capacity: s.capacity, isInspection: s.isInspection,
      description: s.description, sortOrder: s.sortOrder, machines: shown.map((id) => ({ id, here: ticked.includes(id) })), version: s.version,
    }, undefined, { busyOn });
  };

  it('ticked machines move here; untick one and it stands at no station', () => {
    must(save('CNC', [machine['CNC-01'], machine['CNC-03']]));
    expect(getMachine(db, machine['CNC-03'])!.stationId).toBe(st.CNC);
    expect(getMachine(db, machine['CNC-02'])!.stationId).toBeNull();
    // Moving a machine from another station takes it away from there.
    must(save('POST', [machine['FURN-01'], machine['CNC-01']]));
    expect(getMachine(db, machine['CNC-01'])!.stationId).toBe(st.POST);
    expect(getMachine(db, machine['FURN-02'])!.stationId).toBeNull();
  });

  it('a machine running a step cannot be ticked away from its station, and nothing changes', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-01']));
    const r = save('CNC', [machine['CNC-02']], (_tx, mid) => machineBusyOn(db, mid));
    expect(fail(r)).toMatchObject({ code: 'IN_USE', field: 'machines' });
    expect(fail(r).message).toMatch(/^CNC-01 is running ORD-\d{4} — complete that step before moving it\.$/);
    expect(getMachine(db, machine['CNC-02'])!.stationId).toBe(st.CNC);
  });

  it('a machine the dialog did not show (added after it opened) is left where it is', () => {
    must(createMachine(db, { code: 'CNC-04', name: 'New mill', typeId: res.CNC, stationId: st.CNC }));
    must(save('CNC', [machine['CNC-01']], neverBusy, [machine['CNC-01'], machine['CNC-02']]));
    expect(listMachines(db).filter((m) => m.stationId === st.CNC).map((m) => m.code)).toEqual(['CNC-01', 'CNC-04']);
  });
});

describe('station capacity: number of machines, number of labour, a number, or no limit', () => {
  it('number of machines counts the active machines at the station', () => {
    must(setMode('CNC', 'MACHINES'));
    expect(capacityOf(db, station('CNC'))).toBe(2);
    must(setMachineActive(db, { id: machine['CNC-02'], active: false }, neverBusy));
    expect(capacityOf(db, station('CNC'))).toBe(1);
    const id1 = create();
    const id2 = create();
    waitAt(id1, 'CNC');
    waitAt(id2, 'CNC');
    must(start(id1));
    expect(fail(start(id2, null))).toMatchObject({ code: 'AT_CAPACITY', message: 'CNC Finishing is at capacity (1/1)' });
  });

  it('number of labour counts the active people whose role may work there', () => {
    must(setMode('DESIGN', 'LABOUR'));
    expect(capacityOf(db, station('DESIGN'))).toBe(3);
    must(setLabourerActive(db, { id: person.Kanya, active: false }, () => null));
    expect(capacityOf(db, station('DESIGN'))).toBe(2);
    expect(getBoard(db, ctx.now).find((c) => c.step.id === st.DESIGN)!.step).toMatchObject({ capacityMode: 'LABOUR', capacity: 2 });
  });

  it('no limit: never at capacity, and never the bottleneck', () => {
    must(setMode('SLS', 'UNLIMITED'));
    const ids = [create('KNEE-GUIDE'), create('KNEE-GUIDE'), create('KNEE-GUIDE')];
    for (const id of ids) complete((must(start(id)), id));
    // SLS has one printer, so the second start is refused for the machine, not for capacity.
    must(start(ids[0]));
    expect(fail(start(ids[1])).code).toBe('INVALID_INPUT');
    expect(getBoard(db, ctx.now).find((c) => c.step.id === st.SLS)).toMatchObject({ atCapacity: false, step: { capacity: null } });
    expect(getWip(db).find((w) => w.stepId === st.SLS)).toMatchObject({ capacity: null, isBottleneck: false });
  });

  it('a number must be given for "Input", from 1 to 20; the other modes keep the old number', () => {
    expect(fail(setMode('PACK', 'FIXED'))).toMatchObject({ code: 'INVALID_INPUT', message: 'Capacity must be from 1 to 20', field: 'capacity' });
    expect(fail(setMode('PACK', 'FIXED', 21)).field).toBe('capacity');
    must(setMode('PACK', 'UNLIMITED'));
    expect(station('PACK')).toMatchObject({ capacityMode: 'UNLIMITED', capacity: 3 });
    expect(fail(setMode('PACK', 'BOGUS' as 'FIXED', 1)).message).toBe('Choose how capacity is set');
  });

  it('a station counting machines with none says so on Start', () => {
    const s = must(createStation(db, { code: 'EMPTY', name: 'Empty cell', capacityMode: 'MACHINES', isInspection: false }));
    expect(capacityOf(db, listStations(db).find((x) => x.id === s.id)!)).toBe(0);
  });
});

describe('Start names the machine (ADR-34)', () => {
  it('a step that books machine hours needs a machine of that type at that station', () => {
    const id = create();
    waitAt(id, 'CNC');
    expect(fail(start(id, null))).toMatchObject({ code: 'INVALID_INPUT', message: 'Choose which machine runs this step', field: 'machineId' });
    expect(fail(start(id, machine['FURN-01']))).toMatchObject({
      code: 'MACHINE_UNAVAILABLE', message: 'FURN-01 is not at CNC Finishing — choose another machine.', field: 'machineId',
    });
    expect(fail(start(id, machine['CNC-03'])).message).toBe('CNC-03 is not at CNC Finishing — choose another machine.');
    must(createMachine(db, { code: 'CMM-09', name: 'Odd', typeId: res.CMM, stationId: st.CNC }));
    const odd = listMachines(db).find((m) => m.code === 'CMM-09')!.id;
    expect(fail(start(id, odd)).message).toBe('CMM-09 is a CMM machine; this step needs CNC machine — choose another machine.');
    must(setMachineActive(db, { id: machine['CNC-02'], active: false }, neverBusy));
    expect(fail(start(id, machine['CNC-02'])).message).toBe('CNC-02 is archived — choose another machine.');
    expect(must(start(id, machine['CNC-01']))).toMatchObject({ machine: 'CNC-01' });
    expect(order(id).machineId).toBe(machine['CNC-01']);
  });

  it('a step with no machine takes none', () => {
    const id = create();
    expect(fail(start(id, machine['CNC-01']))).toMatchObject({ code: 'INVALID_INPUT', message: 'Design Review uses no machine for this order' });
    must(start(id, null));
    expect(order(id).machineId).toBeNull();
  });

  it('one machine, one step: the second start is told, and the database refuses it too', () => {
    const a = create();
    const b = create();
    waitAt(a, 'CNC');
    waitAt(b, 'CNC');
    must(start(a, machine['CNC-01']));
    expect(fail(start(b, machine['CNC-01']))).toMatchObject({
      code: 'MACHINE_UNAVAILABLE', message: `CNC-01 is already running ${order(a).code} — choose another machine.`,
    });
    expect(() => db.update(orders).set({ machineId: machine['CNC-01'] }).where(eq(orders.id, b)).run()).toThrow(/UNIQUE/);
    must(start(b, machine['CNC-02']));
    expect(getMachineOptions(db).filter((m) => m.stationId === st.CNC).map((m) => m.busyOn))
      .toEqual([order(a).code, order(b).code]);
  });

  it('complete, a failed inspection and cancel each free the machine', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-01']));
    complete(id);
    expect(machineBusyOn(db, machine['CNC-01'])).toBeNull();
    must(start(id, machine['CMM-01']));
    must(failInspection(db, {
      orderId: id, version: order(id).version, actuals: planned(id), reason: 'Burr',
      reworkOperationId: getOrderRoute(db, id).find((s) => s.stationId === st.CNC)!.id,
    }, ctx));
    expect(machineBusyOn(db, machine['CMM-01'])).toBeNull();
    must(start(id, machine['CNC-02']));
    must(cancelOrder(db, { orderId: id, version: order(id).version, reason: 'Postponed' }, ctx));
    expect(order(id).machineId).toBeNull();
  });

  it('the history says which machine ran each step', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-02']));
    const ev = timeline(db, id).at(-1)!;
    expect(ev.payload).toMatchObject({ machineId: machine['CNC-02'], machineCode: 'CNC-02', machineName: '3-axis mill' });
    expect(historyRows(timeline(db, id)).at(-1)).toMatchObject({ text: 'Started CNC Finishing', machine: 'CNC-02' });
    expect(getBoard(db, ctx.now).find((c) => c.step.id === st.CNC)!.inProgress[0].machine)
      .toEqual({ id: machine['CNC-02'], code: 'CNC-02', name: '3-axis mill' });
  });

  it('an order in progress is located at the step and the machine ID, not its name', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-02']));
    expect(order(id).location).toBe('CNC Finishing - CNC-02');
  });

  it('migration 0022 turns a stored machine name in the location into its ID', () => {
    const id = create();
    waitAt(id, 'CNC');
    must(start(id, machine['CNC-02']));
    db.update(orders).set({ location: 'CNC Finishing - 3-axis mill' }).where(eq(orders.id, id)).run();
    const file = fs.readdirSync(path.join(process.cwd(), 'drizzle')).find((f) => f.startsWith('0022_'))!;
    db.run(sql.raw(fs.readFileSync(path.join(process.cwd(), 'drizzle', file), 'utf8')));
    expect(order(id).location).toBe('CNC Finishing - CNC-02');
  });
});

describe('migration 0010 (machines)', () => {
  it('gives each station one machine per unit of capacity for each machine type its steps book', () => {
    const dir = path.join(process.cwd(), 'drizzle');
    const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
    const sqlite = new Database(':memory:');
    const apply = (f: string) => {
      for (const stmt of fs.readFileSync(path.join(dir, f), 'utf8').split('--> statement-breakpoint')) {
        if (stmt.trim()) sqlite.exec(stmt);
      }
    };
    files.filter((f) => f < '0010').forEach(apply);
    sqlite.exec(`
      INSERT INTO uoms (id, code, name, dimension) VALUES (1, 'h', 'Hour', 'TIME');
      INSERT INTO resources (id, code, name, kind, uom_id) VALUES
        (1, 'CNC', 'CNC machine', 'MACHINE', 1), (2, 'TI64', 'Powder', 'MATERIAL', 1), (3, 'CMM', 'CMM', 'MACHINE', 1);
      INSERT INTO stations (id, code, name, sort_order, capacity) VALUES
        (10, 'DESIGN', 'Design', 1, 3), (11, 'CNC', 'CNC', 2, 2), (12, 'MIX', 'Mixed', 3, 1), (13, 'CNC2', 'CNC 2', 4, 1);
      INSERT INTO products (id, code, name, updated_at) VALUES (1, 'P', 'P', 'x');
      INSERT INTO sop_operations (id, product_id, sequence, station_id) VALUES (1, 1, 1, 10), (2, 1, 2, 11), (3, 1, 3, 12), (4, 1, 4, 13);
      INSERT INTO sop_operation_resources (operation_id, resource_id, quantity_per_unit) VALUES
        (2, 1, 1.5), (2, 2, 1), (3, 1, 1), (3, 3, 1), (4, 1, 1);
    `);
    apply(files.find((f) => f.startsWith('0010'))!);
    expect(sqlite.prepare('SELECT code, name, type_id, station_id FROM machines ORDER BY station_id, code').all()).toEqual([
      { code: 'CNC-01', name: 'CNC machine 1', type_id: 1, station_id: 11 },
      { code: 'CNC-02', name: 'CNC machine 2', type_id: 1, station_id: 11 },
      { code: 'CMM-01', name: 'CMM 1', type_id: 3, station_id: 12 },
      { code: 'CNC-03', name: 'CNC machine 3', type_id: 1, station_id: 12 },
      { code: 'CNC-04', name: 'CNC machine 4', type_id: 1, station_id: 13 },
    ]);
    // One machine type: count machines (same number). Two types or none: keep the typed number.
    expect(sqlite.prepare('SELECT code, capacity_mode, capacity FROM stations ORDER BY id').all()).toEqual([
      { code: 'DESIGN', capacity_mode: 'FIXED', capacity: 3 },
      { code: 'CNC', capacity_mode: 'MACHINES', capacity: 2 },
      { code: 'MIX', capacity_mode: 'FIXED', capacity: 1 },
      { code: 'CNC2', capacity_mode: 'MACHINES', capacity: 1 },
    ]);
  });
});
