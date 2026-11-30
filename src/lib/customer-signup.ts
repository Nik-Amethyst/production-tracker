import { runCommand } from '@/shared/db/command';
import { err, ok, type Result } from '@/shared/result';
import type { Db } from '@/shared/db/client';
import { freeCustomerCode, insertCustomer } from '@/modules/customers';
import { addCustomerAccount, addGoogleCustomerAccount, pendingGoogleSignUp } from '@/modules/identity';

export type SignUpInput = {
  organisation: unknown; name: unknown; username: unknown; email: unknown; phone: unknown; password: unknown;
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Customer sign-up (ADR-38): a customer record and its CUSTOMER account, in one transaction, so a
 * taken username never leaves a customer behind. The person who signs up is the contact.
 * Errors name the sign-up form's fields (organisation, name, username, email, phone, password).
 */
export function signUpCustomer(db: Db, input: SignUpInput, now: Date): Result<{ customerId: number; userId: number }> {
  return runCommand(db, (tx) => {
    const organisation = str(input.organisation).trim();
    if (!organisation) return err('INVALID_INPUT', 'Enter your hospital or clinic name', 'organisation');
    const c = insertCustomer(tx, {
      code: freeCustomerCode(tx, organisation), name: organisation, contactName: str(input.name).trim(),
      email: str(input.email), phone: str(input.phone),
    });
    if (!c.ok) {
      // The customer's own "name" field is the organisation on this form.
      const field = c.error.field === 'name' ? 'organisation' : c.error.field === 'contactName' ? 'name' : c.error.field;
      return err(c.error.code, c.error.message, field);
    }
    if (!str(input.email).trim()) return err('INVALID_INPUT', 'Enter your email address', 'email');
    const u = addCustomerAccount(tx, { username: input.username, name: input.name, password: input.password, customerId: c.value.id }, now);
    if (!u.ok) return u;
    return ok({ customerId: c.value.id, userId: u.value.id });
  });
}

/**
 * Sign-up after Google (ADR-44): the person typed only their hospital, name and phone. The email is
 * the one Google verified, the username comes from it, and the account signs in with Google only.
 */
export function signUpCustomerWithGoogle(
  db: Db, input: { token: string | undefined; organisation: unknown; name: unknown; phone: unknown }, now: Date,
): Result<{ customerId: number; userId: number; username: string; sub: string }> {
  return runCommand(db, (tx) => {
    const who = pendingGoogleSignUp(tx, input.token, now);
    if (!who) return err('NOT_FOUND', 'Your Google sign-in has expired. Continue with Google again.');
    const organisation = str(input.organisation).trim();
    if (!organisation) return err('INVALID_INPUT', 'Enter your hospital or clinic name', 'organisation');
    const c = insertCustomer(tx, {
      code: freeCustomerCode(tx, organisation), name: organisation, contactName: str(input.name).trim(),
      email: who.email, phone: str(input.phone),
    });
    if (!c.ok) {
      const field = c.error.field === 'name' ? 'organisation' : c.error.field === 'contactName' ? 'name' : c.error.field;
      return err(c.error.code, c.error.message, field);
    }
    const u = addGoogleCustomerAccount(tx, { token: input.token, name: input.name, customerId: c.value.id }, now);
    if (!u.ok) return u;
    return ok({ customerId: c.value.id, userId: u.value.id, username: u.value.username, sub: who.sub });
  });
}
