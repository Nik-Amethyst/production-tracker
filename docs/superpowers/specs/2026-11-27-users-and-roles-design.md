# Users, sign-in and roles: design

Approved 27 Nov 2026. Supersedes ADR-7 (no authentication); recorded as ADR-30.

## Intent

Traceability for implants needs to know who did each step (ISO 13485, 21 CFR Part 11; see
`docs/RESEARCH.md` gap 6). Today the actor is a name typed into the browser. Replace it with real
users who sign in, roles checked on the server for every change, and an admin who manages users.

## Goals

- Sign in with username and password; sign out. Session in an httpOnly cookie, 12 hours.
- Users page (admin only): create, edit name, role and password, deactivate and reactivate,
  delete a user who has never signed in.
- Four roles, checked on the server for every server action and the CSV export:

  | Role | Can change |
  |---|---|
  | Admin | Everything, including Users and Reset demo |
  | Planner | Create and cancel orders, receipts, setup and products |
  | Operator | Start and complete steps that are not inspection |
  | QA | Start, pass and fail inspection steps; hold and release lots |

- Every signed-in user can view every page. Controls the role cannot use are hidden.
- Events and stock movements record the signed-in user's name, taken from the session on the
  server. The typed operator name goes away.

## Non-goals

SSO, password reset by email, self-service password change, per-record permissions, audit of
read access, electronic signatures (Part 11 signing meaning), rate limiting of sign-in.

## Anti-goals

- A reviewer blocked at a login screen: the login page lists the demo accounts and signs in with
  one click.
- A role that the UI hides but the server still accepts.

## Rules

- The last active admin cannot be demoted, deactivated or deleted.
- A user who has signed in is deactivated, not deleted (same rule as setup records).
- Deactivating a user, changing their role or password ends their sessions.
- Usernames: 3 to 32 characters, lowercase letters, digits, dot, dash, underscore; unique.
  Passwords: at least 4 characters (demo; a production system would require more).
- A wrong username or password gets one message that does not say which was wrong.

## Design

- **New module `identity`** owns `users` and `sessions`. Imports no other module. Exposes
  `signIn`, `signOut`, `userForSession`, user commands, `can(role, permission)`.
- **Passwords:** Node `crypto.scrypt` with a random salt, compared with `timingSafeEqual`. No new
  dependency.
- **Sessions:** a random 32-byte token in the cookie; the database stores its SHA-256 hash, so a
  copy of the database cannot be replayed as a cookie.
- **Pages:** all app pages move into the route group `src/app/(app)`, whose layout loads the
  user and redirects to `/login` when there is none. `/login` lives outside it, without the
  sidebar. A middleware redirects requests without a session cookie to `/login` early.
- **Actions:** each server action resolves the user from the cookie, checks the permission, and
  passes `{ actor: user.name }`. A refusal is a normal `ActionResult` error
  ("Your role (Operator) cannot cancel orders").
- **Inspection steps** are recognised by the order's current operation `isInspection`.
- **Demo accounts** `admin` (Ploy), `planner` (Arthit), `operator` (Nok), `qa` (Somchai), password
  `demo`: the same names as the seeded history. Created when the users table is empty, and on
  every start with `SEED_MODE=always`. **Reset demo** leaves users and sessions alone, so it signs
  nobody out.

## Approaches considered

- **A. Real sign-in (chosen):** server identity on every change; costs a login page, softened by
  one-click demo accounts.
- **B. User picker without passwords:** quicker to review, but anyone can pick Admin, so roles
  protect nothing.
- **Library (Auth.js, Lucia):** more moving parts than a credentials-only demo needs; scrypt and a
  sessions table are a few dozen lines and easy to explain.

## Left to the builder

Layout of the Users page and login page (follow the setup pages), exact messages, test split.
