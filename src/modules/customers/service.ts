import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { customers } from './schema';
import { err, ok, type Result } from '@/shared/result';
import { runCommand } from '@/shared/db/command';
import { checkVersion, versionField } from '@/shared/versioned';
import { codeSchema, nameSchema } from '@/shared/codes';
import type { Db, Tx } from '@/shared/db/client';

/** A customer as pages and orders see it (ADR-36). */
export type CustomerView = typeof customers.$inferSelect;

type Reader = Db | Tx;
const NOT_FOUND = 'Customer not found — they may have been deleted.';

export function listCustomers(db: Reader, opts: { includeArchived?: boolean } = {}): CustomerView[] {
  return db.select().from(customers).orderBy(asc(customers.name)).all().filter((c) => opts.includeArchived || c.active);
}

export function getCustomer(db: Reader, id: number): CustomerView | null {
  return db.select().from(customers).where(eq(customers.id, id)).get() ?? null;
}

const text = (max: number, what: string) => z.string(`${what} must be text`).trim().max(max, `${what} must be ${max} characters or fewer`).default('');
const fields = {
  name: nameSchema,
  contactName: text(80, 'Contact'),
  phone: text(40, 'Phone'),
  email: z.string('Email must be text').trim().max(120, 'Email must be 120 characters or fewer')
    .refine((s) => s === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), 'Enter a valid email address').default(''),
  address: text(300, 'Address'),
};
const createSchema = z.object({ code: codeSchema, ...fields });
const updateSchema = z.object({ id: z.number().int(), ...fields, ...versionField });

function invalid(input: unknown, schema: z.ZodType): Result<never> | null {
  const p = schema.safeParse(input);
  if (p.success) return null;
  const issue = p.error.issues[0];
  return err('INVALID_INPUT', issue.message, issue.path.length ? String(issue.path[0]) : undefined);
}

export function createCustomer(db: Db, input: unknown): Result<{ id: number }> {
  const bad = invalid(input, createSchema);
  if (bad) return bad;
  const v = createSchema.parse(input);
  return runCommand(db, (tx) => {
    if (tx.select().from(customers).where(eq(customers.code, v.code)).get()) {
      return err('INVALID_INPUT', `Code ${v.code} is already used`, 'code');
    }
    return ok({ id: tx.insert(customers).values(v).returning({ id: customers.id }).get().id });
  });
}

export function updateCustomer(db: Db, input: unknown): Result<void> {
  const bad = invalid(input, updateSchema);
  if (bad) return bad;
  const { id, version, ...v } = updateSchema.parse(input);
  return runCommand(db, (tx) => {
    const c = tx.select().from(customers).where(eq(customers.id, id)).get();
    if (!c) return err('NOT_FOUND', NOT_FOUND);
    const fresh = checkVersion(c.name, c.version, version);
    if (!fresh.ok) return fresh;
    tx.update(customers).set({ ...v, version: c.version + 1 }).where(eq(customers.id, id)).run();
    return ok(undefined);
  });
}

export function setCustomerActive(db: Db, input: { id: number; active: boolean }): Result<void> {
  return runCommand(db, (tx) => {
    const c = tx.select().from(customers).where(eq(customers.id, input.id)).get();
    if (!c) return err('NOT_FOUND', NOT_FOUND);
    tx.update(customers).set({ active: input.active, version: c.version + 1 }).where(eq(customers.id, c.id)).run();
    return ok(undefined);
  });
}

/** Only a customer no order names; otherwise archive (production says, via the callback). */
export function deleteCustomer(
  db: Db, input: { id: number }, isReferencedElsewhere: (tx: Tx, customerId: number) => boolean,
): Result<void> {
  return runCommand(db, (tx) => {
    const c = tx.select().from(customers).where(eq(customers.id, input.id)).get();
    if (!c) return err('NOT_FOUND', NOT_FOUND);
    if (isReferencedElsewhere(tx, c.id)) return err('IN_USE', `${c.name} has orders — archive them instead.`);
    tx.delete(customers).where(eq(customers.id, c.id)).run();
    return ok(undefined);
  });
}
