import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { bomLines, sopOperationResources, sopOperations } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { createResource, createUom, setResourceActive } from '@/modules/inventory';
import {
  createProduct, createStation, deleteProduct, deleteStation, getProductByCode, isResourceUsed, isStationUsed,
  listProducts, listStations, orderability, saveDefinition, setProductActive, setStationActive, updateProduct, updateStation,
  type ProductDefinition,
} from '@/modules/catalog';
import { seedDemo } from '@/seed/seed';

const ctx = { actor: 'alice', now: new Date('2026-03-10T10:00:00.000Z') };
let db: Db;
let st: Record<string, number>;
let res: Record<string, number>;
let pid: number;

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '' } : r.error);

const good = (): ProductDefinition => ({
  operations: [
    { sequence: 1, stationId: st.DESIGN, instructions: 'Review', resources: [{ resourceId: res.CAD, quantityPerUnit: 1.5 }] },
    { sequence: 2, stationId: st.PRINT, instructions: '', resources: [{ resourceId: res.SLM, quantityPerUnit: 6 }] },
  ],
  bom: [{ resourceId: res.TI64, quantityPerUnit: 0.6, operationSeq: 2 }],
});

beforeEach(() => {
  db = createTestDb();
  const h = must(createUom(db, { code: 'h', name: 'Hour', dimension: 'TIME' }));
  const kg = must(createUom(db, { code: 'kg', name: 'Kilogram', dimension: 'MASS' }));
  res = {};
  for (const [code, kind, uomId] of [
    ['TI64', 'MATERIAL', kg.id], ['CAD', 'MACHINE', h.id], ['SLM', 'MACHINE', h.id],
  ] as const) {
    res[code] = must(createResource(db, { code, name: code, kind, uomId, description: '', lowStockThreshold: null })).id;
  }
  st = {};
  for (const [code, name] of [['DESIGN', 'Design Review'], ['PRINT', '3D Printing'], ['QC', 'Quality']]) {
    st[code] = must(createStation(db, { code, name, capacity: 2, isInspection: false, description: '' })).id;
  }
  pid = must(createProduct(db, { code: 'cranial', name: 'Cranial plate', description: '' }, ctx)).id;
});

describe('stations', () => {
  it('lists in sortOrder, hiding archived unless asked', () => {
    must(updateStation(db, { id: st.DESIGN, name: 'Design Review', capacity: 2, isInspection: false, description: '', sortOrder: 9 }));
    expect(listStations(db).map((s) => s.code)).toEqual(['PRINT', 'QC', 'DESIGN']);
    must(setStationActive(db, { id: st.QC, active: false }));
    expect(listStations(db).map((s) => s.code)).toEqual(['PRINT', 'DESIGN']);
    expect(listStations(db, { includeArchived: true })).toHaveLength(3);
  });

  it('rejects a capacity outside 1–20', () => {
    const r = createStation(db, { code: 'XX', name: 'X', capacity: 21, isInspection: false, description: '' });
    expect(fail(r)).toMatchObject({ code: 'INVALID_INPUT', field: 'capacity' });
  });
});

describe('saveDefinition', () => {
  it('saves a valid definition and bumps the revision 0 → 1', () => {
    expect(must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx))).toEqual({ revision: 1 });
    const p = getProductByCode(db, 'CRANIAL')!;
    expect(p.revision).toBe(1);
    expect(p.operations.map((o) => o.stationCode)).toEqual(['DESIGN', 'PRINT']);
    expect(p.operations[1].resources[0]).toMatchObject({ code: 'SLM', unit: 'h', quantityPerUnit: 6 });
    expect(p.bom[0]).toMatchObject({ code: 'TI64', unit: 'kg', operationSeq: 2 });
  });

  it('rejects a stale revision', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    expect(fail(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx)))
      .toEqual({ code: 'STALE_VERSION', message: 'This product changed — refreshed.' });
  });

  const cases: [string, (d: ProductDefinition) => void][] = [
    ['0 operations', (d) => { d.operations = []; d.bom = []; }],
    ['a BOM line on a missing operation', (d) => { d.bom[0].operationSeq = 5; }],
    ['a MATERIAL in operation resources', (d) => { d.operations[0].resources.push({ resourceId: res.TI64, quantityPerUnit: 1 }); }],
    ['a MACHINE in the BOM', (d) => { d.bom.push({ resourceId: res.SLM, quantityPerUnit: 1, operationSeq: 1 }); }],
    ['a duplicate resource in one operation', (d) => { d.operations[0].resources.push({ resourceId: res.CAD, quantityPerUnit: 1 }); }],
    ['a quantity of 0', (d) => { d.operations[0].resources[0].quantityPerUnit = 0; }],
    ['a quantity of Infinity', (d) => { d.bom[0].quantityPerUnit = Infinity; }],
    ['non-contiguous sequences', (d) => { d.operations[1].sequence = 3; d.bom[0].operationSeq = 3; }],
    ['a duplicate sequence', (d) => { d.operations[1].sequence = 1; }],
  ];
  it('words an unassigned BOM line and an unpicked resource clearly', () => {
    const d = good();
    d.bom[0].operationSeq = 0;
    expect(fail(saveDefinition(db, { id: pid, revision: 0, definition: d }, ctx)))
      .toEqual({ code: 'INVALID_INPUT', message: 'Choose an operation for TI64', field: 'bom' });
    const e = good();
    e.operations[1].resources[0].resourceId = 0;
    expect(fail(saveDefinition(db, { id: pid, revision: 0, definition: e }, ctx)))
      .toEqual({ code: 'INVALID_INPUT', message: 'Operation 2: choose a machine', field: 'operations' });
    const f = good();
    f.bom[0].resourceId = 0;
    expect(fail(saveDefinition(db, { id: pid, revision: 0, definition: f }, ctx)).message).toBe('Choose a material for every BOM line');
  });

  it.each(cases)('rejects %s', (_name, mutate) => {
    const d = good();
    mutate(d);
    expect(fail(saveDefinition(db, { id: pid, revision: 0, definition: d }, ctx)).code).toBe('INVALID_INPUT');
    expect(getProductByCode(db, 'CRANIAL')!.revision).toBe(0);
  });

  it('rejects an archived station and an archived resource', () => {
    must(setStationActive(db, { id: st.PRINT, active: false }));
    const r = saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx);
    expect(fail(r)).toMatchObject({ code: 'INVALID_INPUT', message: 'Station 3D Printing is archived' });
  });

  it('replaces the SOP and BOM wholesale', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    const d: ProductDefinition = {
      operations: [{ sequence: 1, stationId: st.QC, instructions: 'x', resources: [] }],
      bom: [{ resourceId: res.TI64, quantityPerUnit: 0.2, operationSeq: 1 }],
    };
    must(saveDefinition(db, { id: pid, revision: 1, definition: d }, ctx));
    const p = getProductByCode(db, 'CRANIAL')!;
    expect(p.operations).toHaveLength(1);
    expect(p.bom).toEqual([expect.objectContaining({ resourceId: res.TI64, quantityPerUnit: 0.2, operationSeq: 1 })]);
    expect(db.select().from(sopOperationResources).all()).toHaveLength(0);
  });
});

describe('orderability', () => {
  it('is not orderable while the SOP is empty', () => {
    expect(fail(orderability(db, pid))).toEqual({
      code: 'NOT_ORDERABLE', message: 'Cranial plate cannot be ordered: it has no SOP operations',
    });
  });

  it('returns the route and BOM to copy once defined', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    const o = must(orderability(db, pid));
    expect(o.product).toMatchObject({ code: 'CRANIAL', revision: 1 });
    expect(o.operations.map((x) => x.stationCode)).toEqual(['DESIGN', 'PRINT']);
    expect(o.bom).toEqual([{ resourceId: res.TI64, quantityPerUnit: 0.6, operationSeq: 2 }]);
  });

  it('archiving a station on the route makes the product not orderable', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    must(setStationActive(db, { id: st.PRINT, active: false }));
    expect(fail(orderability(db, pid)).message).toBe('Cranial plate cannot be ordered: station 3D Printing is archived');
    expect(listProducts(db)[0]).toMatchObject({ orderable: false, reason: 'station 3D Printing is archived' });
  });

  it('an archived product gives the reason "it is archived"', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    must(setProductActive(db, { id: pid, active: false }, ctx));
    expect(fail(orderability(db, pid)).message).toBe('Cranial plate cannot be ordered: it is archived');
    expect(listProducts(db)).toHaveLength(0);
    expect(listProducts(db, { includeArchived: true })[0]).toMatchObject({ orderable: false, reason: 'it is archived' });
  });

  it('lists operation and BOM counts', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    expect(listProducts(db)[0]).toMatchObject({ operationCount: 2, bomCount: 1, orderable: true, reason: null });
  });
});

describe('delete', () => {
  it('refuses a station used by a SOP, and one referenced elsewhere', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    expect(isStationUsed(db, st.PRINT)).toBe(true);
    expect(fail(deleteStation(db, { id: st.PRINT }, () => false)))
      .toEqual({ code: 'IN_USE', message: '3D Printing is in use — archive it instead.' });
    expect(fail(deleteStation(db, { id: st.QC }, () => true)).code).toBe('IN_USE');
    must(deleteStation(db, { id: st.QC }, () => false));
    expect(listStations(db, { includeArchived: true })).toHaveLength(2);
  });

  it('tracks which resources a SOP or BOM uses', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    expect(isResourceUsed(db, res.TI64)).toBe(true);
    expect(isResourceUsed(db, res.CAD)).toBe(true);
    const spare = must(createResource(db, { code: 'SPARE', name: 'Spare', kind: 'MACHINE', uomId: 1, description: '', lowStockThreshold: null }));
    expect(isResourceUsed(db, spare.id)).toBe(false);
  });

  it('deleting an unused product removes its SOP and BOM rows too', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    must(deleteProduct(db, { id: pid }, () => false));
    expect(getProductByCode(db, 'CRANIAL')).toBeNull();
    expect(db.select().from(sopOperations).where(eq(sopOperations.productId, pid)).all()).toHaveLength(0);
    expect(db.select().from(sopOperationResources).all()).toHaveLength(0);
    expect(db.select().from(bomLines).all()).toHaveLength(0);
  });

  it('refuses a product referenced elsewhere, deleting nothing', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    expect(fail(deleteProduct(db, { id: pid }, () => true)))
      .toEqual({ code: 'IN_USE', message: 'Cranial plate is in use — archive it instead.' });
    expect(getProductByCode(db, 'CRANIAL')!.operations).toHaveLength(2);
  });
});

describe('seed', () => {
  it('creates 11 orderable products with the §6 routes, a kit made of rods and screws among them', () => {
    const seeded = createTestDb();
    seedDemo(seeded, new Date('2026-11-25T08:00:00.000Z'));
    const all = listProducts(seeded);
    expect(all).toHaveLength(11);
    expect(getProductByCode(seeded, 'KIT')!.bom.map((b) => [b.code, b.kind, b.quantityPerUnit])).toEqual([['PACK', 'MATERIAL', 1], ['ROD', 'PRODUCT', 2], ['SCREW', 'PRODUCT', 4]]);
    expect(all.every((p) => p.orderable)).toBe(true);
    const codes = (c: string) => getProductByCode(seeded, c)!.operations.map((o) => o.stationCode);
    expect(codes('KNEE-GUIDE')).toEqual(['DESIGN', 'SLS', 'QC', 'CLEAN', 'PACK']);
    expect(codes('ORBITAL')).not.toContain('CNC');
    expect(codes('CRANIAL')).toEqual(['DESIGN', 'PRINT', 'POST', 'CNC', 'QC', 'CLEAN', 'PACK']);
    const powder = (c: string) => getProductByCode(seeded, c)!.bom.find((b) => b.code === 'TI64')!.quantityPerUnit;
    expect(['CRANIAL', 'MANDIBLE', 'ACETAB', 'SPINE', 'TALUS', 'HEMIPELVIS'].map(powder)).toEqual([0.6, 0.8, 1.2, 0.4, 0.9, 2.5]);
    expect(getProductByCode(seeded, 'KNEE-GUIDE')!.bom[0]).toMatchObject({ code: 'PA12', quantityPerUnit: 0.3 });
    expect(listStations(seeded).map((s) => s.code)).toEqual(['DESIGN', 'PRINT', 'SLS', 'POST', 'CNC', 'QC', 'CLEAN', 'PACK']);
  });
});

describe('codes are unique', () => {
  it('refuses a second station or product with the same code, whatever its case', () => {
    expect(fail(createStation(db, { code: 'design', name: 'Again', capacity: 1, isInspection: false, description: '' })))
      .toMatchObject({ code: 'INVALID_INPUT', field: 'code', message: 'Code DESIGN is already used' });
    expect(fail(createProduct(db, { code: 'Cranial', name: 'Again', description: '' }, ctx)))
      .toMatchObject({ code: 'INVALID_INPUT', field: 'code', message: 'Code CRANIAL is already used' });
    expect(listStations(db)).toHaveLength(3);
  });
});

describe('product details', () => {
  it('renames a product without touching its code or revision', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    must(updateProduct(db, { id: pid, name: 'Cranial plate, large', description: 'Titanium' }, ctx));
    expect(getProductByCode(db, 'CRANIAL')).toMatchObject({ name: 'Cranial plate, large', description: 'Titanium', revision: 1 });
  });

  it('refuses an empty name and an unknown product', () => {
    expect(fail(updateProduct(db, { id: pid, name: '', description: '' }, ctx))).toMatchObject({ code: 'INVALID_INPUT', field: 'name' });
    expect(fail(updateProduct(db, { id: 9999, name: 'X', description: '' }, ctx)).code).toBe('NOT_FOUND');
    expect(getProductByCode(db, 'CRANIAL')!.name).toBe('Cranial plate');
  });
});

describe('definition rules not covered above', () => {
  const save = (d: ProductDefinition) => saveDefinition(db, { id: pid, revision: 0, definition: d }, ctx);

  it('refuses an operation whose station does not exist', () => {
    const d = good(); d.operations[0].stationId = 9999;
    expect(fail(save(d))).toMatchObject({ code: 'INVALID_INPUT', message: 'Operation 1: choose a station' });
  });

  it('refuses an archived machine on an operation and an archived material in the BOM', () => {
    must(setResourceActive(db, { id: res.SLM, active: false }));
    expect(fail(save(good())).message).toBe('SLM is archived');
    must(setResourceActive(db, { id: res.SLM, active: true }));
    must(setResourceActive(db, { id: res.TI64, active: false }));
    expect(fail(save(good()))).toMatchObject({ field: 'bom', message: 'TI64 is archived' });
  });

  it('refuses the same material twice at one operation, but allows it at two operations', () => {
    const twice = good(); twice.bom.push({ resourceId: res.TI64, quantityPerUnit: 0.1, operationSeq: 2 });
    expect(fail(save(twice)).message).toBe('TI64 appears twice for operation 2');
    const split = good(); split.bom.push({ resourceId: res.TI64, quantityPerUnit: 0.1, operationSeq: 1 });
    expect(must(save(split))).toEqual({ revision: 1 });
  });

  it('leaves the revision alone after any refused save', () => {
    const d = good(); d.operations[0].stationId = 9999;
    save(d);
    expect(getProductByCode(db, 'CRANIAL')!.revision).toBe(0);
  });
});

describe('every product uses material', () => {
  it('refuses to save a definition with no BOM lines, leaving the revision alone', () => {
    const d = good(); d.bom = [];
    expect(fail(saveDefinition(db, { id: pid, revision: 0, definition: d }, ctx)))
      .toMatchObject({ code: 'INVALID_INPUT', field: 'bom', message: 'Add at least one material to the BOM' });
    expect(getProductByCode(db, 'CRANIAL')!.revision).toBe(0);
  });

  it('a product whose BOM is empty (data from before this rule) cannot be ordered', () => {
    must(saveDefinition(db, { id: pid, revision: 0, definition: good() }, ctx));
    db.delete(bomLines).run();
    const p = getProductByCode(db, 'CRANIAL')!;
    expect(p).toMatchObject({ orderable: false, reason: 'it has no BOM materials' });
    expect(fail(orderability(db, pid))).toMatchObject({
      code: 'NOT_ORDERABLE', message: 'Cranial plate cannot be ordered: it has no BOM materials',
    });
    expect(listProducts(db).find((x) => x.code === 'CRANIAL')).toMatchObject({ orderable: false, bomCount: 0 });
  });
});
