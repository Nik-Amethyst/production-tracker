import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../helpers/db';
import { seedWorkflow } from '../helpers/fixtures';
import type { Db } from '@/shared/db/client';
import { customers } from '@/shared/db/schema';
import { users } from '@/modules/identity/schema';
import { createCustomer, freeCustomerCode, listCustomers } from '@/modules/customers';
import {
  can, resetCustomerAccounts, signIn, updateUser, userForSession, ROLES, type Permission,
} from '@/modules/identity';
import { signUpCustomer, type SignUpInput } from '@/lib/customer-signup';
import { homeFor } from '@/lib/home';

/** Customer sign-up, the CUSTOMER role and its limits (ADR-38). */
const now = new Date('2026-11-30T05:00:00.000Z');
let db: Db;
beforeEach(() => {
  db = createTestDb();
  seedWorkflow(db);
});

const form = (over: Partial<Record<keyof SignUpInput, string>> = {}): SignUpInput => ({
  organisation: 'Riverside Bone Clinic', name: 'Dr. Pim', username: 'pim', email: 'pim@riverside.example',
  phone: '02 555 0199', password: 'a-good-password', ...over,
});
const fail = <T>(r: { ok: true; value: T } | { ok: false; error: { code: string; message: string; field?: string } }) =>
  (r.ok ? { code: 'ok', message: '', field: undefined } : r.error);

describe('sign-up', () => {
  it('creates the customer and a CUSTOMER account linked to it, which can sign in', () => {
    const r = signUpCustomer(db, form(), now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = listCustomers(db).find((x) => x.id === r.value.customerId)!;
    expect(c).toMatchObject({ code: 'RBC', name: 'Riverside Bone Clinic', contactName: 'Dr. Pim', email: 'pim@riverside.example', phone: '02 555 0199' });
    const s = signIn(db, { username: 'pim', password: 'a-good-password' }, now);
    expect(s.ok && s.value.user).toMatchObject({ role: 'CUSTOMER', customerId: r.value.customerId, name: 'Dr. Pim' });
    if (s.ok) expect(userForSession(db, s.value.token, now)).toMatchObject({ role: 'CUSTOMER', customerId: r.value.customerId });
  });

  it('a taken username leaves no customer behind', () => {
    expect(signUpCustomer(db, form(), now).ok).toBe(true);
    const before = listCustomers(db, { includeArchived: true }).length;
    expect(fail(signUpCustomer(db, form({ organisation: 'Another Clinic' }), now))).toMatchObject({ message: 'Username pim is taken', field: 'username' });
    expect(listCustomers(db, { includeArchived: true })).toHaveLength(before);
  });

  it('names the form field that is wrong', () => {
    expect(fail(signUpCustomer(db, form({ organisation: '  ' }), now))).toMatchObject({ field: 'organisation' });
    expect(fail(signUpCustomer(db, form({ email: '' }), now))).toMatchObject({ message: 'Enter your email address', field: 'email' });
    expect(fail(signUpCustomer(db, form({ email: 'nope' }), now))).toMatchObject({ message: 'Enter a valid email address', field: 'email' });
    expect(fail(signUpCustomer(db, form({ username: 'A B' }), now))).toMatchObject({ field: 'username' });
    expect(fail(signUpCustomer(db, form({ password: 'short' }), now))).toMatchObject({ field: 'password' });
    expect(fail(signUpCustomer(db, form({ name: '' }), now))).toMatchObject({ field: 'name' });
    expect(listCustomers(db).map((c) => c.code)).toEqual(['TEST']);
  });

  it('gives a free code from the name', () => {
    expect(freeCustomerCode(db, 'Northgate General Hospital')).toBe('NGH');
    expect(freeCustomerCode(db, 'Bumrungrad')).toBe('BUMRUN');
    expect(freeCustomerCode(db, 'โรงพยาบาล')).toBe('CUST');
    expect(freeCustomerCode(db, 'Test')).toBe('TEST-2'); // the fixture's TEST is taken
  });
});

describe('the CUSTOMER role', () => {
  it('has only the portal permission, and is not a staff role', () => {
    expect(ROLES).not.toContain('CUSTOMER');
    const staff: Permission[] = ['users.manage', 'demo.reset', 'orders.manage', 'receipts.manage', 'setup.manage', 'steps.run', 'inspection.decide', 'lots.hold'];
    for (const p of staff) expect(can('CUSTOMER', p), p).toBe(false);
    expect(can('CUSTOMER', 'portal.order')).toBe(true);
    expect(homeFor('CUSTOMER')).toBe('/portal');
  });

  it('staff cannot edit a customer account, only deactivate it', () => {
    const r = signUpCustomer(db, form(), now);
    if (!r.ok) throw new Error(r.error.message);
    expect(fail(updateUser(db, { id: r.value.userId, name: 'X', role: 'ADMIN', version: 0 }))).toMatchObject({ message: 'pim is a customer account — deactivate it instead.' });
    expect(db.select().from(users).where(eq(users.id, r.value.userId)).get()!.role).toBe('CUSTOMER');
  });

  it('reset demo data replaces customer accounts with the demo one', () => {
    expect(signUpCustomer(db, form(), now).ok).toBe(true);
    const lsmc = createCustomer(db, { code: 'LSMC', name: 'Lakeside Medical Centre' });
    if (!lsmc.ok) throw new Error('fixture');
    resetCustomerAccounts(db, lsmc.value.id, now);
    const accounts = db.select().from(users).where(eq(users.role, 'CUSTOMER')).all();
    expect(accounts.map((u) => [u.username, u.customerId])).toEqual([['customer', lsmc.value.id]]);
    expect(db.select().from(customers).all().length).toBeGreaterThan(0);
  });
});
