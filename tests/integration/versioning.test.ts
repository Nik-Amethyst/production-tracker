import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { seedWorkflow } from '../helpers/fixtures';
import { lotHolds, resources, stations, users } from '@/shared/db/schema';
import type { Db } from '@/shared/db/client';
import type { Result } from '@/shared/result';
import { getProductByCode, listStations, updateProduct, updateStation } from '@/modules/catalog';
import {
  createConversion, getResourceByCode, holdLot, listConversions, listUoms, receive, updateConversion, updateResource, updateUom,
} from '@/modules/inventory';
import { listLabour, listRoles, updateLabourer, updateRole } from '@/modules/workforce';
import { ensureDemoUsers, listUsers, resetThrottle, updateUser } from '@/modules/identity';
import type { StationCode } from '@/seed/data';

/**
 * Two people open the same record and both press Save (ADR-33). The first save wins; the second
 * is refused as stale with a message naming the record, and changes nothing.
 */
let db: Db;
let st: Record<StationCode, number>;
let res: Record<string, number>;
let person: Record<string, number>;
let role: Record<string, number>;
const now = new Date('2026-03-10T10:00:00.000Z');
const ctx = { actor: 'Ploy', now };

beforeEach(() => {
  db = createTestDb();
  ({ st, res, person, role } = seedWorkflow(db));
});

const fail = <T>(r: Result<T>) => (r.ok ? { code: 'ok', message: '' } : r.error);
const stale = (name: string) => ({
  code: 'STALE_VERSION',
  message: `${name} was changed by someone else since you opened it — refreshed. Open it again to see the latest.`,
});

describe('two people edit the same record', () => {
  it('station: the second save is refused and the first one stays', () => {
    const s = listStations(db).find((x) => x.id === st.CNC)!;
    const base = { id: s.id, name: s.name, capacity: s.capacity, isInspection: false, description: '', sortOrder: s.sortOrder, version: s.version };
    expect(updateStation(db, { ...base, capacity: 4 }).ok).toBe(true);
    expect(fail(updateStation(db, { ...base, capacity: 1 }))).toEqual(stale('CNC Finishing'));
    const after = db.select().from(stations).where(eq(stations.id, s.id)).get()!;
    expect(after).toMatchObject({ capacity: 4, version: s.version + 1 });
    // Reopened on the new version, the edit goes through.
    expect(updateStation(db, { ...base, capacity: 1, version: after.version }).ok).toBe(true);
  });

  it('material: same rule', () => {
    const r = getResourceByCode(db, 'TI64')!;
    const base = { id: r.id, name: r.name, uomId: r.uomId, description: '', lowStockThreshold: null, version: r.version };
    expect(updateResource(db, { ...base, lowStockThreshold: 5 }, () => true).ok).toBe(true);
    expect(fail(updateResource(db, { ...base, lowStockThreshold: 9 }, () => true))).toEqual(stale(r.name));
    expect(db.select().from(resources).where(eq(resources.id, res.TI64)).get()!.lowStockThreshold).toBe(5);
  });

  it('unit and conversion: same rule', () => {
    const u = listUoms(db).find((x) => x.code === 'pcs')!;
    expect(updateUom(db, { id: u.id, name: 'Piece', dimension: 'COUNT', version: 0 }).ok).toBe(true);
    expect(fail(updateUom(db, { id: u.id, name: 'Pieces!', dimension: 'COUNT', version: 0 }))).toEqual(stale('Unit pcs'));
    const kg = listUoms(db).find((x) => x.code === 'kg')!.id;
    const g = listUoms(db).find((x) => x.code === 'g')!.id;
    const c = createConversion(db, { fromUomId: kg, toUomId: g, factor: 1000, resourceId: null });
    expect(c.ok).toBe(true);
    const id = listConversions(db)[0].id;
    expect(updateConversion(db, { id, factor: 999, version: 0 }).ok).toBe(true);
    expect(fail(updateConversion(db, { id, factor: 1001, version: 0 }))).toEqual(stale('This conversion'));
    expect(listConversions(db)[0].factor).toBe(999);
  });

  it('product header: same rule, and the definition revision is untouched', () => {
    const p = getProductByCode(db, 'CRANIAL')!;
    expect(updateProduct(db, { id: p.id, name: 'Cranial plate v2', description: '', version: p.version }, ctx).ok).toBe(true);
    expect(fail(updateProduct(db, { id: p.id, name: 'Cranial', description: '', version: p.version }, ctx))).toEqual(stale('Cranial plate v2'));
    expect(getProductByCode(db, 'CRANIAL')).toMatchObject({ name: 'Cranial plate v2', revision: p.revision, version: p.version + 1 });
  });

  it('labour role and person: same rule', () => {
    const r = listRoles(db).find((x) => x.id === role.MACH)!;
    expect(updateRole(db, { id: r.id, name: 'Machinist', stationIds: [st.CNC], version: r.version }).ok).toBe(true);
    expect(fail(updateRole(db, { id: r.id, name: 'Machinist', stationIds: [st.POST, st.CNC, st.PRINT], version: r.version }))).toEqual(stale('Machinist'));
    expect(listRoles(db).find((x) => x.id === role.MACH)!.stationIds).toEqual([st.CNC]);
    const p = listLabour(db).find((x) => x.id === person.Anan)!;
    expect(updateLabourer(db, { id: p.id, name: 'Anan S.', roleId: role.MACH, version: p.version }).ok).toBe(true);
    expect(fail(updateLabourer(db, { id: p.id, name: 'Anan', roleId: role.QA, version: p.version }))).toEqual(stale('Anan S.'));
    expect(listLabour(db).find((x) => x.id === person.Anan)).toMatchObject({ name: 'Anan S.', roleId: role.MACH });
  });

  it('user: two admins change the same user; the second is told, the first change stands', () => {
    resetThrottle();
    ensureDemoUsers(db, now);
    const qa = listUsers(db).find((u) => u.username === 'qa')!;
    expect(updateUser(db, { id: qa.id, name: 'Somchai', role: 'PLANNER', version: qa.version }).ok).toBe(true);
    expect(fail(updateUser(db, { id: qa.id, name: 'Somchai K.', role: 'QA', version: qa.version }))).toEqual(stale('qa'));
    expect(db.select().from(users).where(eq(users.id, qa.id)).get()).toMatchObject({ name: 'Somchai', role: 'PLANNER' });
  });

  it('without a version (internal callers such as reordering) the edit applies and still bumps the version', () => {
    const s = listStations(db).find((x) => x.id === st.QC)!;
    expect(updateStation(db, { id: s.id, name: s.name, capacity: 3, isInspection: true, description: '', sortOrder: s.sortOrder }).ok).toBe(true);
    expect(listStations(db).find((x) => x.id === st.QC)!.version).toBe(s.version + 1);
  });
});

describe('one current hold per lot', () => {
  it('a second hold on the same lot is refused, and the database would refuse it too', () => {
    const r = db.transaction((t) => receive(t, [{ resourceId: res.PACK, quantity: 3, lot: 'LOT-1' }], { receiptId: null, receiptCode: null, actor: null, at: now.toISOString() }));
    expect(r.ok).toBe(true);
    expect(holdLot(db, { resourceId: res.PACK, lot: 'LOT-1', reason: 'Check seal' }, ctx).ok).toBe(true);
    expect(fail(holdLot(db, { resourceId: res.PACK, lot: 'LOT-1', reason: 'Again' }, ctx)).message).toBe('Lot LOT-1 of Sterile packaging kit is already on hold');
    expect(() => db.insert(lotHolds).values({ resourceId: res.PACK, lot: 'LOT-1', reason: 'raw', heldAt: now.toISOString() }).run())
      .toThrow(/UNIQUE constraint failed/);
  });
});

describe('sign-in racing a password change in another process', () => {
  it('the old password does not open a session if the hash changed after it was checked', async () => {
    vi.resetModules();
    // Simulate another process: the admin's password reset commits while scrypt is running.
    let during: (() => void) | null = null;
    vi.doMock('@/modules/identity/password', async (orig) => {
      const real = await orig<typeof import('@/modules/identity/password')>();
      return { ...real, verifyPassword: (p: string, h: string) => { const ok = real.verifyPassword(p, h); during?.(); return ok; } };
    });
    const identity = await import('@/modules/identity');
    identity.resetThrottle();
    identity.ensureDemoUsers(db, now);
    during = () => {
      db.update(users).set({ passwordHash: 'scrypt$00$00' }).where(eq(users.username, 'planner')).run();
      during = null;
    };
    const r = identity.signIn(db, { username: 'planner', password: 'demo' }, now);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.message).toBe('Wrong username or password.');
    expect(identity.listSecurityEvents(db, 5).some((e) => e.detail === 'changed during sign-in')).toBe(true);
    vi.doUnmock('@/modules/identity/password');
  });
});
