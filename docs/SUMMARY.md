# Production Tracker — one-page summary

## 1. Summary of requirements

A prototype platform for a medical implant production line. Users create orders and move them
through a defined sequence of working steps; each step can handle several orders at once and
consumes materials, machine time and labour. Users must see which orders are at each step, watch
resources being consumed as work progresses, and get an overview of every order. Progress must be
traceable, and the prototype must run locally or hosted.

## 2. From requirements to functional specification

Each requirement was broken into the actions a user takes and the views they need, then each
action was given exact rules (what is checked, what changes, what is recorded) and tests before
it was built. Decisions not fixed by the brief (e.g. when stock is taken) were chosen and written down.

| Requirement | Functional specification |
|---|---|
| Create and advance orders | Create an order (one or several products; warns when material is short and names the step) · Start a step (person, machine, free capacity) · Complete it with actual use · a failed inspection sends the order back with a reason · Cancel |
| Orders at each step | Production board: one column per station with Waiting / In progress and its capacity (e.g. 2/3) |
| Resource consumption | Each order copies its product's route and bill of materials; Start reserves the planned material, Complete records what was actually used; planned vs actual per step; stock comes in through purchase receipts with lots |
| Overview of all orders | Dashboard (counts, work in progress, late and at-risk orders, low stock) and a filterable orders list; a customer order groups items and ships when all are done |
| Traceable, runnable | Every change and stock movement is recorded with who and when; trace any device, lot, order or customer order back to its materials and operators; Docker and a hosted copy |

## 3. Software design

A **modular monolith**: one web application split into modules (production, catalog, inventory,
purchasing, traceability, workforce, customers, identity), each owning its own data and exposing
one public interface. Every action runs in a single database transaction, checks the user's role
on the server and refuses to act on a stale screen, so two users cannot take the last machine or
the last kilogram of powder. Stock is **reserved on Start and consumed on Complete**, so it can
never be promised twice and actual use can differ from plan. Orders keep a **copy of their
product's route**, so editing a product never changes work already on the line. History is
**append-only**: nothing is edited or deleted, which is what makes tracing possible.

## 4. Simplified user manual

1. **Sign in** as `admin` / `demo`. **Setup**: units, materials, machines, stations, people, products (route and bill of materials).
2. **Receipts**: add incoming stock and post it (lot and serial numbers are generated if left blank).
3. **New order**: choose product(s), customer, quantity, priority and due date.
4. **Production board** (or **Simple view** on a phone): **Start** a step, **Complete** it with what was used; at inspection **Pass** or **Fail**.
5. **Orders** and **Dashboard** for the overview; **Ship** a customer order when every item is finished; **Trace** any code.
6. **Change demo data** loads one of four sample factories or opens an empty workspace to build your own.

## 5. Summary of the software

- **Stack and why:** TypeScript end to end (one language and consistent types across the application); **Next.js** with Server Actions (frontend and backend in one application, avoiding the overhead of a separate API service for a small prototype); **SQLite** with Drizzle (a good fit for a single-instance prototype: real transactions for stock and capacity checks, no separate database server, and simple local setup; Drizzle makes a future move to PostgreSQL easier); **Zod** for input validation; **Tailwind** and **shadcn/ui** for a consistent, accessible interface; **Playwright** and **Vitest** for end-to-end and unit tests; **Docker** and **Fly.io** for reproducible deployment with persistent SQLite storage.
- **Run:** `docker compose up --build`, or Node 20: `npm ci && npm run dev`; open http://localhost:3000.
- **Quality:** 693 unit and integration tests and 172 end-to-end browser tests, all passing.
- **Links:** https://github.com/Nik-Amethyst/production-tracker · https://production-tracker-d979.fly.dev (`admin` / `demo`).
