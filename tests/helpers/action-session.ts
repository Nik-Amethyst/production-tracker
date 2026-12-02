import { vi } from 'vitest';
import type { Db } from '@/shared/db/client';
import { signIn } from '@/modules/identity';

/**
 * Run server actions in Vitest as a browser would call them (POST with the session cookie), with
 * the real `authorize` and permission checks. Only Next's request scope is faked: the cookie jar,
 * the request headers, `revalidatePath` and `redirect`. The test file must call
 * `vi.mock('next/headers', …)` etc. through `mockNextRequest()` at the top level.
 */
export const jar = new Map<string, string>();

export const nextHeadersMock = () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string | { name: string; value: string }, value?: string) => {
      if (typeof name === 'string') jar.set(name, value ?? ''); else jar.set(name.name, name.value);
    },
    delete: (name: string | { name: string }) => { jar.delete(typeof name === 'string' ? name : name.name); },
    has: (name: string) => jar.has(name),
  }),
  headers: async () => new Headers(),
});
export const nextCacheMock = () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() });
export class RedirectError extends Error {
  constructor(public url: string) { super(`NEXT_REDIRECT ${url}`); }
}
export const nextNavigationMock = () => ({
  redirect: (url: string) => { throw new RedirectError(url); },
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
});

/** Point the app's database at this test's. */
export function useDb(db: Db): void {
  const g = globalThis as unknown as { __mfgDbs?: Map<string, Db>; __mfgOpen?: string };
  g.__mfgDbs = new Map([['demo', db]]);
  g.__mfgOpen = 'demo';
}

/** Sign in as this user (real password check) and put the session cookie in the jar. */
export function signInAs(db: Db, username: string, password: string): void {
  const r = signIn(db, { username, password }, new Date());
  if (!r.ok) throw new Error(`sign-in as ${username} failed: ${r.error.message}`);
  jar.clear();
  jar.set('session', r.value.token);
}

export function signOutJar(): void {
  jar.clear();
}
