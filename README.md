# Production Tracker

A small manufacturing execution system for an implant production line. Master data (units,
materials, machines, stations, labour roles and people, and products with a BOM and an SOP route)
is managed in the app. Each order follows the route of its product, copied onto the order when it is created;
material is reserved when a step starts and actual consumption is recorded when it completes.
Stock comes in only through posted purchase receipts. Every order change and stock movement is an
append-only record (who, what, when). A dashboard shows KPIs, work in progress per station, late
and at-risk orders, low stock and recent activity. A **simple view** at `/work` gives people on the
line just the four everyday tasks on a phone-sized screen, and a **customer portal** at `/portal`
lets hospitals sign up, place orders and follow them. This is a prototype backed by a local
SQLite file.

![Dashboard](docs/screenshots/dashboard.png)

More screens: [production board](docs/screenshots/board.png) ·
[order detail with a rework loop](docs/screenshots/order-detail.png) ·
[stock](docs/screenshots/resources.png) ·
[product with BOM and SOP](docs/screenshots/product.png) ·
[purchase receipt](docs/screenshots/receipt.png) ·
[lot trace](docs/screenshots/lot-trace.png) ·
[device history record](docs/screenshots/device-history-record.png).

## Features

- **Products with an SOP and a BOM.** Each product has an ordered route of operations at stations
  (instructions, machine time per unit) and the materials each operation consumes.
  Definitions are revisioned.
- **Orders on a product route.** The route, quantities and product revision are copied onto the
  order, so editing a product later never changes an order in progress.
- **Material check on every order.** Every product needs BOM materials. Creating an order checks
  them against stock; if anything is short you see what and can still **Create anyway**. The
  order then shows **Material out of stock** until a receipt covers it.
- **Products made of products, with sub-orders.** A product's BOM can list other products as
  components (whole units), for example a spinal fixation kit = 2 rods + 4 screws. Ordering 2 kits
  takes what is in stock first and reserves it (6 screws), and makes **sub-orders** (`SUB-0001`,
  `SUB-0002`) for the rest (4 rods, 2 screws), down as many levels as the BOMs go. Each sub-order
  names its order; the order list hides sub-orders unless **Show sub-orders** is ticked. The step
  that uses the components waits until its sub-orders finish; their output goes into stock,
  reserved for it. Cancelling the order cancels its unfinished sub-orders.
- **Where things are.** Every order shows its **location**: `Stock`, `<Station> - <Machine>` while
  a step runs (kept until the next step starts), `Finished Good Stock` when finished, or `Used in
  ORD-…` for a sub-order whose parts went into its order. Starting a step moves what it uses from
  Stock to that station; a material's page shows how much is where, and serial-numbered units move
  one by one.
- **Lot and serial numbers on every item.** Materials and products each have **has lot number**
  and **has serial number**. A receipt needs a lot, and one serial per unit, when they are on;
  left blank, they are numbered on posting (`LOT-PACK-261202-01`, `SN-SCREW-261202-001`). A
  finished order gets a lot number and/or a serial per unit.
- **Several products in one order.** Staff **New order** takes more than one product (**Add
  another product**): it becomes a customer order `CO-…` with an order per product. The customer
  order is listed as one order, **Ready to ship** when every item is finished; its item orders are
  its sub-orders. **Ship** records when, by whom and the courier reference, and the portal shows
  it as shipped.
- **Purchase receipts.** Draft, then post. Lots, expiry dates and unit conversion: **Adds to
  stock** shows each line in the unit the item is kept in (3 argon cylinders add 30 m³). This is
  the only way stock comes in.
- **Labour: people, roles and stations.** Each person has a name and one role; each role lists the
  stations it may work at, and a station can take several roles. **Start** asks who does the step,
  offering only free people whose role works there (the first one preselected). A person is on one
  step at a time; completing, failing or cancelling the step frees them.
- **Machines at stations.** Each machine has an ID (e.g. `CNC-01`), a name, a type (the machine
  type product steps book hours on) and the station it stands at. When a step books machine hours,
  **Start** also asks which free machine of that type at that station runs it; a machine runs one
  step at a time. A station's **capacity** is its number of machines, its number of labour, a
  number you type, or no limit.
- **Expiry dates.** A material can have an expiry date: each lot received gets one, steps use the
  lot that expires first, and an expired lot is blocked like a lot on hold. A product can have a
  shelf life (days, months or years) in its definition; when an order finishes it gets an expiry
  date, for example finished 29 Nov 2026 with 6 months expires 29 May 2027.
- **Customers and device numbers.** Every order names a customer (Setup → Customers). Each product
  has serial numbers (one per unit), a lot number (one per order), or both, assigned when the order
  finishes, for example `SN-CRANIAL-261129-01`. **Trace** turns a serial, lot, order or customer
  order code (`CO-…`) into the customer, who made it on which machine, the material lots that went
  in, and the sub-orders that made its parts; a customer order shows each of its items (ADR-54).
- **Master data CRUD** for units and conversions, materials, machines, labour, stations and
  products. Archive anything; delete only what history does not reference.
- **Traceability.** Append-only order events and a stock ledger with receipt code and lot.
- **Lot genealogy.** Each step takes material from the oldest lot first and records the lot. A
  lot's page lists every order that used it (recall); an order's page lists the lots that went in.
  **Put a lot on hold** with a reason: its stock stops being available, steps use other lots, and
  the dashboard flags the active orders that already used it. **Download CSV** gives a lot's
  recall list.
- **Device history record.** One printable page per order: route, who did each step and when,
  inspections, material lots with their receipts, resources against plan, and sign-off lines.
- **Sign-in and roles.** Users sign in; every change checks the user's role on the server and
  records their name. **Admin** does everything and manages **Users**; **Planner** handles orders,
  receipts and setup; **Operator** runs production steps; **QA** runs inspection steps and holds
  lots. Controls a role cannot use are hidden. The sign-in page has only the sign-in form.
- **Security.** Reviewed against the OWASP Top 10:2025 ([docs/SECURITY.md](docs/SECURITY.md)):
  nonce Content Security Policy and security headers, a security log on the
  Users page, change your own password, and a test that every server action checks the role.
- **Production board, orders list, dashboard and stock pages** as before: capacity per station,
  rework loops, planned vs actual consumption, late and at-risk orders.
- **Four demo data sets and three workspaces (ADR-51, ADR-53).** **Change demo data** loads
  one of four factories: the classic orthopaedic and cranio-maxillofacial implants, a dental
  implant and restoration lab, a hip and knee joint replacement plant, or a 3D-printed surgical
  guide lab. Each has finished, cancelled, late, at-risk, short and reworked orders and customer
  orders shipped and ready to ship. Or it opens **Workspace 1, 2 or 3**: an empty factory (only
  the standard units) to set up from scratch, kept as you left it when you switch away, and
  emptied on request. `SEED_DATASET` picks the data set seeded on start.

## Pages

| Group | Page | Route |
|---|---|---|
| Operations | Dashboard | `/` |
| Operations | Production board | `/board` |
| Operations | Orders, order detail, device history record | `/orders`, `/orders/[code]`, `/orders/[code]/record` |
| Operations | Receipts, receipt detail | `/receipts`, `/receipts/[code]` |
| Operations | Stock, ledger per resource | `/resources`, `/resources/[code]` |
| Operations | Lots, lot trace | `/lots`, `/lots?lot=<lot>` |
| Setup | Products, product detail, definition editor | `/setup/products`, `/setup/products/[code]`, `/setup/products/[code]/edit` |
| Setup | Materials, Machines, Labour | `/setup/materials`, `/setup/machines`, `/setup/labour` |
| Setup | Stations | `/setup/stations` (`/workflow` redirects here) |
| Setup | Units and conversions | `/setup/units` |
| Admin | Users | `/users` |
| Customer portal | Dashboard, Production board, Orders, order, New order | `/portal`, `/portal/board`, `/portal/orders`, `/portal/orders/[code]`, `/portal/orders/new` |
| | Customer sign-up | `/signup` |
| Simple view | Overview, Steps, Orders, order | `/work`, `/work/steps` (`?step=CODE`), `/work/orders`, `/work/orders/[code]` |
| | Sign in | `/login` |

## User manual

**Sign in.** Every page asks you to sign in first. Use the admin account (password `demo`):

| Username | Name | Role | Can change |
|---|---|---|---|
| `admin` | Ploy | Admin | Everything, including users and Change demo data |

Everyone can view every page. Your name is recorded on everything you change. Next to your name
in the sidebar: the key button changes your password (at least 8 characters; your other browsers
are signed out), and **Sign out**. A session lasts 12 hours. Wrong passwords never lock an account;
each one is listed in the security log on the Users page.

**Simple view.** Operators and QA open it after signing in; anyone can reach it with **Simple
view** in the sidebar and go back with **Full view**. **Overview** shows order counts, what each
step is doing, materials left and used today, machines running and who is working. **Steps** lists
the orders at each step (tap a step to see only it) with **Start** and **Complete**. **Orders**
searches all orders by status; an order shows where it is, its next action, progress and what it
has used against plan. **New order** sits in the top bar for roles that may create orders.

**Customer portal.** A hospital or clinic signs up at **`/signup`** (not linked from the
sign-in page; give customers the address) with organisation, name, email, username and password, and lands on the same sidebar app as
staff, with only their orders: **Dashboard** (active, completed, late and at-risk counts, a card
per active order with its case, whether it is **On track**, **At risk** or **Late**, and where each
item is; their orders by step; recent activity), **Production board** (each of their orders at its step,
read-only) and **Orders** (search and filters, serial or lot numbers, expiry). **New order** takes
one or more items (product and quantity; **Add item**), a needed-by date and their case reference.
It becomes customer order `CO-…`, and each item goes onto the line as its own order. An order's page shows its progress, the
materials and machine time used so far against the plan, and its history. **Order again** on any
of their orders starts a new one with the same items.

**Design approval (optional, off in the demo).** A station can be set to **Customer approves after
this step** (Setup → Stations). Then, when staff complete it for a customer's order, the order does
not move on: it waits for the surgeon. The customer sees **Needs your approval** at the top of their
dashboard and on the order, and either **Approves** it (it goes on to the next step) or **Asks for
changes** with what should change (it goes back, counted as rework). On the board it sits under
**Awaiting approval** with no buttons. If the surgeon answered by email or phone, a planner or admin
opens the order and uses **Record approval** (with a note saying how) or **Record changes
requested**. The setting applies to orders created after it is turned on (ADR-43, ADR-46). Customers see only
their own orders; staff see customer orders like any other and the accounts on the Users page.

**Sign in with Google** (customers). When Google sign-in is set up (see Run), the sign-up
page shows **Sign up with Google** (the sign-in page keeps to username and password). Someone new chooses their Google account, then names
their hospital or clinic once; after that it is one click. An existing customer
can press **Connect Google sign-in** at the bottom of the portal sidebar and sign in either way
from then on. Staff keep their username and password.

**Manage users** (admin). **Users** in the sidebar: **New user** with a username, name, role and
password; **Edit** to change the name, role or password (blank keeps it). Changing someone's role
or password, or **Deactivate**, signs them out at once. Only a user who has never signed in can be
deleted. The last active admin cannot be demoted or deactivated, and you cannot change your own
role or deactivate yourself. The **Security log** below the list shows the latest sign-ins,
failed sign-ins, refused actions and user changes.

**Set up master data** (Setup group in the sidebar), in this order:

1. **Units.** Add units of measure and, if needed, conversions: a global one such as
   `kg → g = 1000`, or a pack size for one material such as `cyl → m³ = 10` for argon.
2. **Materials** and **machine types** (on the Machines page). Give each a code, a name and a stock unit.
   Tick **Has expiry date** for a material whose lots expire: each receipt line then asks for the date.
   Materials also take a low-stock threshold. The stock unit cannot change once the resource has
   movements or is used by a product.
3. **Stations.** The work centres, which are the board's columns: name, whether it is an
   inspection step, and the column order. **Capacity** is a choice: *Number of machines* (the
   machines ticked for the station), *Number of labour* (the people whose role works there),
   *Input* (a number from 1 to 20) or *No limit*. Tick **Use CNC-01 at this station** for each
   machine that stands there; ticking a machine moves it from wherever it was.
   **Machines.** Add each machine with its ID, name, type and station (or no station for a spare).
   A machine running a step cannot be moved or archived; one that ever ran a step can only be
   archived, not deleted.
   **Labour.** Add **roles** (code, name, and a **Works at** tick for each station) and **people**
   (name and role). The People table shows who is free and who is on which order. A person on a
   step cannot be archived until it is done; anyone who ever worked on an order can only be
   archived, not deleted.
4. **Products.** Create a product, open it and choose **Edit definition**. Add operations (pick a
   station, write instructions, add machine hours per unit), attach BOM materials to
   the operation that consumes them, set **Has expiry date** and the shelf life if the device
   expires, and **Save definition**. Each save raises the product's revision.
   A definition needs at least one BOM material.

If someone else saved the record while your edit dialog was open, Save is refused with
`<name> was changed by someone else since you opened it`, and the page shows their change; open
it again to edit the latest. Every list has a search box and a **Show archived** toggle. **Archive** hides a record from new
data and keeps history intact. **Delete** works only if nothing references the record; otherwise
it says `<name> is in use — archive it instead.`

**Receive stock.** Open **Receipts**, then **New receipt**. Enter the supplier and date, add lines
(material, quantity, unit, lot) and **Save**. The unit list shows only units that convert to the
material's stock unit. **Post receipt** adds the stock to the ledger (converted to the stock unit)
and locks the receipt; a draft can be cancelled instead. Tick **Hold these lots until incoming
inspection** to keep the new lots on hold until quality releases them on the lot's page. Stock has no other way in. The demo
data includes a draft, PR-0003, ready to post.

**Run an order.**

1. **New order** (sidebar): pick an orderable product (active, with a route whose stations are all
   active), then case ref, quantity, priority and due date. If the order would be short of
   material, the dialog lists what is missing: **Go back**, or **Create anyway** to take it. It
   then shows **Material out of stock** on the board, the orders list and the dashboard until a
   posted receipt covers it.
2. On the **Production board**, press **Start** on a waiting card. The dialog shows what the step
   uses and asks **Who does it**: the free people whose role works at that station, the first one
   preselected. Change the choice if you like, then press **Start** again. A full station disables
   Start and says why; short material refuses it with the exact shortfall. If someone else took
   that person a moment earlier, the dialog says so and offers the others. The card then shows who
   is on the step.
3. Press **Complete**, check the actual quantities (pre-filled with plan) and confirm. Under each
   material the dialog says which lot it will come from, so the operator can check the container.
4. At an inspection step choose **Pass**, or **Fail** with a reason and an earlier operation to
   rework from.
5. Open an order for its timeline, the product revision it was built to, and planned vs actual
   consumption. **Stock** shows on hand, reserved and available, with the ledger per resource.
6. **Trace a lot.** **Lots** lists every lot received. Open one to see its receipt and every
   order that used it, with the case and status (for a supplier recall). An order's page lists
   the **Material lots** it used; material is taken from the oldest lot first. On a lot's page,
   **Put on hold** (with a reason) stops it being used; **Release hold** makes it available again.
   **Download CSV** exports the orders that used the lot.
7. **Device history record.** On an order, **History record** opens a printable record of
   everything that went into it; **Print or save as PDF** from there.

## Run

**Hosted:** https://production-tracker-d979.fly.dev (sign in as `admin` / `demo`).

**Docker** (no configuration needed):

```bash
docker compose up --build
```

Then open http://localhost:3000. The container re-seeds the demo data on every start
(`SEED_MODE=always`), so the `app-data` volume only keeps your changes between restarts if you set
`SEED_MODE=if-empty` — uncomment the `environment:` lines in `docker-compose.yml`:

```yaml
    environment:
      SEED_MODE: if-empty
```

**Node 20:**

```bash
npm ci
npm run dev
```

Then open http://localhost:3000. The database (`./data/app.db`) is created and migrated on startup
and seeded on the first start (it keeps your data after that; a database from an older schema is reseeded, see ADR-24). No environment variables are required. Optional: `DB_PATH`, `SEED_MODE`, `SEED_DATASET` (`classic`, `dental`, `joints` or `guides`, ADR-51), `PORT`.

Use **Change demo data** in the sidebar (admin) any time: load one of the four demo data sets
(replacing the demo data), or open one of three workspaces that start empty and keep their data.
Each workspace is its own file next to the database (`app-workspace-1.db`, …). Loading demo data
keeps users and sessions; starting with `SEED_MODE=always` (as Docker does) also restores the demo
accounts and opens the demo data again.
**Google sign-in for customers (optional, ADR-44).** In the Google Cloud console, create an
OAuth client ID (type *Web application*) with the authorised redirect URI
`http://localhost:3000/auth/google/callback` (or your host's), then put its ID and secret in
`.env.local` (git-ignored; `npm run dev` and `npm run start:standalone` read it):

```bash
GOOGLE_CLIENT_ID=…apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=…
# Behind a proxy, the address people use, so the redirect URI matches:
# APP_URL=https://tracker.example.com
```

Without them the Google button does not show and nothing else changes.

Behind HTTPS, the session cookie is marked `Secure` when the proxy sends `X-Forwarded-Proto:
https`; set `COOKIE_SECURE=true` to force it.

## Test

```bash
npm test            # unit and integration tests (Vitest)
npm run test:e2e    # end-to-end tests (Playwright; builds the app and starts it on a throwaway DB;
                    # includes an axe-core accessibility check of every page)
```

Also: `npm run lint` and `npm run typecheck`. For the first e2e run you may need
`npx playwright install chromium`.

## Project structure

Modular monolith (Next.js 15, React 19, SQLite via better-sqlite3 and Drizzle):

```
src/
  app/            Next.js routes, layout and server actions
  components/     UI components
  modules/
    catalog/      stations, machines, products, BOM and SOP definitions
    production/   orders, their copied routes and status rules
    inventory/    units and conversions, resources, stock levels, reservations
    purchasing/   purchase receipts (draft, post, cancel)
    traceability/ append-only order event log
    identity/     users, sessions, roles and permissions
    workforce/    labour roles, the stations each works at, and the people
    customers/    the hospitals and clinics orders are made for
  shared/         DB client, formatting, common helpers
  seed/           demo data
drizzle/          SQL migrations
tests/            unit, integration and e2e tests
```

## Docs

- [One-page summary](docs/SUMMARY.md) ([PDF](docs/SUMMARY.pdf)): requirements, functional
  specification, design, user manual. Regenerate the PDF with `npm run docs:summary`.
- [Decision log](docs/DECISIONS.md): architecture decision records ADR-1 to ADR-52.

  **Start here** — the decisions that shape the app, in reading order:
  - [ADR-11](docs/DECISIONS.md#adr-11-modular-monolith-over-microservices) Modular monolith: eight modules, boundaries enforced by lint.
  - [ADR-2](docs/DECISIONS.md#adr-2-sqlite-over-postgresql) SQLite over PostgreSQL, and
    [ADR-52](docs/DECISIONS.md#adr-52-stay-on-sqlite-for-the-submission-postgresql-is-the-next-step) when that changes.
  - [ADR-3](docs/DECISIONS.md#adr-3-append-only-event-log-and-stock-ledger) Append-only event log and stock ledger: the traceability.
  - [ADR-4](docs/DECISIONS.md#adr-4-reserve-on-start-consume-on-complete) Reserve material on start, consume actuals on complete.
  - [ADR-19](docs/DECISIONS.md#adr-19-per-product-route-copied-onto-the-order) The product's route is copied onto the order.
  - [ADR-33](docs/DECISIONS.md#adr-33-two-users-at-once-immediate-transactions-and-versioned-master-data) Two users at once: transactions and version checks.
  - [ADR-47](docs/DECISIONS.md#adr-47-products-made-of-products-sub-orders-seriallot-items-and-locations) Products made of products: sub-orders.
  - [ADR-49](docs/DECISIONS.md#adr-49-a-customer-order-is-the-order-its-items-are-its-sub-orders) A customer order is one order; it ships when every item is finished.
- [Security review](docs/SECURITY.md): the app against the OWASP Top 10:2025.
- [Concurrency review](docs/CONCURRENCY.md): what happens when two users act on the same thing,
  every write path and its guard, and the multi-process race test.
- [Research note](docs/RESEARCH.md): how implant makers trace material, and what this app does
  and does not cover.
- [AI usage](docs/AI_USAGE.md): how AI tools were used, what the human decided, how output was
  checked, known limitations.
- [Design spec](docs/superpowers/specs/2026-11-25-manufacturing-tracker-design.md) and
  [implementation plan](docs/superpowers/plans/2026-11-25-manufacturing-tracker.md); second round:
  [master data spec](docs/superpowers/specs/2026-11-26-master-data-design.md) and
  [plan](docs/superpowers/plans/2026-11-26-master-data.md).
