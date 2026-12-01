# Production Tracker — one-page summary

## 1. Summary of requirements

A platform for an implant line: create orders and advance them through a defined sequence of
steps, see which orders are at each step, observe the resources consumed, and get an overview of
all orders. The process must be traceable, and the app runnable locally or hosted.

## 2. Requirements → functional specification

| Requirement | Functional specification |
|---|---|
| Create and advance orders | FS-1 create order from a product (warns if material is short) · FS-2 start · FS-3 complete → next (optional customer approval) · FS-4 inspection fail → rework · FS-5 cancel |
| Orders at each step | FS-6 production board: one column per station, Waiting / In progress, capacity (e.g. 2/3) |
| Resource consumption | FS-7 per-order recipe (SOP + BOM); start reserves, complete records actual · FS-8 stock ledger with receipt and lot · FS-9 planned vs actual |
| Manage the setup | FS-10 CRUD, archive/delete for units, materials, machines, labour, stations · FS-11 products with revisioned SOP route and BOM; products made of products → sub-orders for what stock lacks |
| Stock comes in | FS-12 purchase receipts: draft → post, lots, unit conversion (only inflow) |
| Overview of all orders | FS-13 dashboard: KPIs, WIP, late / at risk, low stock · FS-14 orders list |
| Traceable, runnable | FS-15 event log, ledger · FS-16 lot and serial trace, customers, hold, device record · FS-17 sign-in, roles, customer sign-up and portal · FS-18 Docker, reset |

## 3. Software design

A **modular monolith**: one Next.js app, seven modules that each own their tables and expose one
public interface (boundaries enforced by lint). **Production** (orders, state machine) depends on
**Catalog** (stations, products, BOM, SOP), **Inventory** (units, resources, stock ledger) and
**Traceability** (event log) and **Workforce** (labour); **Purchasing** (receipts) depends on Inventory; **Identity** (users, roles) stands alone. Creating an order
**copies the product's route, quantities and revision onto the order**, so editing a product never
changes work in progress. Each command checks the role, runs in one transaction and refuses a stale version. Key rules: **R2** start needs a free station slot and enough *available* material,
else it is refused with the shortfall; **R4** complete releases the reservation and consumes
actuals, so reserved ≤ on hand always holds; **R6** an inspection fail needs a reason and sends the
order back, which consumes resources again. Referenced records are archived, not deleted.
Consumption records its lot, oldest first. Rationale: `docs/DECISIONS.md`.

## 4. Simplified user manual

1. **Sign in** (demo account; hospitals **sign up** for the customer portal), then **Setup**: units, materials, machines, stations, labour, products.
   In a product, **Edit definition** to build its route and BOM, then Save definition.
2. **Receipts**: **New receipt**, add lines (material, quantity, unit, lot), Save, **Post receipt**.
3. **New order**: pick a product, enter case ref, quantity, priority and due date.
4. **Board** (or the phone-first **Simple view**, `/work`): **Start** a card (pick person and machine), **Complete** with actuals; at inspection
   **Pass**, or **Fail** with a reason and a rework operation.
5. **Stock**, **Lots**: on hand, reserved, available, ledger, orders per lot.
6. **Dashboard** and **Orders**: KPIs, late and at-risk orders, and each order's timeline, product
   revision and planned vs actual consumption.

## 5. Summary of the software

- **Stack:** TypeScript, Next.js 15 (React 19, server actions), SQLite (better-sqlite3, Drizzle),
  Zod, Tailwind + shadcn/ui, Recharts.
- **Run with Docker:** `docker compose up --build`, then open http://localhost:3000.
- **Run with Node 20:** `npm ci && npm run dev`, then open http://localhost:3000 (it migrates and
  seeds itself; no environment variables needed).
- **Tests:** 626 Vitest unit and integration tests and 159 Playwright end-to-end tests, all
  passing; ESLint and `tsc`. Reviews: `docs/SECURITY.md`, `docs/CONCURRENCY.md`.
- **Links:** repository https://github.com/Nik-Amethyst/production-tracker · hosted app _[to be added]_.
