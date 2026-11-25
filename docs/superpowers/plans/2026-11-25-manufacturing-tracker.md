# Manufacturing Process Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A runnable prototype that tracks orders through a seven-step implant production line, enforces capacity and material rules, records every change in an append-only log, and shows a dashboard, board, order, resource and workflow views. It ships as one Docker image.

**Architecture:** One Next.js 15 app (a modular monolith). The code is split into three modules (`production`, `inventory`, `traceability`), each with a pure domain layer, services and queries, and each owning its own SQLite tables. Every command runs in one synchronous better-sqlite3 transaction with an optimistic version check. UI pages are React Server Components that read through module queries. Mutations go through thin server actions.

**Tech Stack:** Node 20, Next.js 15 (App Router), React 19, TypeScript (strict), SQLite (better-sqlite3), Drizzle ORM + drizzle-kit, Zod, Tailwind CSS v4 + shadcn/ui, Recharts, Vitest, Playwright, ESLint + Prettier, Docker, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-25-manufacturing-tracker-design.md` (read it before any task; rule numbers R1–R11 and section numbers below refer to it)

## Global Constraints

- Node `>=20.9` (`engines` in package.json). Next.js `15.x`, React `19.x`, TypeScript `strict: true`.
- Running the app needs **no environment variables**. Optional: `DB_PATH` (default `./data/app.db`; the Docker image uses `/data/app.db`) and `SEED_MODE` = `if-empty` (default) | `always` (the Docker image sets `always`, per spec §12).
- Module boundary: code outside `src/modules/<m>/` imports that module **only** from `@/modules/<m>` (its `index.ts`). Exceptions: `src/seed/**`, `tests/**`, and `src/shared/db/schema.ts`, which re-exports the module schemas for drizzle-kit. ESLint enforces this.
- Dependency direction: `production` → `inventory`, `traceability`. `inventory` and `traceability` import no other module.
- Quantities are `REAL`. All quantity arithmetic goes through `roundQty(x) = Math.round(x * 1000) / 1000` (`src/shared/qty.ts`).
- `dueDate` is a date-only string `YYYY-MM-DD`. Timestamps are ISO-8601 UTC strings. "Late" and "at risk" are computed in the server's local timezone (R11; see Review Focus).
- Order codes: `ORD-` + 4-digit zero-padded sequence (`ORD-0001`).
- Exact copy:
  - Stale version: `This order changed — refreshed.`
  - Stock shortfall: `<resource name>: need <x> <unit>, available <y> <unit>` (e.g. `Ti-6Al-4V powder: need 2.4 kg, available 1.1 kg`)
  - At capacity: `<step name> is at capacity (<n>/<n>)`
- No authentication. The actor is an optional free-text operator name (trimmed, max 40 chars, empty → `null`, shown as "Unknown").
- UI language is English.
- `Software Engineer Assignment.pdf` is never committed (`.gitignore` already excludes `*.pdf` outside `docs/`).
- Commit after each task. End commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Docker is **not installed** on the dev machine. Tasks needing it (14, 16) verify through CI or after the user installs Docker Desktop/OrbStack. Never claim a Docker build passed without having seen its output.

## Review Focus

1. **Floating-point drift.** Reserving and consuming fractional amounts (0.1 + 0.2 …) must not leave stock at `0.30000000000000004` or refuse a start that is exactly covered. Expect exact 3-decimal results. → test in Task 3.
2. **Invalid form input.** Quantity 0, negative, non-integer or blank; empty product; negative or NaN actuals; restock ≤ 0. Expect a field-level message and no state change, never a 500. → tests in Tasks 3 and 6.
3. **Due today is not late.** An order due today becomes late only after the end of that calendar day. Due in 2 days at step 4 is "at risk"; at step 6 it is not. → test in Task 7.
4. **Stale UI after "Reset demo data" or in a second tab.** Acting on an order that no longer exists, or has moved on, gives `NOT_FOUND` or the stale-version message, never a crash. → tests in Task 6 (service) and Task 10 (e2e).
5. **Unknown URLs.** `/orders/ORD-9999` and `/resources/NOPE` show a not-found page with a link back. → e2e in Tasks 11 and 13.

---

## File Structure

```
package.json · tsconfig.json · next.config.ts · drizzle.config.ts · vitest.config.ts
playwright.config.ts · eslint.config.mjs · .prettierrc · components.json
Dockerfile · docker-compose.yml · .dockerignore · .github/workflows/ci.yml · README.md
drizzle/                         generated SQL migrations (committed)
src/
  instrumentation.ts             server start: migrate + seed (Task 8)
  shared/
    result.ts                    Result<T>, RuleViolation, ok/err, RuleError
    qty.ts                       roundQty
    actor.ts                     normaliseActor
    db/client.ts                 getDb(), openDb(path)
    db/schema.ts                 re-exports module schemas + app_meta table
    db/command.ts                runCommand(db, fn) – transaction wrapper
    format.ts                    formatQty, formatDate, formatDateTime
  modules/
    inventory/   schema.ts · domain/stock.ts · service.ts · queries.ts · index.ts
    traceability/ schema.ts · service.ts · queries.ts · index.ts
    production/  schema.ts · domain/machine.ts · domain/status.ts · service.ts · queries.ts · index.ts
  seed/          data.ts · seed.ts
  app/
    layout.tsx · globals.css · actions.ts · not-found.tsx
    page.tsx (dashboard) · board/page.tsx · orders/page.tsx · orders/[code]/page.tsx
    resources/page.tsx · resources/[code]/page.tsx · workflow/page.tsx · api/health/route.ts
  components/
    ui/ (shadcn) · app-nav.tsx · operator-name.tsx · auto-refresh.tsx · new-order-dialog.tsx
    order-card.tsx · complete-dialog.tsx · cancel-order-button.tsx · restock-dialog.tsx
    reset-demo-button.tsx · kpi-tile.tsx · wip-chart.tsx · consumption-chart.tsx · order-stepper.tsx
tests/
  helpers/db.ts                  createTestDb(), assertStockReconciles()
  unit/ · integration/ · e2e/
docs/ SUMMARY.md · SUMMARY.pdf · DECISIONS.md · AI_USAGE.md
```

---

### Task 1: Project scaffold and tooling

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `eslint.config.mjs`, `.prettierrc`, `components.json`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `src/app/api/health/route.ts`, `src/shared/qty.ts`
- Test: `tests/unit/qty.test.ts`

**Interfaces:**
- Produces: `roundQty(x: number): number`; `GET /api/health` → `200 {"status":"ok"}`; npm scripts `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `test:e2e`, `db:generate`, `format`; path alias `@/*` → `src/*`.

- [ ] **Step 1: Scaffold.** Run `npx create-next-app@15 . --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --no-turbopack` (accept the existing `docs/` and `.gitignore`; merge the `.gitignore` entries, keeping `*.pdf` / `!docs/**/*.pdf`). Then `npx shadcn@latest init -d` and `npx shadcn@latest add button dialog alert-dialog input label select table badge card sonner textarea tooltip`. Install `better-sqlite3 drizzle-orm zod recharts`, dev: `drizzle-kit vitest @vitest/coverage-v8 @types/better-sqlite3 prettier @playwright/test`.
- [ ] **Step 2: Configure.**
  - `next.config.ts`: `output: 'standalone'`, `serverExternalPackages: ['better-sqlite3']`.
  - `tsconfig`: `strict: true`.
  - `package.json`: `"engines": {"node": ">=20.9"}`.
  - `vitest.config.ts`: node environment, `@` alias, include `tests/unit/**` and `tests/integration/**`.
  - `eslint.config.mjs`: add a `no-restricted-imports` pattern banning `@/modules/*/*` (deep imports) everywhere except `src/modules/**` own-module relative imports, `src/seed/**`, `tests/**`, `src/shared/db/schema.ts`. Also ban `@/modules/production` from inside `src/modules/inventory/**` and `src/modules/traceability/**`.
- [ ] **Step 3: Write the failing test** `tests/unit/qty.test.ts`:
```ts
expect(roundQty(0.1 + 0.2)).toBe(0.3);
expect(roundQty(2.0004)).toBe(2);
expect(roundQty(-1.23456)).toBe(-1.235);
```
- [ ] **Step 4:** `npm test` → FAIL (module not found). Implement `src/shared/qty.ts`. `npm test` → PASS.
- [ ] **Step 5: Health route + boundary rule check.** Add `GET /api/health`. Create a throwaway file `src/app/_probe.ts` containing `import x from '@/modules/inventory/service'`, run `npm run lint` and expect a `no-restricted-imports` error, then delete the file.
- [ ] **Step 6:** `npm run lint && npm run typecheck && npm run build` → all succeed.
- [ ] **Step 7: Commit** `chore: scaffold Next.js app with tooling and module boundary lint`.

---

### Task 2: Shared kernel, schema and migrations

**Files:**
- Create: `src/shared/result.ts`, `src/shared/actor.ts`, `src/shared/format.ts`, `src/shared/db/client.ts`, `src/shared/db/schema.ts`, `src/shared/db/command.ts`, `src/modules/*/schema.ts` (3 files), `drizzle.config.ts`, `drizzle/*` (generated), `tests/helpers/db.ts`
- Test: `tests/unit/shared.test.ts`, `tests/integration/db.test.ts`

**Interfaces:**
- Produces:
```ts
// result.ts
export type ViolationCode = 'NOT_FOUND'|'NOT_ACTIVE'|'WRONG_STAGE'|'AT_CAPACITY'|'INSUFFICIENT_STOCK'
  |'OVER_AVAILABLE'|'NOT_INSPECTION'|'INVALID_REWORK_TARGET'|'STALE_VERSION'|'INVALID_INPUT';
export type RuleViolation = { code: ViolationCode; message: string; field?: string };
export type Result<T> = { ok: true; value: T } | { ok: false; error: RuleViolation };
export const ok: <T>(value: T) => Result<T>;
export const err: (code: ViolationCode, message: string, field?: string) => Result<never>;
export class RuleError extends Error { violation: RuleViolation }
// actor.ts
export function normaliseActor(raw: unknown): string | null;   // trim, max 40, '' → null
// db/client.ts
export type Db = BetterSQLite3Database<typeof schema>;
export type Tx = Db;   // drizzle sync transaction handle, same API
export function openDb(path: string): Db;   // ':memory:' allowed; enables WAL + foreign_keys
export function getDb(): Db;                // singleton on globalThis, path = process.env.DB_PATH ?? './data/app.db', mkdir -p dir
export function runMigrations(db: Db): void; // migrationsFolder = path.join(process.cwd(), 'drizzle')
// db/command.ts
export function runCommand<T>(db: Db, fn: (tx: Tx) => Result<T>): Result<T>;
//   runs fn in db.transaction; on err result throws RuleError to roll back, catches it, returns the err
// format.ts
export function formatQty(q: number, unit: string): string;   // "2.4 kg", trims trailing zeros
export function formatDate(d: string): string;                // "23 Nov 2026"
export function formatDateTime(iso: string): string;          // "23 Nov 2026, 14:05"
```
- Tables (snake_case columns; Drizzle camelCase fields):
  - `production/schema.ts`: `steps(id pk, code uniq, name, sequence uniq, capacity int, is_inspection bool, description)`, `recipe_lines(id pk, step_id fk, resource_id int, quantity_per_unit real)` (resource_id has no FK, because it crosses a module boundary), `orders(id pk, code uniq, product, case_ref, quantity int, priority text, due_date text, status text, current_step_id int null, stage text null, rework_count int default 0, version int default 0, created_at, updated_at)`.
  - `inventory/schema.ts`: `resources(id pk, code uniq, name, kind text, unit, on_hand real default 0, reserved real default 0, low_stock_threshold real null)`, `stock_movements(id pk, resource_id fk, order_id int null, order_code text null, step_id int null, type text, quantity real, actor text null, note text null, at text)`.
  - `traceability/schema.ts`: `order_events(id pk, order_id int, order_code text, type text, step_id int null, step_name text null, payload text json, actor text null, at text)`, index on `(order_id, id)` and `(id desc)`.
  - `shared/db/schema.ts`: re-exports all three, plus `app_meta(key pk, value)`.
  - `order_code` and `step_name` on log rows are immutable snapshots, so log reads never join across modules.

- [ ] **Step 1: Write failing tests.**
  - `tests/unit/shared.test.ts`: `normaliseActor('  Ann ')` → `'Ann'`; `normaliseActor('')` → `null`; `normaliseActor('x'.repeat(50))` has length 40; `normaliseActor(42)` → `null`; `formatQty(2.4,'kg')` → `'2.4 kg'`; `formatQty(3,'h')` → `'3 h'`.
  - `tests/integration/db.test.ts`: `createTestDb()` returns a db where `select from steps` gives `[]`. `runCommand` returning `err` rolls back an insert made inside it (row count stays 0). `runCommand` returning `ok` commits.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** the files above. Run `npm run db:generate` (drizzle-kit generate) to create `drizzle/0000_*.sql`. `tests/helpers/db.ts` exports `createTestDb(): Db` (`openDb(':memory:')` + `runMigrations`) and `assertStockReconciles(db): void` (for every resource: `onHand == roundQty(Σ RESTOCK + Σ ADJUST − Σ CONSUME)` and `reserved == roundQty(Σ RESERVE − Σ RELEASE)` over MATERIAL resources, and `0 ≤ reserved ≤ onHand`; uses `expect`).
- [ ] **Step 4:** `npm test` → PASS. `npm run typecheck` → clean.
- [ ] **Step 5: Commit** `feat: shared kernel, schemas and migrations`.

---

### Task 3: Inventory module

**Files:**
- Create: `src/modules/inventory/domain/stock.ts`, `service.ts`, `queries.ts`, `index.ts`
- Test: `tests/unit/inventory-stock.test.ts`, `tests/integration/inventory.test.ts`

**Interfaces:**
- Consumes: `Db`, `Tx`, `Result`, `err/ok`, `roundQty`, `runCommand` (Task 2).
- Produces (all exported from `@/modules/inventory`):
```ts
export type ResourceKind = 'MATERIAL' | 'MACHINE' | 'LABOUR';
export type Line = { resourceId: number; quantity: number };
export type MovementRef = { orderId: number; orderCode: string; stepId: number; actor: string | null; at: string };
export type ResourceView = { id; code; name; kind: ResourceKind; unit; onHand; reserved; available; lowStockThreshold: number | null; isLow: boolean };
// domain (pure)
export function checkCanReserve(resources: ResourceView[], lines: Line[]): Result<void>;
export function checkCanConsume(resources: ResourceView[], ownReserved: Line[], actual: Line[]): Result<void>;
// service (tx-scoped; callers own the transaction)
export function reserve(tx: Tx, lines: Line[], ref: MovementRef): Result<void>;   // MATERIAL lines only
export function release(tx: Tx, lines: Line[], ref: MovementRef): void;
export function consume(tx: Tx, reserved: Line[], actual: Line[], ref: MovementRef): Result<void>;
//   releases `reserved`, writes CONSUME for every actual line (all kinds), decrements onHand for MATERIAL
export function restock(db: Db, input: { resourceId: number; quantity: number; note?: string }, ctx: { actor: string | null; now: Date }): Result<void>;
export function getResourcesByIds(tx: Tx, ids: number[]): ResourceView[];
// queries
export function listResources(db: Db): ResourceView[];            // MATERIAL first, then MACHINE, LABOUR; by name
export function getResourceByCode(db: Db, code: string): ResourceView | null;
export function getResourceLedger(db: Db, resourceId: number, limit = 100): Movement[];  // newest first
export function getLowStock(db: Db): ResourceView[];
export function getConsumptionByDay(db: Db, days: number, now: Date): { day: string; resourceId: number; quantity: number }[];
```
- `isLow` = MATERIAL && threshold != null && `available < threshold`. `available = roundQty(onHand − reserved)` for MATERIAL. For MACHINE/LABOUR, onHand/reserved/available are `0` and the UI ignores them.

- [ ] **Step 1: Write failing unit tests** (`inventory-stock.test.ts`), with a fixture powder `{ name: 'Ti-6Al-4V powder', unit: 'kg', kind: 'MATERIAL', onHand: 5, reserved: 3.9 }` (available 1.1) and labour `TECH`:
  - `checkCanReserve(res, [{powder, 2.4}])` → err `INSUFFICIENT_STOCK`, message exactly `Ti-6Al-4V powder: need 2.4 kg, available 1.1 kg`.
  - `checkCanReserve(res, [{powder, 1.1}])` → ok (exactly covered).
  - `checkCanReserve(res, [{TECH, 999}])` → ok (labour never blocks).
  - `checkCanConsume(res, [{powder, 1}], [{powder, 2.1}])` → ok (1 own + 1.1 available). `[{powder, 2.2}]` → err `OVER_AVAILABLE`.
  - `checkCanConsume(res, [], [{powder, -1}])` → err `INVALID_INPUT`. NaN → `INVALID_INPUT`.
- [ ] **Step 2: Write failing integration tests** (`inventory.test.ts`) using `createTestDb()` with resources inserted directly:
  - `restock(+10)` → onHand 10, one RESTOCK movement. `restock(0)` and `restock(-5)` → `INVALID_INPUT` (field `quantity`), with no movement.
  - In `runCommand`: `reserve(1.1)` → reserved 1.1. `consume(reserved [1.1], actual [1.3])` → onHand 8.7, reserved 0. Then `assertStockReconciles`.
  - Drift (Review Focus 1): restock 0.3; reserve 0.1 three times in three commands (all ok); a fourth reserve of 0.001 → `INSUFFICIENT_STOCK`; consume each → onHand exactly `0`. Then `assertStockReconciles`.
  - A failing `reserve` inside `runCommand` leaves no RESERVE movement.
  - `getConsumptionByDay(db, 14, now)` groups CONSUME by local date and excludes older than 14 days.
- [ ] **Step 3:** `npm test` → FAIL. Implement. `npm test` → PASS.
- [ ] **Step 4: Commit** `feat(inventory): stock rules, ledger service and queries`.

---

### Task 4: Traceability module

**Files:**
- Create: `src/modules/traceability/service.ts`, `queries.ts`, `index.ts`
- Test: `tests/integration/traceability.test.ts`

**Interfaces:**
- Produces:
```ts
export type EventType = 'CREATED'|'STARTED'|'COMPLETED_STEP'|'INSPECTION_FAILED'|'REWORK_SENT'|'FINISHED'|'CANCELLED';
export type NewEvent = { orderId: number; orderCode: string; type: EventType; stepId: number | null; stepName: string | null;
  payload?: Record<string, unknown>; actor: string | null; at: string };
export type OrderEvent = NewEvent & { id: number; payload: Record<string, unknown> };
export function record(tx: Tx, events: NewEvent[]): void;
export function timeline(db: Db, orderId: number): OrderEvent[];         // oldest first
export function recentActivity(db: Db, limit = 10): OrderEvent[];       // newest first
export function eventsOfType(db: Db, orderId: number, type: EventType): OrderEvent[];
```
- `COMPLETED_STEP` and `INSPECTION_FAILED` payloads carry `{ lines: { resourceId, resourceName, unit, planned, actual }[] }`. The order-detail consumption table is built from these.

- [ ] **Step 1: Write failing tests:** record 3 events → `timeline` returns them oldest first with `payload` parsed back to an object. `recentActivity(db, 2)` returns the 2 newest. Events for another order are excluded from `timeline`.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(traceability): append-only order event log`.

---

### Task 5: Production domain (pure state machine)

**Files:**
- Create: `src/modules/production/domain/machine.ts`
- Test: `tests/unit/production-machine.test.ts`

**Interfaces:**
- Consumes: `Result`, `err`, `ok`, `Line` (type only, from `@/modules/inventory`), `roundQty`.
- Produces:
```ts
export type OrderStatus = 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
export type Stage = 'WAITING' | 'IN_PROGRESS';
export type Priority = 'NORMAL' | 'URGENT';
export type OrderState = { id: number; code: string; status: OrderStatus; currentStepId: number | null; stage: Stage | null;
  quantity: number; reworkCount: number; version: number };
export type StepDef = { id: number; code: string; name: string; sequence: number; capacity: number; isInspection: boolean;
  recipe: { resourceId: number; quantityPerUnit: number }[] };
export function plannedLines(step: StepDef, quantity: number): Line[];
export function decideStart(order: OrderState, step: StepDef, inProgressAtStep: number): Result<{ reserve: Line[] }>;
export function decideComplete(order: OrderState, steps: StepDef[]): Result<{ nextStepId: number } | { finished: true }>;
export function decideFail(order: OrderState, steps: StepDef[], reworkStepId: number, reason: string): Result<{ reworkStepId: number }>;
export function decideCancel(order: OrderState): Result<{ wasInProgress: boolean }>;
```
- Steps are ordered by `sequence`. "Earlier" means a lower `sequence`.

- [ ] **Step 1: Write failing tests** with the 7 seeded step definitions (spec §5.4; QC is sequence 5, `isInspection: true`) and `order = { status:'ACTIVE', currentStepId: <step2>, stage:'WAITING', quantity: 4 }`:
  - `plannedLines(printing, 4)` → powder `2.4`, argon `8`, SLM `24`, technician `2`.
  - `decideStart(order, printing, 1)` → ok, reserve equals plannedLines. `decideStart(order, printing, 2)` → `AT_CAPACITY`, message `3D Printing (SLM) is at capacity (2/2)`.
  - `decideStart` on an IN_PROGRESS order → `WRONG_STAGE`. On a CANCELLED order → `NOT_ACTIVE`.
  - `decideComplete` at step 2 IN_PROGRESS → `{ nextStepId: step3.id }`. At step 7 → `{ finished: true }`. On a WAITING order → `WRONG_STAGE`.
  - `decideFail` at QC IN_PROGRESS with target step 2 and reason `'Porosity'` → ok. Target 5 or 6 → `INVALID_REWORK_TARGET`. At step 4 (not inspection) → `NOT_INSPECTION`. Reason `'  '` → `INVALID_INPUT` with field `reason`.
  - `decideCancel` on WAITING → `{ wasInProgress: false }`. On IN_PROGRESS → `true`. On COMPLETED → `NOT_ACTIVE`.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(production): order state machine`.

---

### Task 6: Production services (commands)

**Files:**
- Create: `src/modules/production/service.ts`, `src/modules/production/index.ts` (exports so far)
- Test: `tests/integration/production-service.test.ts`, `tests/helpers/fixtures.ts`

**Interfaces:**
- Consumes: Task 3 `reserve/release/consume/getResourcesByIds/checkCanConsume`, Task 4 `record`, Task 5 `decide*`, `plannedLines`, `runCommand`, `normaliseActor`.
- Produces (from `@/modules/production`):
```ts
export type Ctx = { actor: string | null; now: Date };
export const createOrderSchema: z.ZodType<{ product: string; caseRef: string; quantity: number; priority: Priority; dueDate: string }>;
//   product 1–80 chars trimmed; caseRef 0–40; quantity int 1–100; dueDate /^\d{4}-\d{2}-\d{2}$/ and a real date
export function createOrder(db: Db, input: unknown, ctx: Ctx): Result<{ id: number; code: string }>;
export function startStep(db: Db, input: { orderId: number; version: number }, ctx: Ctx): Result<{ code: string }>;
export function completeStep(db: Db, input: { orderId: number; version: number; actuals: Line[] }, ctx: Ctx): Result<{ code: string; finished: boolean }>;
export function failInspection(db: Db, input: { orderId: number; version: number; actuals: Line[]; reworkStepId: number; reason: string }, ctx: Ctx): Result<{ code: string }>;
export function cancelOrder(db: Db, input: { orderId: number; version: number; reason?: string }, ctx: Ctx): Result<{ code: string }>;
// test helper (tests/helpers/fixtures.ts)
export function seedWorkflow(db: Db): { steps: StepDef[]; res: Record<string, number> };  // §5.4 steps + resources, no orders; restocks TI64 10 kg, ARGON 50 m³, PACK 20 kit
```
- Every command: `runCommand`; load order (missing → `NOT_FOUND`, message `Order not found — it may have been reset.`); decide; apply inventory/log effects; `UPDATE orders … SET version = version + 1 WHERE id = ? AND version = ?`; 0 rows → `STALE_VERSION` with exact copy. `actuals` must contain exactly the step's recipe resource ids, each finite and ≥ 0 (else `INVALID_INPUT`).
- Events written: create → `CREATED`; start → `STARTED`; complete → `COMPLETED_STEP` (+ `FINISHED` if last); fail → `INSPECTION_FAILED` (payload lines + reason) and `REWORK_SENT` (payload `{ toStepId, toStepName }`); cancel → `CANCELLED` (payload `{ reason, releasedReservation }`).
- The reservation to release on complete, fail or cancel equals `plannedLines(currentStep, quantity)` filtered to MATERIAL. The order's own RESERVE movements are the record of it.

- [ ] **Step 1: Write failing tests** (each ends with `assertStockReconciles(db)`):
  - create → code `ORD-0001`, at step 1 WAITING, `version` 0, one `CREATED` event. A second create gives `ORD-0002`.
  - create invalid (Review Focus 2): quantity `0`, `-1`, `1.5`, `'abc'`; product `''`; dueDate `'2026-02-30'` → each `INVALID_INPUT` with the right `field`, and no order row.
  - Full happy path, quantity 1: start and complete every step (QC passed via `completeStep`) → status COMPLETED, the last event is `FINISHED`, powder onHand `10 − 0.6`, reserved `0`.
  - Capacity: two orders started at printing, a third start → `AT_CAPACITY`, with no RESERVE movement for the third.
  - Stock: restock powder so available is 1.1, order quantity 4 → start at printing gives the exact shortfall copy.
  - Overage (R4): actual powder `reserved + available + 0.001` → `OVER_AVAILABLE`, state unchanged.
  - Fail at QC → back at the chosen step, WAITING, `reworkCount` 1, QC resources consumed. Completing printing again consumes powder again (a second CONSUME).
  - Cancel IN_PROGRESS → reservation released, status CANCELLED, earlier CONSUMEs untouched.
  - Stale (Review Focus 4): `startStep` with `version` 0 after another command bumped it → `STALE_VERSION`, message `This order changed — refreshed.`. `orderId: 9999` → `NOT_FOUND`.
- [ ] **Step 2:** FAIL → implement → PASS. `npm run lint` (boundaries) clean.
- [ ] **Step 3: Commit** `feat(production): transactional order commands`.

---

### Task 7: Production queries and status rules

**Files:**
- Create: `src/modules/production/domain/status.ts`, `src/modules/production/queries.ts`; modify `index.ts`
- Test: `tests/unit/production-status.test.ts`, `tests/integration/production-queries.test.ts`

**Interfaces:**
- Produces:
```ts
// status.ts (pure)
export function isLate(o: { status: OrderStatus; dueDate: string }, now: Date): boolean;
//   ACTIVE && now > local end-of-day(dueDate)
export function isAtRisk(o: { status; dueDate; stepSequence: number | null }, now: Date, totalSteps: number): boolean;
//   ACTIVE && !late && dueDate within 2 calendar days of today && stepSequence < totalSteps - 1
export function compareForColumn(a, b): number;   // URGENT first, then dueDate asc, then code asc (R10)
// queries
export type OrderCard = { id; code; product; caseRef; quantity; priority: Priority; dueDate; reworkCount; version;
  stage: Stage | null; status: OrderStatus; stepId: number | null; stepName: string | null; late: boolean; atRisk: boolean };
export type BoardColumn = { step: Omit<StepDef,'recipe'>; inProgress: OrderCard[]; waiting: OrderCard[]; atCapacity: boolean };
export function getBoard(db: Db, now: Date): BoardColumn[];
export function getOrderByCode(db: Db, code: string, now: Date): OrderCard | null;
export function getOrderProgress(db: Db, orderId: number): { step: Omit<StepDef,'recipe'>; state: 'done'|'current'|'upcoming'; visits: number }[];
export type OrderFilter = { q?: string; status?: OrderStatus; stepId?: number; priority?: Priority; late?: boolean };
export function listOrders(db: Db, filter: OrderFilter, now: Date): OrderCard[];  // q matches code/product/caseRef, case-insensitive
export function getWorkflow(db: Db): (StepDef & { recipe: { resourceId; quantityPerUnit }[] })[];
export function getStepRecipe(db: Db, stepId: number): StepDef;
export function getKpis(db: Db, now: Date): { active; completed; cancelled; late; atRisk };
export function getWip(db: Db): { stepId; stepName; capacity; waiting; inProgress; isBottleneck: boolean }[];
//   bottleneck = the step with max (waiting + inProgress) / capacity among steps with waiting > 0; at most one; ties → lower sequence
```
- `visits` = number of STARTED events at that step (rework shows as 2). It comes through traceability's `timeline`, not a join.

- [ ] **Step 1: Write failing unit tests** (Review Focus 3), with `now = new Date(2026, 10, 25, 15, 0)` (local):
  - `isLate` with due `'2026-11-25'` → false. Due `'2026-11-24'` → true. COMPLETED and overdue → false.
  - `isAtRisk` with due `'2026-11-27'` at sequence 4 of 7 → true. Same at sequence 6 → false. Due `'2026-11-30'` → false.
  - `compareForColumn` sorts `[NORMAL due 26th, URGENT due 30th, NORMAL due 25th]` → URGENT, 25th, 26th.
- [ ] **Step 2: Write failing integration tests** (on top of the `seedWorkflow` fixture plus commands): `getBoard` has 7 columns in sequence; the order shows in the right column and stage; `atCapacity` is true when in-progress equals capacity. `getOrderProgress` after a rework shows printing `visits: 2`. `listOrders({ q: 'ord-0002' })` finds it. `getWip` marks exactly one bottleneck.
- [ ] **Step 3:** FAIL → implement → PASS.
- [ ] **Step 4: Commit** `feat(production): board, order, list, workflow and KPI queries`.

---

### Task 8: Seed, reset and server startup

**Files:**
- Create: `src/seed/data.ts`, `src/seed/seed.ts`, `src/instrumentation.ts`
- Test: `tests/integration/seed.test.ts`

**Interfaces:**
- Produces:
```ts
export function seedDemo(db: Db, now: Date): void;   // wipes all module tables + app_meta, then seeds; sets app_meta.seeded_at = now ISO
export function isEmpty(db: Db): boolean;           // no steps
export function getSeededAt(db: Db): string | null;
export function bootstrap(db: Db, mode: 'if-empty' | 'always', now: Date): void;  // runMigrations, then seed per mode
```
- `instrumentation.ts` `register()`: when `process.env.NEXT_RUNTIME === 'nodejs'`, dynamically imports and calls `bootstrap(getDb(), process.env.SEED_MODE === 'always' ? 'always' : 'if-empty', new Date())`.
- Seed data (`data.ts`): the 7 steps and recipes exactly as spec §5.4. Resources:

| code | name | kind | unit | initial restock | low threshold |
|---|---|---|---|---|---|
| TI64 | Ti-6Al-4V powder | MATERIAL | kg | 30 | 5 |
| ARGON | Argon gas | MATERIAL | m³ | 60 | 20 |
| PACK | Sterile packaging kit | MATERIAL | kit | 40 | 10 |
| SLM | SLM printer | MACHINE | h | – | – |
| FURNACE | Heat-treatment furnace | MACHINE | h | – | – |
| CNC | CNC machine | MACHINE | h | – | – |
| CMM | CMM machine | MACHINE | h | – | – |
| STERI | Sterilisation cycle | MACHINE | cycle | – | – |
| ENG | Design engineer | LABOUR | h | – | – |
| TECH | Technician | LABOUR | h | – | – |
| QA | QA inspector | LABOUR | h | – | – |

- History is generated **only through the Task 3/6 commands**, with a back-dated `ctx.now` spread over the previous 12 days. That way ledger, caches and events are consistent by construction. There are 15 orders with realistic implant product names (e.g. "Cranial plate — left parietal", "Mandible reconstruction plate", "Acetabular cup", "Spinal cage L4–L5") and caseRefs like `CASE-2611-07`. They must end up with:
  - 2 COMPLETED and 1 CANCELLED;
  - one order with `reworkCount: 1`;
  - 3D Printing at 2/2 in progress, with ≥1 waiting there;
  - ≥1 late and ≥1 at-risk relative to `now`;
  - at least one order WAITING and one IN_PROGRESS somewhere other than printing;
  - Argon `available` below its threshold of 20 (low stock visible);
  - at least two orders URGENT.

- [ ] **Step 1: Write failing tests:** after `seedDemo(db, now)`, check every condition in the list above via the Task 3/7 queries; `assertStockReconciles(db)`; `getSeededAt(db) === now.toISOString()`. Running `seedDemo` twice gives the same counts (no duplication). `bootstrap(db, 'if-empty')` on a seeded db does not change `seeded_at`. `'always'` does.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3:** `npm run dev`, then `curl localhost:3000/api/health` → `{"status":"ok"}` and `./data/app.db` exists.
- [ ] **Step 4: Commit** `feat: demo seed, reset and startup bootstrap`.

---

### Task 9: App shell, server actions and New order

Load the **frontend-design** skill first and choose a visual direction: clean, calm, information-dense manufacturing ops UI; light theme; one accent colour; tabular numbers. Record the choices in a comment at the top of `globals.css`.

**Files:**
- Create: `src/app/actions.ts`, `src/app/not-found.tsx`, `src/components/app-nav.tsx`, `operator-name.tsx`, `auto-refresh.tsx`, `new-order-dialog.tsx`, `reset-demo-button.tsx`, `playwright.config.ts`
- Modify: `src/app/layout.tsx`
- Test: `tests/e2e/shell.spec.ts`

**Interfaces:**
- Consumes: Task 6 commands, Task 3 `restock`, Task 8 `seedDemo`, `getSeededAt`.
- Produces:
```ts
// actions.ts ('use server'); every action: normaliseActor(actor), call service with { actor, now: new Date() },
// revalidatePath('/', 'layout'), return ActionResult; never throws to the client
export type ActionResult = { ok: true; message: string; code?: string } | { ok: false; error: string; field?: string };
export async function createOrderAction(input: unknown, actor: unknown): Promise<ActionResult>;
export async function startStepAction(orderId: number, version: number, actor: unknown): Promise<ActionResult>;
export async function completeStepAction(orderId: number, version: number, actuals: Line[], actor: unknown): Promise<ActionResult>;
export async function failInspectionAction(orderId: number, version: number, actuals: Line[], reworkStepId: number, reason: string, actor: unknown): Promise<ActionResult>;
export async function cancelOrderAction(orderId: number, version: number, reason: string, actor: unknown): Promise<ActionResult>;
export async function restockAction(resourceId: number, quantity: number, note: string, actor: unknown): Promise<ActionResult>;
export async function resetDemoAction(): Promise<ActionResult>;
// operator-name.tsx (client)
export function useOperatorName(): string;   // localStorage key 'operatorName'
```
- Layout: left nav (Dashboard `/`, Production board `/board`, Orders `/orders`, Resources `/resources`, Workflow `/workflow`); "New order" primary button; operator chip (click to edit); footer with "Reset demo data" (alert-dialog confirm) and "Demo data since <formatDateTime(seeded_at)>"; `<Toaster/>` (sonner). `AutoRefresh` calls `router.refresh()` every 10 s, skipped while `document.hidden`.
- New order dialog: product, case ref, quantity (default 1), priority, due date (default today + 10 days). Field errors render under the field from `ActionResult.field`. On success: toast `ORD-00xx created`.
- `playwright.config.ts`: `webServer` = `npm run build && npm run start` with `DB_PATH=./data/e2e.db SEED_MODE=always`, `baseURL` `http://localhost:3000`, chromium only.

- [ ] **Step 1: Write failing e2e** `shell.spec.ts`: every nav link loads its page heading. Open New order, submit an empty product → inline error, no toast. Fill valid values → toast with `ORD-0016`. Set the operator name to "Ann" → it is still there after a reload. Reset demo data (confirm) → toast, and the "Demo data since" time changes. `/nope` shows the not-found page with a link home. (Pages other than this shell may be placeholders until Tasks 10–13.)
- [ ] **Step 2:** `npx playwright install chromium && npm run test:e2e` → FAIL. Implement → PASS.
- [ ] **Step 3: Commit** `feat(ui): app shell, server actions, new order, reset`.

---

### Task 10: Production board

**Files:**
- Create: `src/app/board/page.tsx`, `src/components/order-card.tsx`, `complete-dialog.tsx`, `cancel-order-button.tsx`
- Test: `tests/e2e/board.spec.ts`

**Interfaces:**
- Consumes: `getBoard`, `getStepRecipe`, `listResources` (for names/units), and the Task 9 actions.
- Produces: `<CompleteDialog order={OrderCard} step={StepDef} resources={ResourceView[]} steps={StepDef[]} />`. It is reused by order detail (Task 11).
- Columns as in spec §6, with the header `"<name> <inProgress>/<capacity>"`. Cards sort with `compareForColumn`. A card shows code (link to detail), product, qty, due date (red when late, amber when at risk), an URGENT flag and a "Rework ×n" badge.
- Primary action: WAITING → **Start** (disabled with a tooltip `"<step> is at capacity (n/n)"` when `atCapacity`). IN_PROGRESS → **Complete** (or **Pass / Fail** on an inspection step).
- The Complete dialog has one row per recipe line: resource, planned, actual input (pre-filled with planned), unit. Fail mode adds a reason textarea and a rework-step select limited to earlier steps. Action errors show as toasts with the exact service message. The stale-version error also calls `router.refresh()`.

- [ ] **Step 1: Write failing e2e** `board.spec.ts` (fresh seed via reset at test start):
  - 7 columns with names from spec §5.4.
  - The Start button in the 3D Printing waiting card is disabled, and its tooltip text matches the capacity copy.
  - Start a waiting Design Review order → it moves to IN PROGRESS.
  - Complete it with defaults → it appears in 3D Printing WAITING.
  - Fail a QC order back to 3D Printing with reason "Porosity" → it shows under 3D Printing with "Rework ×1" (or ×2 if already reworked).
  - Stale (Review Focus 4): open the board in two pages, start an order in page A, then click Start on the same card in page B → toast `This order changed — refreshed.`.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(ui): production board with step actions`.

---

### Task 11: Orders list and order detail

**Files:**
- Create: `src/app/orders/page.tsx`, `src/app/orders/[code]/page.tsx`, `src/app/orders/[code]/not-found.tsx`, `src/components/order-stepper.tsx`
- Test: `tests/e2e/orders.spec.ts`

**Interfaces:**
- Consumes: `listOrders`, `getOrderByCode`, `getOrderProgress`, traceability `timeline`, `CompleteDialog`, `cancelOrderAction`.
- Orders list (basic, with no filters yet): table of code, product, step, stage, priority, due date (late styling), status. Each row links to the detail page.
- Order detail:
  - header with code, product, case ref, qty, priority, due date, status badge and actions (same rules as the board card, plus Cancel with a confirm and optional reason);
  - `OrderStepper` with done/current/upcoming steps and a "×2" mark on revisited steps;
  - Consumption table built from the `COMPLETED_STEP`/`INSPECTION_FAILED` event payloads: step, resource, planned, actual, variance. Rows are grouped per visit, with a totals row per resource.
  - Timeline: event type in plain words ("Started 3D Printing (SLM)", "Failed inspection — Porosity → sent back to 3D Printing (SLM)"), actor (or "Unknown") and time.

- [ ] **Step 1: Write failing e2e** `orders.spec.ts`: the list shows 15 seeded orders and clicking one opens the detail. The reworked seeded order's detail shows a "×2" on the stepper and an INSPECTION_FAILED timeline entry with its reason. The consumption table has a totals row for Ti-6Al-4V powder. Cancelling an order → status CANCELLED and the actions disappear. `/orders/ORD-9999` → the not-found page with a link to `/orders` (Review Focus 5).
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(ui): orders list and order detail with timeline and consumption`.

---

### Task 12: Dashboard

**Files:**
- Modify: `src/app/page.tsx`
- Create: `src/components/kpi-tile.tsx`, `wip-chart.tsx`
- Test: `tests/e2e/dashboard.spec.ts`

**Interfaces:**
- Consumes: `getKpis`, `getWip`, `listOrders({ late: true })` plus at-risk orders, `getLowStock`, `recentActivity(10)`.
- KPI row: Active, Completed, Late, At risk, Low stock. Each tile links to the filtered page (the Orders filter links work after Task 17; until then they link to `/orders`).
- WIP per step: a Recharts stacked horizontal bar (in progress + waiting) with capacity as a reference marker. The bottleneck step is labelled "Bottleneck".
- Attention list: late orders ("ORD-0007 late (due 23 Nov)"), at-risk orders, low-stock materials ("Argon gas low: 14 m³ available (min 20)"), each linking to its page.
- Recent activity: the 10 newest events in the same wording as the timeline. A "Consumption last 14 days" placeholder card reads "Coming soon" until Task 19, or the card is omitted if Task 19 is cut.

- [ ] **Step 1: Write failing e2e:** the KPI values equal the counts derived from the seed (Active 12, Completed 2, Low stock ≥ 1). The attention list contains "Argon gas". Exactly one "Bottleneck" label is present. Recent activity has 10 rows.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(ui): dashboard with KPIs, WIP, attention and activity`.

---

### Task 13: Resources

**Files:**
- Create: `src/app/resources/page.tsx`, `src/app/resources/[code]/page.tsx`, `src/app/resources/[code]/not-found.tsx`, `src/components/restock-dialog.tsx`
- Test: `tests/e2e/resources.spec.ts`

**Interfaces:**
- Consumes: `listResources`, `getResourceByCode`, `getResourceLedger`, `restockAction`.
- Resources page: a Materials table (on hand, reserved, available, threshold, a "Low" badge, a Restock button) and a Machines & labour table (total consumed to date, last 14 days).
- Restock dialog: quantity > 0 and an optional note. Field errors appear inline.
- Resource detail: summary plus the ledger table (time, type, quantity signed by direction, order link, step, actor, note).

- [ ] **Step 1: Write failing e2e:** Argon shows the Low badge. Restock Argon 0 → inline error. Restock Argon 30 → the badge disappears and the ledger's first row is RESTOCK +30. `/resources/NOPE` → the not-found page (Review Focus 5).
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(ui): resources, restock and ledger`.

---

### Task 14: Docker and README

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `README.md`

**Interfaces:**
- Dockerfile: multi-stage on `node:20-bookworm-slim`. Stages: deps (`npm ci`), build (`npm run build`), runner. The runner copies `.next/standalone`, `.next/static`, `public` and `drizzle/`. It sets `ENV DB_PATH=/data/app.db SEED_MODE=always PORT=3000 HOSTNAME=0.0.0.0`, adds `VOLUME /data`, runs as the non-root `node` user, has a `HEALTHCHECK` that runs `node -e "fetch('http://localhost:3000/api/health')…"`, and `CMD ["node","server.js"]`.
- Check that the standalone trace includes `better-sqlite3`'s native binding. If it doesn't, copy `node_modules/better-sqlite3` explicitly.
- `docker-compose.yml`: one service `app`, `build: .`, `ports: ["3000:3000"]`, named volume `app-data:/data`.
- README:
  - one-paragraph pitch and screenshot placeholder;
  - **Run** in 3 ways: hosted link (Task 16), `docker compose up --build` → http://localhost:3000, and Node 20 (`npm ci && npm run dev`);
  - **Test**: `npm test`, `npm run test:e2e`;
  - project structure (the modules), a pointer to `docs/`;
  - "Demo data resets on container start; use Reset demo data in the sidebar any time."

- [ ] **Step 1:** If Docker is available, run `docker compose up --build -d`, then `curl localhost:3000/api/health` → ok, and a page loads with seeded data. Then `docker compose restart` → `seeded_at` changes. Otherwise, mark this step **pending** and verify it in Task 18's CI `docker build` job. Don't claim it passed.
- [ ] **Step 2:** Follow the README on a fresh clone into a temp directory (`git clone . /tmp/x && cd /tmp/x && npm ci && npm run build`) → it succeeds.
- [ ] **Step 3: Commit** `build: Dockerfile, compose and README`.

---

### Task 15: Handover documents

**Files:**
- Create: `docs/DECISIONS.md`, `docs/AI_USAGE.md`, `docs/SUMMARY.md`, `docs/SUMMARY.pdf`

- [ ] **Step 1: `DECISIONS.md`.** ADR-1 to ADR-11 from spec §11. For each: Context, Decision, Alternatives, Consequences, and "When we'd revisit". Add ADR-12 "Due date as calendar date; late after end of day".
- [ ] **Step 2: `AI_USAGE.md`.** Covers:
  - the tools used (Claude Code, superpowers skills, subagents for implementation and review, the frontend-design skill, Playwright for verification);
  - what the human decided versus what the AI drafted (the human approved the design, the stack and microservices-vs-monolith; asked questions of the client);
  - how output was checked (TDD, the stock invariant, per-task review, browser checks);
  - known limitations.
- [ ] **Step 3: `SUMMARY.md`.** Exactly one A4 page when rendered. It has five headed sections, matching the brief:
  1. summary of requirements;
  2. requirements → functional specification (a condensed table from spec §2);
  3. software design (modular monolith, modules, rules R2/R4/R6, event log);
  4. simplified user manual (5–7 numbered steps: create order → board start → complete → QC pass/fail → watch resources → dashboard);
  5. summary of the software (stack, how to run, tests, links).
- [ ] **Step 4:** Render the PDF with `npx md-to-pdf docs/SUMMARY.md` (or similar). Open it and confirm it is one page. Tighten the wording until it is.
- [ ] **Step 5: Commit** `docs: decisions log, AI usage, one-page summary`.

---

### Task 16: Hosted deploy (only if the user approved Railway)

- [ ] **Step 1:** Ask the user to run `! npm i -g @railway/cli && railway login` (interactive) and to confirm the plan or cost.
- [ ] **Step 2:** `railway init`, create the service from the Dockerfile, attach a volume at `/data`, deploy with `railway up`.
- [ ] **Step 3:** `curl https://<domain>/api/health` → ok. Load the dashboard and run one Start → Complete through the UI.
- [ ] **Step 4:** Put the URL in the README and the SUMMARY (regenerate the PDF). Commit `docs: add hosted URL`.

If the user hasn't approved by 1 Dec, skip this task and remove the hosted line from the README.

---

### Task 17: Orders filters and Workflow page

**Files:**
- Modify: `src/app/orders/page.tsx`, `src/app/page.tsx` (KPI tile links)
- Create: `src/app/workflow/page.tsx`
- Test: `tests/e2e/orders-filters.spec.ts`, `tests/e2e/workflow.spec.ts`

- Filters are URL search params (`q`, `status`, `step`, `priority`, `late=1`), so links from dashboard tiles work. They are a search box plus selects, and a "Clear" link.
- The Workflow page is read-only. Each step shows sequence, name, capacity, an inspection badge, a description, and recipe lines (resource, quantity per unit, unit, kind). A short "How the rules work" panel summarises R2, R4, R6 and R7 in plain words.

- [ ] **Step 1: Write failing e2e:** `/orders?late=1` lists only late orders. Typing a product word narrows the list. Clicking the dashboard "Late" tile lands on the filtered list. The Workflow page lists 7 steps and shows `0.6 kg` Ti-6Al-4V powder under 3D Printing.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3: Commit** `feat(ui): order filters and workflow page`.

---

### Task 18: Reviewer journey e2e and CI

**Files:**
- Create: `tests/e2e/journey.spec.ts`, `.github/workflows/ci.yml`

- `journey.spec.ts` follows the user manual exactly:
  1. create an order;
  2. start and complete it through each step to QC on the board;
  3. fail it once, redo it, pass;
  4. finish it;
  5. confirm its detail page shows COMPLETED, ×2 visits and a consumption total;
  6. confirm the dashboard Completed KPI went up by 1.
- CI runs on push and PR with two jobs. `check`: `npm ci`, `lint`, `typecheck`, `test`, `npx playwright install --with-deps chromium`, `test:e2e`. `docker`: `docker build .`, then run the container and curl `/api/health`.

- [ ] **Step 1:** Write the journey spec → run → PASS locally.
- [ ] **Step 2:** Add the CI workflow. When a GitHub repo exists (created with the user's go-ahead, with visibility per their answer), push and watch with `gh run watch` → both jobs green. This is also where Task 14 Step 1 gets verified if Docker was unavailable locally.
- [ ] **Step 3: Commit** `test: reviewer journey e2e; ci: lint, test, e2e, docker build`.

---

### Task 19: Consumption charts (cut first)

**Files:**
- Create: `src/components/consumption-chart.tsx`
- Modify: `src/app/page.tsx`, `src/app/resources/[code]/page.tsx`

- Dashboard "Consumption last 14 days": one small-multiple line chart per MATERIAL (from `getConsumptionByDay(db, 14, now)`). Days with no consumption show 0.
- Resource detail: a daily consumption bar chart above the ledger.
- Load the **dataviz** skill before writing the chart code.

- [ ] **Step 1:** Extend `dashboard.spec.ts`: the consumption card renders three material charts (an `svg` inside each card titled by resource). Run → FAIL. Implement → PASS.
- [ ] **Step 2: Commit** `feat(ui): consumption trend charts`.

---

## Schedule (4-day build, then refinement)

| Date | Tasks |
|---|---|
| 25 Nov | Tasks 1–3 |
| 26 Nov | Tasks 4–8: core complete |
| 27 Nov | Tasks 9–13: app usable end-to-end |
| 28 Nov | Tasks 14, 16, 17, 18, 19 + draft of Task 15: **feature freeze** |
| 29–30 Nov | Refinement: user walks through as a reviewer → fixes; responsive + accessibility pass; fresh-clone and Docker check; whole-branch review |
| 1 Dec | Finalise Task 15 docs (SUMMARY.pdf with real screenshots), interview talking points |
| 2 Dec 12:00 | Code freeze → final verification → user replies to the client email before 18:00 |

Cut order if behind on 28 Nov is unchanged: Task 19, then 18, then 17.
