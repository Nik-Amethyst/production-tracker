import { beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, assertStockReconciles } from '../helpers/db';
import { stockMovements } from '@/shared/db/schema';
import { runCommand } from '@/shared/db/command';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import {
  convert, convertibleUoms, createConversion, listConversions, createResource, createUom, deleteConversion,
  deleteResource, deleteUom, getResourceByCode, listResources, listUoms, receive, setResourceActive,
  setUomActive, updateConversion, updateResource, updateUom,
} from '@/modules/inventory';

let db: Db;
let uom: Record<string, number>;
let res: Record<string, number>;
const ctx = { actor: 'alice', now: new Date('2026-03-10T10:00:00.000Z') };
const never = () => false;

function must<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
}
const code = <T>(r: Result<T>) => (r.ok ? 'ok' : r.error.code);

beforeEach(() => {
  db = createTestDb();
  uom = {};
  for (const [c, name, dimension] of [
    ['kg', 'Kilogram', 'MASS'], ['g', 'Gram', 'MASS'], ['m³', 'Cubic metre', 'VOLUME'],
    ['cyl', 'Cylinder', 'COUNT'], ['kit', 'Kit', 'COUNT'], ['box', 'Box', 'COUNT'], ['h', 'Hour', 'TIME'],
  ]) uom[c] = must(createUom(db, { code: c, name, dimension }, ctx)).id;
  res = {};
  for (const [c, name, kind, u] of [
    ['ARGON', 'Argon gas', 'MATERIAL', 'm³'], ['PACK', 'Sterile packaging kit', 'MATERIAL', 'kit'],
    ['TI64', 'Ti powder', 'MATERIAL', 'kg'], ['TECH', 'Technician', 'LABOUR', 'h'],
  ]) {
    res[c] = must(createResource(db, {
      code: c, name, kind, uomId: uom[u], description: '', lowStockThreshold: kind === 'MATERIAL' ? 1 : null,
    }, ctx)).id;
  }
  must(createConversion(db, { fromUomId: uom.kg, toUomId: uom.g, factor: 1000 }, ctx));
  must(createConversion(db, { fromUomId: uom.cyl, toUomId: uom['m³'], factor: 10, resourceId: res.ARGON }, ctx));
});

const recv = (resourceId: number, quantity: number, lot: string | null = null) =>
  runCommand(db, (tx) => receive(tx, [{ resourceId, quantity, lot }], {
    receiptId: 5, receiptCode: 'PR-0005', actor: 'alice', at: ctx.now.toISOString(),
  }));

describe('convert', () => {
  it('converts in both directions and returns the same unit unchanged', () => {
    expect(must(convert(db, 1.5, uom.kg, uom.g, res.TI64))).toBe(1500);
    expect(must(convert(db, 250, uom.g, uom.kg, res.TI64))).toBe(0.25);
    expect(must(convert(db, 7.25, uom.kg, uom.kg, res.TI64))).toBe(7.25);
  });
  it('uses a material-specific conversion, and it wins over a global one', () => {
    expect(must(convert(db, 3, uom.cyl, uom['m³'], res.ARGON))).toBe(30);
    must(createConversion(db, { fromUomId: uom.kg, toUomId: uom.g, factor: 500, resourceId: res.ARGON }, ctx));
    expect(must(convert(db, 2, uom.kg, uom.g, res.ARGON))).toBe(1000);
    expect(must(convert(db, 2, uom.kg, uom.g, res.TI64))).toBe(2000);
  });
  it('gives NO_CONVERSION with the exact copy when there is none for that material', () => {
    const r = convert(db, 3, uom.cyl, uom['m³'], res.PACK);
    expect(!r.ok && r.error).toEqual({
      code: 'NO_CONVERSION', message: 'No conversion from cyl to m³ for Sterile packaging kit',
    });
  });
  it('rounds through roundQty', () => {
    must(createConversion(db, { fromUomId: uom.box, toUomId: uom.kit, factor: 3, resourceId: res.PACK }, ctx));
    expect(must(convert(db, 0.3333, uom.kit, uom.box, res.PACK))).toBe(0.111);
  });
  it('lists the stock unit plus units that convert to it', () => {
    expect(convertibleUoms(db, res.ARGON).map((u) => u.code)).toEqual(['cyl', 'm³']);
    expect(convertibleUoms(db, res.TI64).map((u) => u.code)).toEqual(['g', 'kg']);
    expect(convertibleUoms(db, res.PACK).map((u) => u.code)).toEqual(['kit']);
  });
});

describe('conversion rules', () => {
  it('rejects a global conversion between different dimensions, but allows it per material', () => {
    const bad = createConversion(db, { fromUomId: uom.kg, toUomId: uom.h, factor: 2 }, ctx);
    expect(code(bad)).toBe('INVALID_INPUT');
    expect(code(createConversion(db, { fromUomId: uom.kg, toUomId: uom.h, factor: 2, resourceId: res.TI64 }, ctx))).toBe('ok');
  });
  it('rejects a non-positive factor, the same unit, and a duplicate in either direction', () => {
    expect(code(createConversion(db, { fromUomId: uom.kg, toUomId: uom.g, factor: 0 }, ctx))).toBe('INVALID_INPUT');
    expect(code(createConversion(db, { fromUomId: uom.kg, toUomId: uom.kg, factor: 1 }, ctx))).toBe('INVALID_INPUT');
    expect(code(createConversion(db, { fromUomId: uom.kg, toUomId: uom.g, factor: 5 }, ctx))).toBe('INVALID_INPUT');
    expect(code(createConversion(db, { fromUomId: uom.g, toUomId: uom.kg, factor: 5 }, ctx))).toBe('INVALID_INPUT');
  });
  it('lets a unit be deleted once its conversion is gone', () => {
    expect(code(deleteUom(db, { id: uom.cyl }, never))).toBe('IN_USE');
    const id = must(createConversion(db, { fromUomId: uom.box, toUomId: uom.kit, factor: 10, resourceId: res.PACK }, ctx)).id;
    expect(code(deleteUom(db, { id: uom.box }, never))).toBe('IN_USE');
    must(deleteConversion(db, { id }));
    expect(code(deleteUom(db, { id: uom.box }, never))).toBe('ok');
  });
});

describe('codes', () => {
  it('upper-cases a resource code and rejects a duplicate on the code field', () => {
    const id = must(createResource(db, {
      code: ' ab-12 ', name: 'X', kind: 'MACHINE', uomId: uom.h, description: '', lowStockThreshold: null,
    }, ctx)).id;
    expect(listResources(db).find((r) => r.id === id)!.code).toBe('AB-12');
    const dup = createResource(db, {
      code: 'ab-12', name: 'Y', kind: 'MACHINE', uomId: uom.h, description: '', lowStockThreshold: null,
    }, ctx);
    expect(!dup.ok && dup.error.code).toBe('INVALID_INPUT');
    expect(!dup.ok && dup.error.field).toBe('code');
  });
  it('rejects a malformed code and a duplicate unit code, and keeps unit case', () => {
    const bad = createResource(db, {
      code: 'x', name: 'Y', kind: 'MACHINE', uomId: uom.h, description: '', lowStockThreshold: null,
    }, ctx);
    expect(!bad.ok && bad.error.field).toBe('code');
    const dup = createUom(db, { code: 'kg', name: 'Dup', dimension: 'MASS' }, ctx);
    expect(!dup.ok && dup.error.field).toBe('code');
    must(createUom(db, { code: 'mL', name: 'Millilitre', dimension: 'VOLUME' }, ctx));
    expect(listUoms(db).map((u) => u.code)).toContain('mL');
  });
  it('only materials take a minimum stock level', () => {
    const r = createResource(db, {
      code: 'LAB-2', name: 'Y', kind: 'LABOUR', uomId: uom.h, description: '', lowStockThreshold: 3,
    }, ctx);
    expect(!r.ok && r.error.field).toBe('lowStockThreshold');
  });
});

describe('delete', () => {
  it('refuses a resource with movements, and the message is the exact copy', () => {
    must(recv(res.TI64, 5));
    const r = deleteResource(db, { id: res.TI64 }, never);
    expect(!r.ok && r.error).toEqual({ code: 'IN_USE', message: 'Ti powder is in use — archive it instead.' });
    expect(getResourceByCode(db, 'TI64')).not.toBeNull();
  });
  it('refuses a resource referenced elsewhere, passing it the resource id', () => {
    const seen: number[] = [];
    const r = deleteResource(db, { id: res.TECH }, (id) => { seen.push(id); return true; });
    expect(code(r)).toBe('IN_USE');
    expect(seen).toEqual([res.TECH]);
    expect(getResourceByCode(db, 'TECH')).not.toBeNull();
  });
  it('refuses a resource that has its own conversion', () => {
    expect(code(deleteResource(db, { id: res.ARGON }, never))).toBe('IN_USE');
  });
  it('deletes an unused resource', () => {
    expect(code(deleteResource(db, { id: res.TECH }, never))).toBe('ok');
    expect(getResourceByCode(db, 'TECH')).toBeNull();
  });
  it('refuses a unit used by a resource or a conversion', () => {
    expect(code(deleteUom(db, { id: uom.kg }, never))).toBe('IN_USE');
    expect(code(deleteUom(db, { id: uom.g }, never))).toBe('IN_USE');
    expect(code(deleteUom(db, { id: uom.box }, never))).toBe('ok');
  });
});

describe('unit change', () => {
  const edit = (id: number, uomId: number) =>
    updateResource(db, { id, name: 'Ti powder', uomId, description: '', lowStockThreshold: 1 }, never, ctx);
  it('is rejected once the material has movements', () => {
    must(recv(res.TI64, 5));
    const r = edit(res.TI64, uom.g);
    expect(!r.ok && r.error.message).toBe('Ti powder has stock history — its unit cannot change');
    expect(getResourceByCode(db, 'TI64')!.unit).toBe('kg');
  });
  it('is rejected when the resource is referenced elsewhere (SOP/BOM/receipts), even with no movements', () => {
    const seen: number[] = [];
    const r = updateResource(db, { id: res.TI64, name: 'Ti powder', uomId: uom.g, description: '', lowStockThreshold: 1 },
      (id) => { seen.push(id); return true; }, ctx);
    expect(!r.ok && r.error).toEqual({
      code: 'INVALID_INPUT', field: 'uomId',
      message: 'Ti powder is used in a recipe, order or receipt — its unit cannot change',
    });
    expect(seen).toEqual([res.TI64]);
    expect(getResourceByCode(db, 'TI64')!.unit).toBe('kg');
    // Renaming without a unit change never asks the callback.
    expect(code(updateResource(db, { id: res.TI64, name: 'Ti', uomId: uom.kg, description: '', lowStockThreshold: 1 }, () => true, ctx))).toBe('ok');
  });
  it('succeeds with no movements, and the view shows the new code', () => {
    must(edit(res.TI64, uom.g));
    expect(getResourceByCode(db, 'TI64')!.unit).toBe('g');
  });
  it('rejects changing a unit dimension while in use, allows it when unused', () => {
    expect(code(updateUom(db, { id: uom.kg, name: 'Kilogram', dimension: 'COUNT' }, ctx))).toBe('INVALID_INPUT');
    expect(code(updateUom(db, { id: uom.box, name: 'Box', dimension: 'MASS' }, ctx))).toBe('ok');
  });
});

describe('archive', () => {
  it('hides a resource from listResources until includeArchived', () => {
    must(setResourceActive(db, { id: res.TECH, active: false }));
    expect(listResources(db).map((r) => r.code)).not.toContain('TECH');
    expect(listResources(db, { includeArchived: true }).map((r) => r.code)).toContain('TECH');
    expect(listResources(db, { kind: 'LABOUR', includeArchived: true }).map((r) => r.code)).toEqual(['TECH']);
    expect(getResourceByCode(db, 'TECH')!.active).toBe(false);
  });
  it('hides a unit from listUoms and rejects it for a new resource', () => {
    must(setUomActive(db, { id: uom.box, active: false }));
    expect(listUoms(db).map((u) => u.code)).not.toContain('box');
    expect(listUoms(db, { includeArchived: true }).map((u) => u.code)).toContain('box');
    const r = createResource(db, {
      code: 'BX-1', name: 'Y', kind: 'MATERIAL', uomId: uom.box, description: '', lowStockThreshold: null,
    }, ctx);
    expect(!r.ok && r.error.field).toBe('uomId');
  });
});

describe('receiving', () => {
  it('raises onHand and writes receipt code and lot on the movement', () => {
    must(recv(res.TI64, 12.5, 'LOT-1'));
    expect(getResourceByCode(db, 'TI64')!.onHand).toBe(12.5);
    const m = db.select().from(stockMovements).all();
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ type: 'RESTOCK', receiptId: 5, receiptCode: 'PR-0005', lot: 'LOT-1', actor: 'alice' });
    assertStockReconciles(db);
  });
});

describe('editing and checking conversions', () => {
  it('a new factor changes future conversions only', () => {
    const c = listConversions(db).find((x) => x.fromUomId === uom.cyl && x.resourceId === res.ARGON)!;
    expect(must(convert(db, 3, uom.cyl, uom['m³'], res.ARGON))).toBe(30);
    must(updateConversion(db, { id: c.id, factor: 9.5 }, ctx));
    expect(must(convert(db, 3, uom.cyl, uom['m³'], res.ARGON))).toBe(28.5);
    expect(must(convert(db, 28.5, uom['m³'], uom.cyl, res.ARGON))).toBe(3);
  });

  it('refuses a factor of 0 or below, and an unknown conversion', () => {
    const c = listConversions(db).find((x) => x.fromUomId === uom.kg && x.toUomId === uom.g)!;
    const r = updateConversion(db, { id: c.id, factor: 0 }, ctx);
    expect(!r.ok && r.error).toMatchObject({ code: 'INVALID_INPUT', field: 'factor', message: 'Factor must be greater than 0' });
    expect(code(updateConversion(db, { id: 9999, factor: 2 }, ctx))).toBe('NOT_FOUND');
    expect(code(deleteConversion(db, { id: 9999 }))).toBe('NOT_FOUND');
    expect(must(convert(db, 1, uom.kg, uom.g, res.TI64))).toBe(1000);
  });

  it('refuses a conversion naming an unknown unit or material', () => {
    expect(code(createConversion(db, { fromUomId: 9999, toUomId: uom.g, factor: 2 }, ctx))).toBe('NOT_FOUND');
    expect(code(createConversion(db, { fromUomId: uom.kg, toUomId: 9999, factor: 2 }, ctx))).toBe('NOT_FOUND');
    expect(code(createConversion(db, { fromUomId: uom.cyl, toUomId: uom.kg, factor: 2, resourceId: 9999 }, ctx))).toBe('NOT_FOUND');
  });
});
