# Concurrency review: two users at once

What happens when two people (or two tabs, or two processes) act on the same thing at the same
time. Done on 28 Nov 2026 on the `races` branch; decision record ADR-33.

## How the app runs commands

- **One writer at a time.** Every change goes through a server action that calls one module
  command, and every command runs in one SQLite transaction (`runCommand`). better-sqlite3 is
  synchronous, so inside one Node process two commands can never interleave.
- **Across processes they can.** A second server instance, a maintenance script or a restart
  overlapping a request opens another connection to the same file. Before this review those
  collisions surfaced as `SQLITE_BUSY` errors.
- **Pages are snapshots.** The board refreshes every few seconds, and a dialog keeps what it was
  opened on. A command must therefore check that the thing it acts on is still in the state the
  user saw, not just in a valid state.

## Every write path

| Write | Guard against a second user | Test |
|---|---|---|
| Start / complete / fail / cancel an order step | Order `version` (optimistic lock); the dialog submits the version it opened on. Capacity and stock checks run inside the transaction | `production-service.test.ts`; e2e `board.spec.ts` (stale card), `orders.spec.ts` (dialog open across a refresh) |
| Start with a person | Person re-checked in the transaction (active, role works at the station, free); partial unique index on `orders.labour_id` | `labour.test.ts`; e2e `labour.spec.ts` (two users pick the same person) |
| Start with a machine (ADR-34) | Machine re-checked in the transaction (active, at the station, of the step's type, free); partial unique index on `orders.machine_id` | `machines.test.ts`; e2e `machines.spec.ts` (two users pick the same machine); `races.test.ts` (no machine on two steps) |
| Tick machines in a station edit | Only the machines the dialog showed are moved; a busy one is refused in the transaction; station `version` | `machines.test.ts` |
| Create order | Code from `max + 1` inside the transaction; unique index on `orders.code` | `races.test.ts` (codes unique under 4 processes) |
| Product definition | Product `revision` | `catalog.test.ts`; e2e `products.spec.ts` (second tab saves a stale definition) |
| Purchase receipt edit / post / cancel | Receipt `version` | `purchasing.test.ts`; e2e `receipts.spec.ts` |
| **Units, conversions, materials, machines, stations, product header, labour roles, people, users** | **Fixed:** each has a `version`; an edit names the version it was opened on, a stale one is refused with "… was changed by someone else since you opened it" and the dialog closes and refreshes. Before, the last save silently won (ADR-24) | `versioning.test.ts`; e2e `races.spec.ts` |
| Edit a record someone just deleted | `NOT_FOUND`, shown the same way as a stale edit | e2e `races.spec.ts` |
| Archive / restore | Sets an explicit state, so two clicks agree; archiving a busy person is refused in the transaction | `labour.test.ts` |
| Delete | "Is it in use?" checked inside the delete's transaction | module tests |
| **Reorder stations** | **Fixed:** the whole renumbering is one transaction (it was one per station) | code review |
| Hold a lot | Checked in the transaction; **added** a partial unique index (one current hold per lot) | `versioning.test.ts` |
| Users: last active admin | Checked in the transaction | `identity.test.ts` |
| **Sign in** | **Fixed:** the user row is read again inside the session transaction, so a password reset or deactivation that lands while scrypt runs does not let the old password in | `versioning.test.ts` |
| Reset demo | One transaction; row ids are never reused, so a stale tab gets "not found", never someone else's order | `seed.test.ts` |

## The database layer

- **Fixed: `BEGIN IMMEDIATE`.** Commands take the write lock before they read. A deferred
  transaction reads, and if another connection commits before it writes, SQLite refuses the write
  with `SQLITE_BUSY_SNAPSHOT`; no amount of waiting fixes that. With the lock taken first, what
  the command checked is still true when it writes.
- **Fixed: `busy_timeout = 5000`.** A connection that finds the lock taken waits up to 5 seconds
  instead of failing at once.
- **Proof.** `tests/integration/races.test.ts` starts 4 processes that each run 150 real commands
  against one database file, on the same few orders and people. Before the fix, 356 of 600
  commands threw `SQLITE_BUSY`/`SQLITE_BUSY_SNAPSHOT` (each a "Something went wrong" for a user).
  After it, none do: collisions come back as refusals ("This order changed", "… is already
  working on ORD-…"). Afterwards no station is over capacity, no person is on two steps, stock
  reconciles with the ledger and order codes are unique.

## Reviewed, no change

- **Role check before the command.** A step action picks the permission (operator or QA) from the
  order's current step just before running. If the order moved in between, the version the user
  sent no longer matches and the command refuses, so the check cannot be used to act on a step
  the role does not own.
- **Double click.** Every submit button disables while its action runs.
- **Sign-in throttle** lives in one process's memory (ADR-31); several instances would need a
  shared store. Listed in `docs/SECURITY.md`.

## What production would still need

Postgres (or a single writer service) if the app ever runs as several instances under load:
SQLite serialises writers, which is right for one line's worth of operators but not for many
sites. A record-level audit log of master-data edits (who changed what), not just the refusal.
