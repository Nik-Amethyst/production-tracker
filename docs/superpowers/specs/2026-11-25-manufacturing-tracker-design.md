# Manufacturing Process Tracker — System Design

Date: 2026-11-25 · Status: Draft for approval

## 1. Intent

A prototype for the Meticuly Software Engineer (Senior) pre-interview assignment. The client brief asks for a platform that tracks orders through a multi-step manufacturing sequence and monitors resource consumption. The brief states that grading focuses on **reasoning about the process as a whole**, plus code quality and user journey.

The submission is presented as if delivered by a software house: requirements → functional spec → design → plan → build → review → handover. Every significant decision is recorded with its rationale (see §11 Decision log) so the candidate can defend it in interview.

## 2. Requirements (from the brief) → Functional specification

| Brief requirement | Functional spec (what the system does) |
|---|---|
| Create orders and advance them through defined steps | FS-1 Create order (product, patient case ref, quantity, priority, due date). FS-2 Start work at a step. FS-3 Complete a step → order moves to next step's queue. FS-4 Inspection steps can fail → rework to an earlier step. FS-5 Cancel order. |
| View orders in progress at each step | FS-6 Production board: one column per step, showing *Waiting* and *In progress* orders and capacity usage (e.g. 2/3). |
| Observe resource consumption as work progresses | FS-7 Each step has a recipe (planned resource use per unit). Starting reserves materials; completing records actual consumption (pre-filled with planned, editable). FS-8 Resource page: on-hand, reserved, available, consumption history, restock. FS-9 Order detail shows consumption per step, planned vs actual. |
| Overview of status of all orders | FS-10 Dashboard: KPIs, WIP per step, bottleneck, late/at-risk orders, low-stock alerts, recent activity. FS-11 Orders list with search/filter by status, step, priority. |
| "Traceable" (overview paragraph) | FS-12 Every state change and stock movement is an append-only event; order timeline is rendered from it. |
| Hosted or runnable locally | FS-13 One Docker image; `docker compose up` locally; same image deployed to a host with a persistent volume. FS-14 "Reset demo data" action. |

## 3. Goals, non-goals, anti-goals

**Goals**
- Domain rules that are explicit, consistent and tested: inventory always reconciles with the ledger; capacity is never exceeded; no illegal transitions.
- A user journey a reviewer understands in under a minute without reading docs.
- Setup in one command, or zero (hosted link).
- Written rationale for every decision.

**Non-goals** (stated in write-up as conscious scope cuts)
- Authentication, roles, permissions. An optional "operator name" is stored in the browser and stamped on events.
- A UI for editing the workflow/recipes. Workflow is data (seeded), shown read-only.
- Scheduling, ETA prediction, machine-level allocation.
- Splitting an order across parallel batches; an order moves through steps as one unit.
- Real-time push (websockets). Pages refresh after mutations and poll every ~10 s.

**Anti-goals** (would be failure even if it "works")
- A login screen or environment variables standing between a reviewer and the app.
- Numbers that don't add up (stock, consumption totals, counts disagreeing between pages).
- Feature sprawl that leaves core rules buggy.
- Over-engineered infrastructure (microservices, message queues) for a one-week prototype.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| A | Full-stack TypeScript: Next.js (App Router) + SQLite (Drizzle, better-sqlite3) + framework-free domain core | One language, one process, one command. Domain testable in isolation. Less visible "backend/frontend" split. | **Chosen** |
| B | React SPA + separate API (FastAPI/NestJS) + PostgreSQL via docker-compose | Clear service boundary, OpenAPI. More moving parts; time drained from domain and UX. | Rejected |
| C | Event-sourced backend + websockets | Impressive; disproportionate to a prototype, and reviewers may read it as poor scope judgement. | Rejected; we borrow its *idea* (append-only event log) without the machinery |

Chosen by: Claude (candidate delegated technical decisions). Rationale: the brief rewards reasoning and user journey; A spends the week there rather than on integration plumbing, and the framework-free core can later sit behind any API.

## 5. Domain model

### 5.1 Entities

- **Step** — `id, code, name, sequence, capacity (max concurrent IN_PROGRESS orders), isInspection, description`.
- **Resource** — `id, code, name, kind (MATERIAL | MACHINE | LABOUR), unit, onHand, reserved, lowStockThreshold`.
  - MATERIAL is stocked: has on-hand balance, can be reserved, restocked, run out.
  - MACHINE and LABOUR are *measured, not stocked*: consumption is recorded in hours; they never block work. (Machine availability is modelled by step capacity.)
- **RecipeLine** — `stepId, resourceId, quantityPerUnit`. Planned use = `quantityPerUnit × order.quantity`.
- **Order** — `id, code (ORD-0001), product, caseRef, quantity, priority (NORMAL | URGENT), dueDate, status (ACTIVE | COMPLETED | CANCELLED), currentStepId, stage (WAITING | IN_PROGRESS), reworkCount, version, createdAt, updatedAt`.
- **OrderEvent** (append-only) — `id, orderId, type, stepId, payload (json), actor, at`. Types: CREATED, STARTED, COMPLETED_STEP, INSPECTION_FAILED, REWORK_SENT, FINISHED, CANCELLED.
- **StockMovement** (append-only ledger) — `id, resourceId, orderId?, stepId?, type (RESERVE | RELEASE | CONSUME | RESTOCK | ADJUST), quantity, at, actor, note`.

`Resource.onHand` and `reserved` are cached balances updated in the same transaction as the ledger insert. The ledger is the source of truth; a test asserts `cached == Σ ledger` after every scenario.

### 5.2 Order state machine

```
            create
              │
              ▼
   ┌──► [step N · WAITING] ──start──► [step N · IN_PROGRESS] ──complete──┐
   │          │                              │        │                   │
   │        cancel                         cancel   fail (inspection only)│
   │          ▼                              ▼        │                   ▼
   │     CANCELLED                       CANCELLED    │        next step exists?
   │                                                  │         yes → step N+1 · WAITING
   └──────────── rework to chosen step M < N ◄────────┘         no  → COMPLETED
```

### 5.3 Rules

| # | Rule |
|---|---|
| R1 | A new order enters the first step as WAITING. |
| R2 | **Start** requires: order ACTIVE and WAITING; step IN_PROGRESS count < capacity; for every MATERIAL recipe line, `available = onHand − reserved ≥ planned`. On failure, the action is refused with a specific reason (e.g. "Ti-6Al-4V powder: need 2.4 kg, available 1.1 kg"). |
| R3 | Start **reserves** planned material (RESERVE movements). |
| R4 | **Complete** takes actual quantities per recipe line (form pre-filled with planned; editable). It RELEASEs the reservation, CONSUMEs actual (decreasing onHand), and records MACHINE/LABOUR consumption as CONSUME movements (no balance). Actual material may exceed planned only by what is *available* to this order: `actual ≤ own reservation + (onHand − reserved)`. One order can never eat into another order's reservation, so `reserved ≤ onHand` always holds (tested invariant). |
| R5 | After complete: next step WAITING, or COMPLETED if last step. |
| R6 | On an **inspection step**, the operator chooses Pass (= complete) or Fail. Fail requires a reason and a rework target step earlier than the current one. Resources used during inspection are still consumed. Order goes to target step WAITING, `reworkCount++`. Rework consumes resources again — visible as cost of rework. |
| R7 | **Cancel** (ACTIVE only) releases any reservation. Already-consumed resources stay consumed (scrap). |
| R8 | **Restock** adds to onHand of a MATERIAL (RESTOCK movement, quantity > 0). |
| R9 | Every command runs in one DB transaction and checks `order.version` (optimistic lock); a stale version (double-click, two tabs) is refused with "This order changed — refreshed." |
| R10 | Priority affects ordering only: URGENT first, then by due date, within each column. |
| R11 | An order is **late** if ACTIVE and past dueDate; **at risk** if due within 2 days and not yet at the final two steps. |

### 5.4 Seeded workflow (illustrative implant line — our model, not Meticuly's actual process)

| # | Step | Cap. | Inspection | Recipe per unit (examples) |
|---|---|---|---|---|
| 1 | Design Review | 3 | no | Engineer labour 1.5 h |
| 2 | 3D Printing (SLM) | 2 | no | Ti-6Al-4V powder 0.6 kg, Argon 2 m³, SLM printer 6 h, Technician 0.5 h |
| 3 | Post-processing | 3 | no | Heat-treatment furnace 3 h, Technician 1 h |
| 4 | CNC Finishing | 2 | no | CNC machine 1.5 h, Technician 1 h |
| 5 | Quality Inspection | 2 | **yes** | CMM machine 0.5 h, QA inspector 1 h |
| 6 | Cleaning & Sterilisation | 2 | no | Sterilisation cycle 1, Technician 0.5 h |
| 7 | Packaging & Release | 3 | no | Sterile packaging kit 1, Technician 0.25 h |

Seed: ~15 orders across all steps with back-dated event history (including one rework and one cancellation), stock levels where one material is near its low-stock threshold so alerts are visible on first load.

## 6. User experience

Global: left nav (Dashboard · Production board · Orders · Resources · Workflow), "New order" primary button, operator name chip, "Reset demo data" (with confirm) in the footer of the nav.

```
Dashboard
┌─────────────────────────────────────────────────────────────┐
│ Active 12 │ Completed 3 │ Late 1 │ At risk 2 │ Low stock 1  │
├──────────────────────────────┬──────────────────────────────┤
│ WIP per step (bar, waiting/  │ Attention                    │
│ in-progress, capacity line)  │ • ORD-0007 late (due 23 Nov) │
│ → bottleneck highlighted     │ • Argon low: 6 m³ (min 10)   │
├──────────────────────────────┼──────────────────────────────┤
│ Consumption last 14 days     │ Recent activity (events)     │
└──────────────────────────────┴──────────────────────────────┘

Production board
┌ Design Review 1/3 ┐┌ 3D Printing 2/2 ┐┌ Post-proc 0/3 ┐ ...
│ IN PROGRESS       ││ IN PROGRESS     ││ WAITING       │
│ [ORD-0012 ⚑]      ││ [ORD-0004]      ││ [ORD-0009]    │
│  [Complete]       ││ [ORD-0006]      ││  [Start]      │
│ WAITING           ││ WAITING         ││               │
│ [ORD-0015][Start] ││ [ORD-0010] (Start disabled: at capacity)
```

- **Board card**: code, product, qty, due date (red if late), priority flag, rework badge; one primary action (Start / Complete / Pass·Fail). Disabled actions show why.
- **Complete dialog**: table of recipe lines — planned vs editable actual; inspection steps show Pass / Fail (+ reason, rework-to step).
- **Order detail**: progress stepper across all steps (rework loops visible), timeline from events, consumption table per step (planned vs actual, totals), actions.
- **Orders list**: table, search, filters (status, step, priority, late), sortable.
- **Resources**: table (on-hand, reserved, available, low-stock state), restock dialog, per-resource ledger and consumption chart.
- **Workflow**: read-only view of steps, capacity and recipes — makes the rules discoverable.
- Errors from rules appear as inline toasts with the specific reason; nothing fails silently.

## 7. Architecture

```
Browser ──► Next.js (App Router, Node runtime)
              ├─ app/ (pages: React Server Components read via queries)
              ├─ server actions (commands) ──► application services
              │                                   │  (zod-validated input,
              │                                   │   transaction, version check)
              │                                   ▼
              │                            domain/ (pure TS, no I/O)
              │                              state machine, rules, recipe math
              │                                   │ returns decision + events/movements
              │                                   ▼
              └─ infra/ repositories (Drizzle ORM) ──► SQLite file (/data/app.db)
```

- **Domain core** (`src/modules/<module>/domain`): pure functions, e.g. `startStep(order, step, recipe, stock, inProgressCount) → Result<{orderPatch, events, movements}, RuleViolation>`. No framework imports. Unit-tested exhaustively.
- **Application services** (`src/modules/<module>/services`): load state, call domain, persist everything in a single `better-sqlite3` transaction (synchronous, so no interleaving), enforce optimistic version.
- **Queries** (`src/modules/<module>/queries`): read models for dashboard, board, lists. Server components call them directly.
- **UI**: server components for data; client components only for interactive pieces (dialogs, filters, polling refresh).
- No public REST API in v1 (only `GET /api/health` for container health checks). Rationale in ADR-6.

### 7.1 Modular monolith: module boundaries

The app ships as one deployable unit but is divided into three modules. Each module has the layers above (domain → services → repository) and owns its own tables. These are the seams along which the app would later be split into services.

| Module | Owns (tables) | Public interface (`src/modules/<m>/index.ts`) |
|---|---|---|
| **Production** | steps, recipe_lines, orders | `createOrder`, `startStep`, `completeStep`, `failInspection`, `cancelOrder`; board, order and dashboard queries |
| **Inventory** | resources, stock_movements | `getAvailability(resourceIds)`, `reserve`, `release`, `consume`, `restock`; resource and ledger queries |
| **Traceability** | order_events | `record(events)`, `timeline(orderId)`, `recentActivity()` |

Rules:
- A module imports another only through its `index.ts`. Reaching into another module's internals or tables is an ESLint error (`no-restricted-imports` / boundaries rule), checked in CI.
- Direction of dependency: Production → Inventory and Production → Traceability. Inventory and Traceability depend on no other module.
- Cross-module commands share one transaction. A Production service opens the transaction and passes the handle into the Inventory and Traceability calls, so `startStep` (capacity check + reserve + order update + event) stays all-or-nothing.
- Traceability is written through `record()` like an in-process outbox. Splitting it out later means publishing those same records to a broker. No caller changes.
- The dashboard reads from several modules by composing their public queries. No query joins across modules' tables.
- Seed and reset (`src/seed`) is a dev/demo concern allowed to touch all modules.

When to split (stated, not built): a separate team owning a module, Inventory shared with procurement, or the event stream feeding analytics. Traceability would be split first, because it is append-only and only needs eventual consistency. Inventory would be split last, because reservation needs strong consistency with Production and would then require a saga.

## 8. Technology stack

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) | One type system from DB schema to UI; refactors are safe. |
| Framework | Next.js 15 (App Router), React 19 | Server components + server actions remove a hand-written API layer; standalone output gives a small Docker image. |
| DB | SQLite via better-sqlite3 | Zero-config, single file, real ACID transactions; ideal for single-instance prototype. Swappable to Postgres via Drizzle. |
| ORM / migrations | Drizzle ORM + drizzle-kit | Type-safe SQL, schema in TS, lightweight. |
| Validation | Zod | Shared input schemas for forms and server actions. |
| UI | Tailwind CSS + shadcn/ui (Radix) | Accessible primitives, consistent look fast, code owned in repo. |
| Charts | Recharts | Adequate for bar/line; React-native. |
| Tests | Vitest (domain + service integration on in-memory SQLite), Playwright (end-to-end journey) | Fast unit loop; one e2e proves the reviewer journey. |
| Quality | ESLint, Prettier, `tsc --noEmit`, GitHub Actions CI (lint, typecheck, test, build) | Shows engineering hygiene. |
| Packaging | Multi-stage Dockerfile, `docker-compose.yml` with named volume | One command locally. Migrations + seed-if-empty run on container start. |
| Hosting | Railway (pending user confirmation of account/provider), same image + volume at `/data` | Identical artefact locally and hosted. Vercel rejected: serverless filesystem cannot keep a SQLite file. |

## 9. Delivery process (how the "software house" runs it)

1. **Discovery & spec** — this document (requirements → FS → rules).
2. **Plan** — task-by-task implementation plan (superpowers:writing-plans).
3. **Build** — subagent-driven development: one fresh subagent per plan task (scaffold, schema, domain core, services, each screen, Docker, CI), test-first for domain and services; a reviewer subagent checks each task against spec and code quality before the next starts.
4. **Verify** — full test suite, Playwright journey, manual check of every screen in a real browser.
5. **Handover** — README (3 ways to run), one-page summary (PDF + Markdown), decision log, AI-usage note, hosted URL.

Tools and why: superpowers skills (process discipline: brainstorm → plan → TDD → review → verification); frontend-design skill (deliberate visual design rather than default look); browser automation (Playwright, Claude in Chrome) for UI verification; Railway CLI for deployment. No other MCPs are needed — the project has no external data sources.

## 10. Deliverables

Client submission rules (email): (1) source repo link with setup instructions **or** a hosted app link; (2) a one-page summary covering requirements, design and a simplified user manual. **Due 2 Dec 2026, 18:00**, sent as a reply to the client's email. We provide both links: the repo is required, the hosted link is a bonus.

- Source repo with README: Docker (`docker compose up` → http://localhost:3000), Node (`npm i && npm run dev`), hosted link.
- `docs/SUMMARY.md` + `SUMMARY.pdf` — one page: requirements summary, requirement → functional spec, design, user manual, software summary.
- `docs/DECISIONS.md` — ADR-style log (below, expanded).
- `docs/AI_USAGE.md` — how AI tools were used (roles of skills, subagents, human review points).
- The client brief PDF is **not committed** (it is marked confidential) — `.gitignore` excludes it.

## 11. Decision log (seed for docs/DECISIONS.md)

1. ADR-1 Monolith full-stack TypeScript over split SPA+API — §4.
2. ADR-2 SQLite over Postgres — single instance, zero config, transactions serialise naturally; Drizzle keeps migration path open.
3. ADR-3 Append-only event log + stock ledger — satisfies "traceable", gives timelines and audit for free, and makes inventory verifiable.
4. ADR-4 Reserve on start, consume on complete — prevents two orders starting on the same last kilogram; actual-vs-planned shows variance.
5. ADR-5 Materials block work, machine/labour don't — machine availability is modelled by step capacity; labour is measured for cost visibility.
6. ADR-6 Server actions, no public REST API — no external consumer in scope; domain core makes adding one cheap.
7. ADR-7 No authentication — removes reviewer friction; production would add SSO + roles.
8. ADR-8 Polling over websockets — sufficient freshness for a shop floor demo with far less complexity.
9. ADR-9 One Docker image, hosted on a volume-capable PaaS — parity between local and hosted.
10. ADR-10 Workflow as seeded data, read-only — proves configurability in the model without spending time on an editor.
11. ADR-11 Modular monolith over microservices — no independent teams, scaling or isolation needs in scope; the core rule (start = capacity + reserve + update + event) needs one ACID transaction, and splitting would force sagas and eventual consistency on stock; one container keeps reviewer setup trivial. Module boundaries (§7.1) are enforced by lint so a later split follows existing seams.

## 12. Hosted demo behaviour (builder's call, open to change)

- All visitors share one database; no per-visitor sandbox (it would add session plumbing that a prototype doesn't need).
- "Reset demo data" stays visible when hosted, behind a confirm dialog.
- The data is re-seeded automatically on every container start, and the dashboard shows "Demo data since <time>", so a reviewer can tell when it was last reset.

## 13. Build order and cut line

The tasks are ordered so a smaller version is always shippable. If time runs short, cut from the bottom.

Schedule: 25–28 Nov build (items 1–12; feature freeze 28 Nov) · 29–30 Nov refinement from hands-on review · 1 Dec final docs · **2 Dec 12:00 code freeze**, final verification, submit well before 18:00.

1. Domain core and tests (R1–R11, the stock invariant)
2. Schema, services, seed and reset
3. Production board with Start, Complete and Pass/Fail dialogs
4. Order detail: stepper, timeline, consumption
5. Dashboard: KPIs, WIP per step, attention list, recent activity
6. Resources table, restock and ledger
7. Docker and README
8. Summary, decision log and AI-usage note
9. Hosted deploy
10. Orders-list filters and the workflow page
11. Playwright end-to-end test and CI
12. Charts on the consumption trend and per-resource history (cut first)

## 14. Left to the builder

- Exact visual styling, colours, typography (guided by frontend-design skill).
- Exact seed numbers, product names and back-dated history, within §5.4.
- Folder layout details beyond §7, component breakdown, naming.
- Chart choices on Dashboard/Resources beyond what §6 lists.
- Exact polling interval (5–15 s).
