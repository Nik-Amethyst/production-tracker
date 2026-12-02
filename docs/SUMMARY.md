# Production Tracker — one-page summary

## 1. Summary of requirements

A platform for an implant line: create orders and advance them through a defined sequence of
steps, see which orders are at each step, observe the resources consumed, and get an overview of
all orders. The process must be traceable, and the app runnable locally or hosted.

## 2. Requirements → functional specification

| Requirement | Functional specification |
|---|---|
| Create and advance orders | FS-1 create order (one or several products; warns if material is short, naming the step) · FS-2 start · FS-3 complete → next · FS-4 inspection fail → rework · FS-5 cancel |
| Orders at each step | FS-6 production board: one column per station, Waiting / In progress, capacity (e.g. 2/3) |
| Resource consumption | FS-7 per-order recipe (SOP + BOM); start reserves and moves stock to the station, complete records actual · FS-8 stock ledger with receipt, lot and serial · FS-9 planned vs actual |
| Manage the setup | FS-10 CRUD, archive/delete for units, materials, machines, labour, stations · FS-11 products with revisioned route and BOM; products made of products → sub-orders (SUB-) only for what stock lacks |
| Stock comes in | FS-12 purchase receipts: draft → post, unit conversion, lots and serials numbered when left blank |
| Overview of all orders | FS-13 dashboard: KPIs, WIP, late / at risk, low stock · FS-14 orders list; a customer order (CO-) is one order, **Ship** once every item is finished |
| Traceable, runnable | FS-15 event log, ledger, item location · FS-16 trace by lot, serial, order or customer order, hold, device record · FS-17 sign-in, roles, customer portal · FS-18 Docker, four demo datasets and three empty workspaces |

## 3. Software design

A **modular monolith**: one Next.js app, eight modules that each own their tables and expose one
public interface (boundaries enforced by lint). **Production** (orders, state machine, sub-orders,
shipping) depends on **Catalog** (stations, products, BOM, SOP), **Inventory** (units, stock
ledger, lots, serial units), **Traceability** (event log), **Workforce** and **Customers**;
**Purchasing** depends on Inventory; **Identity** stands alone. Creating an order **copies the
product's route and revision onto it** and explodes its BOM, reserving components in stock and
making sub-orders for the rest. Each command checks the role, runs in one transaction and refuses
a stale version. Key rules: **R2** start needs a free slot, finished parts and enough *available*
material; **R4** complete releases the reservation and consumes actuals, so reserved ≤ on hand;
**R6** an inspection fail needs a reason and sends the order back. Rationale: `docs/DECISIONS.md`.

## 4. Simplified user manual

1. **Sign in** as `admin` / `demo` (hospitals **sign up** for the portal). **Setup**: units, materials,
   machines, stations, labour, products (**Edit definition** for route, BOM, lot/serial).
2. **Receipts**: **New receipt**, add lines, **Post receipt** (blank lots and serials are numbered).
3. **New order**: product(s), customer, quantity, priority, due date.
4. **Board** (or phone **Simple view**, `/work`): **Start** (person, machine), **Complete** with
   actuals; at inspection **Pass**, or **Fail** with a reason.
5. **Orders**: a customer order shows its items; **Ship** it when all are finished.
6. **Stock**, **Lots**, **Dashboard**: on hand, where items are, KPIs, late and at-risk orders.
   **Change demo data** loads one of four demo factories, or opens an empty workspace (of three) to build your own.

## 5. Summary of the software

- **Stack:** TypeScript, Next.js 15 (React 19, server actions), SQLite (better-sqlite3, Drizzle),
  Zod, Tailwind + shadcn/ui, Recharts.
- **Run:** `docker compose up --build`, or Node 20: `npm ci && npm run dev`, then open
  http://localhost:3000 (it migrates and seeds itself; no environment variables needed).
- **Tests:** 693 Vitest unit and integration tests and 171 Playwright end-to-end tests, all
  passing; ESLint and `tsc`. Reviews: `docs/SECURITY.md`, `docs/CONCURRENCY.md`.
- **Links:** repository https://github.com/Nik-Amethyst/production-tracker · hosted app https://production-tracker-d979.fly.dev (`admin` / `demo`).
