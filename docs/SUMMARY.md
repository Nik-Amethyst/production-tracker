# Production Tracker — one-page summary

## 1. Summary of requirements

A platform for an implant production line that lets staff create manufacturing orders and advance
them through a defined sequence of steps, see which orders are at each step, observe the resources
consumed as work progresses, and get an overview of the status of all orders. The process must be
traceable, and the app must be runnable locally or hosted.

## 2. Requirements → functional specification

| Requirement | Functional specification |
|---|---|
| Create and advance orders | FS-1 create order (product, case ref, qty, priority, due date) · FS-2 start a step · FS-3 complete → next step · FS-4 inspection fail → rework to an earlier step · FS-5 cancel |
| Orders at each step | FS-6 production board: one column per step, Waiting / In progress, capacity (e.g. 2/3) |
| Resource consumption | FS-7 recipe per step; start reserves, complete records actual (pre-filled with plan) · FS-8 resources: on hand, reserved, available, ledger, restock · FS-9 planned vs actual per order |
| Overview of all orders | FS-10 dashboard: KPIs, WIP per step, bottleneck, late / at risk, low stock, activity · FS-11 orders list with filters |
| Traceable | FS-12 every state change and stock movement is an append-only event |
| Hosted or local | FS-13 one Docker image · FS-14 reset demo data |

## 3. Software design

A **modular monolith**: one Next.js app, three modules that each own their tables and expose one
public interface (boundaries enforced by lint). **Production** (steps, recipes, orders, state
machine) depends on **Inventory** (resources, stock ledger) and **Traceability** (order event
log); they depend on nothing. Each order command runs in one SQLite transaction with an optimistic
version check. Key rules: **R2** start needs a free capacity slot and enough *available* material
(on hand − reserved), else it is refused with the exact shortfall; **R4** complete releases the
reservation and consumes actual quantities, never touching another order's reservation, so
reserved ≤ on hand always holds; **R6** an inspection fail needs a reason and sends the order back
to an earlier step, which consumes resources again (the cost of rework). Every order change is
appended to `order_events` and every stock change to `stock_movements`; tests assert that cached
stock equals the ledger sum. Rationale for each decision: `docs/DECISIONS.md`.

## 4. Simplified user manual

1. **New order** (sidebar): enter product, case ref, quantity, priority and due date.
2. **Production board**: press **Start** on a waiting card. If the step is full, Start is disabled
   and says why; if material is short, Start is refused with the exact shortfall.
3. Press **Complete**, check the actual quantities (pre-filled with plan) and confirm; the order
   moves to the next step.
4. At **Quality Inspection**, choose **Pass**, or **Fail** with a reason and a rework step.
5. **Resources**: watch on hand, reserved and available; open a resource for its ledger and
   14-day chart; **Restock** a low material.
6. **Dashboard**: KPIs, WIP per step with the bottleneck, late and at-risk orders, low stock and
   recent activity. Click any order for its timeline and planned vs actual consumption.

## 5. Summary of the software

- **Stack:** TypeScript, Next.js 15 (React 19, server actions), SQLite (better-sqlite3, Drizzle),
  Zod, Tailwind + shadcn/ui, Recharts.
- **Run with Docker:** `docker compose up --build`, then open http://localhost:3000.
- **Run with Node 20:** `npm ci && npm run dev`, then open http://localhost:3000 (it migrates and
  seeds itself; no environment variables needed).
- **Tests:** 155 Vitest unit and integration tests and 37 Playwright end-to-end tests, all
  passing; ESLint and `tsc` type checks.
- **Links:** repository _[to be added]_ · hosted app _[to be added]_.
