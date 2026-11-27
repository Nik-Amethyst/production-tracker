# Production Tracker — one-page summary

## 1. Summary of requirements

A platform for an implant production line that lets staff create manufacturing orders and advance
them through a defined sequence of steps, see which orders are at each step, observe the resources
consumed as work progresses, and get an overview of the status of all orders. The process must be
traceable, and the app must be runnable locally or hosted.

## 2. Requirements → functional specification

| Requirement | Functional specification |
|---|---|
| Create and advance orders | FS-1 create order from a product (warns if material is short) · FS-2 start · FS-3 complete → next · FS-4 inspection fail → rework · FS-5 cancel |
| Orders at each step | FS-6 production board: one column per station, Waiting / In progress, capacity (e.g. 2/3) |
| Resource consumption | FS-7 per-order recipe (SOP + BOM); start reserves, complete records actual · FS-8 stock ledger with receipt and lot · FS-9 planned vs actual |
| Manage the setup | FS-10 CRUD, archive/delete for units, materials, machines, labour, stations · FS-11 products with revisioned SOP route and BOM |
| Stock comes in | FS-12 purchase receipts: draft → post, lots, unit conversion (only inflow) |
| Overview of all orders | FS-13 dashboard: KPIs, WIP, late / at risk, low stock · FS-14 orders list |
| Traceable, runnable | FS-15 append-only events and movements · FS-16 Docker image · FS-17 reset demo |

## 3. Software design

A **modular monolith**: one Next.js app, five modules that each own their tables and expose one
public interface (boundaries enforced by lint). **Production** (orders, state machine) depends on
**Catalog** (stations, products, BOM, SOP), **Inventory** (units, resources, stock ledger) and
**Traceability** (event log); **Purchasing** (receipts) depends on Inventory. Creating an order
**copies the product's route, quantities and revision onto the order**, so editing a product never
changes work in progress. Order commands run in one SQLite transaction with an optimistic version check. Key rules: **R2** start needs a free station slot and enough *available* material,
else it is refused with the shortfall; **R4** complete releases the reservation and consumes
actuals, so reserved ≤ on hand always holds; **R6** an inspection fail needs a reason and sends the
order back, which consumes resources again. Posting a receipt converts units (one hop) in one transaction. Records
that history references can be archived, not deleted. Tests assert that cached stock equals the ledger sum. Rationale: `docs/DECISIONS.md`.

## 4. Simplified user manual

1. **Setup** (sidebar): add units, then materials, machines and labour, stations, and products. In
   a product, **Edit definition** to build its route (operations at stations) and BOM, then Save definition.
2. **Receipts**: **New receipt**, add lines (material, quantity, unit, lot), Save, **Post receipt**.
3. **New order**: pick a product, enter case ref, quantity, priority and due date.
4. **Production board**: **Start** a waiting card (a full station or short material refuses it
   and says why), then **Complete** with the actual quantities. At inspection choose **Pass**, or
   **Fail** with a reason and a rework operation.
5. **Stock**: on hand, reserved, available, and the ledger per resource.
6. **Dashboard** and **Orders**: KPIs, late and at-risk orders, and each order's timeline, product
   revision and planned vs actual consumption.

## 5. Summary of the software

- **Stack:** TypeScript, Next.js 15 (React 19, server actions), SQLite (better-sqlite3, Drizzle),
  Zod, Tailwind + shadcn/ui, Recharts.
- **Run with Docker:** `docker compose up --build`, then open http://localhost:3000.
- **Run with Node 20:** `npm ci && npm run dev`, then open http://localhost:3000 (it migrates and
  seeds itself; no environment variables needed).
- **Tests:** 284 Vitest unit and integration tests and 73 Playwright end-to-end tests, all
  passing; ESLint and `tsc` type checks.
- **Links:** repository https://github.com/Nik-Amethyst/production-tracker · hosted app _[to be added]_.
