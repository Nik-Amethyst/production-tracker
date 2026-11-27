# Users, sign-in and roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Real sign-in, four roles checked on the server, and an admin Users page.

**Architecture:** New `identity` module (users, sessions, permissions) with no module
dependencies. App pages move into the `(app)` route group whose layout requires a user; server
actions resolve the user from the session cookie, check a permission and stamp `user.name`.

**Tech Stack:** Next.js 15 server actions, better-sqlite3 + Drizzle, Zod, Node `crypto`, Vitest,
Playwright.

**Spec:** `docs/superpowers/specs/2026-11-27-users-and-roles-design.md`

## Global Constraints

- Cookie `session`, httpOnly, sameSite lax, secure in production, 12 h; DB stores SHA-256 of token.
- Passwords: scrypt (N=16384, r=8, p=1, 64-byte key, 16-byte salt), stored `scrypt$<salt hex>$<key hex>`.
- Roles `ADMIN | PLANNER | OPERATOR | QA`; permissions `users.manage`, `demo.reset`,
  `orders.manage`, `receipts.manage`, `setup.manage`, `steps.run`, `inspection.decide`,
  `lots.hold`. Admin has all.
- Demo accounts: admin/Ploy, planner/Arthit, operator/Nok, qa/Somchai, password `demo`.
- Refusal message: `Your role (<Role label>) cannot <verb phrase>.`
- Module boundary: `identity` imports no other module; others never import it (only `src/app`).

## Review Focus

1. Expired or deleted session cookie → redirected to /login, never a 500.
2. Deactivated user mid-session → next action refused, next page load goes to /login.
3. Operator posting a crafted action for an inspection step → refused server-side.
4. Admin demoting themselves while the only admin → refused with the last-admin message.
5. Reset demo while signed in → still signed in afterwards.

---

### Task 1: identity module

**Files:** create `src/modules/identity/{schema,password,permissions,service,index}.ts`,
`drizzle/0006_users.sql` (generated), modify `src/shared/db/schema.ts`, `eslint.config.mjs`;
test `tests/unit/identity-password.test.ts`, `tests/integration/identity.test.ts`.

**Interfaces (produces):**
- `type Role`, `ROLES`, `ROLE_LABEL`, `type Permission`, `can(role, p): boolean`, `refusal(role, p): string`
- `hashPassword(pw): string`, `verifyPassword(pw, stored): boolean`
- `signIn(db, {username, password}, now): Result<{ token, user }>`, `signOut(db, token)`,
  `userForSession(db, token, now): SessionUser | null` (`{ id, username, name, role }`)
- `listUsers(db)`, `createUser(db, input, now)`, `updateUser(db, id, input, now)`,
  `setUserActive(db, id, active, now)`, `deleteUser(db, id)`, `ensureDemoUsers(db, now, reset)`

- [ ] Tests: hash round-trip, wrong password false, malformed stored false; sign-in ok/wrong/inactive
  (same message), session expiry, sign-out; last-admin on demote/deactivate/delete; delete
  refused after sign-in; deactivate/role change/password change ends sessions; duplicate username.
- [ ] Implement, generate migration, lint rule, run tests, commit.

### Task 2: sign-in pages and route group

**Files:** `git mv` app pages into `src/app/(app)/`; create `src/app/(app)/layout.tsx` (shell),
slim root layout; `src/app/login/{page.tsx,actions.ts}`; `src/lib/session.ts`
(`currentUser()`, `requireUser()`); `src/middleware.ts`; `src/components/user-menu.tsx`; seed
bootstrap calls `ensureDemoUsers`.

- [ ] Login form, demo account buttons, sign out; layout redirects without user; commit.

### Task 3: actions enforce permissions

**Files:** all `actions.ts`, `src/app/(app)/lots/export/route.ts`, `src/shared/actor.ts` (remove),
`src/components/operator-name.tsx` (remove) and its callers; production gets
`isAtInspection(db, orderId)`.

- [ ] `authorize(permission)` helper in `src/lib/session.ts` returns `{ user } | { error }`;
  every action uses it; drop the `actor` parameter everywhere; commit.

### Task 4: hide controls by role

- [ ] Pages compute `can(...)` flags and pass them to client components (board buttons, New order,
  cancel, receipts, setup edit/add, lot hold, reset); commit.

### Task 5: Users page

**Files:** `src/app/(app)/users/{page.tsx,actions.ts}`, nav item visible to admin.

- [ ] Table, create/edit dialog, deactivate/reactivate, delete; non-admin visiting gets 404-style
  "not allowed" page; commit.

### Task 6: end-to-end tests

- [ ] `tests/e2e/auth.setup.ts` signs in as admin and saves storage state; config uses it;
  `resetDemo` unchanged; new `auth.spec.ts` (login, wrong password, logout, operator cannot
  cancel, QA can hold) and `users.spec.ts`; a11y adds /login and /users; commit.

### Task 7: docs

- [ ] ADR-30 and ADR-7 marked superseded; README (sign-in, demo accounts, roles); SUMMARY.md/pdf
  (one page); AI_USAGE; interview prep; test counts; commit.
