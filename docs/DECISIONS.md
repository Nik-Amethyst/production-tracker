# Decision log

Architecture decision records for the Production Tracker prototype. ADR-1 to ADR-11 were made
during design (see the [design spec](superpowers/specs/2026-11-25-manufacturing-tracker-design.md)
§11). ADR-12 to ADR-18 were made during the build, several in response to code review. ADR-19 to
ADR-24 come from the second round, which added master data, product routes and purchase receipts
(see the [master data spec](superpowers/specs/2026-11-26-master-data-design.md)); they supersede
parts of ADR-5, ADR-10 and ADR-18 as noted in those records. ADR-25 to ADR-29 add material
shortage and lot traceability (see `docs/RESEARCH.md`). ADR-30 adds sign-in and roles (see the
[users and roles spec](superpowers/specs/2026-11-27-users-and-roles-design.md)) and supersedes
ADR-7. ADR-31 records the OWASP Top 10:2025 review (see `docs/SECURITY.md`). ADR-32 turns labour
into people with roles (see the [labour spec](superpowers/specs/2026-11-28-labour-design.md)) and
supersedes the labour half of ADR-5. ADR-33 records the two-users concurrency review (see
`docs/CONCURRENCY.md`) and supersedes the last-write-wins half of ADR-24.

Each record states the context, the decision, the alternatives considered, the consequences, and
the condition under which we would revisit it.

**New here?** Start with the eight that shape the app: [ADR-11](#adr-11-modular-monolith-over-microservices)
(modules), [ADR-2](#adr-2-sqlite-over-postgresql) and [ADR-52](#adr-52-stay-on-sqlite-for-the-submission-postgresql-is-the-next-step)
(database), [ADR-3](#adr-3-append-only-event-log-and-stock-ledger) (traceability),
[ADR-4](#adr-4-reserve-on-start-consume-on-complete) (stock), [ADR-19](#adr-19-per-product-route-copied-onto-the-order)
(routes), [ADR-33](#adr-33-two-users-at-once-immediate-transactions-and-versioned-master-data) (concurrency),
[ADR-47](#adr-47-products-made-of-products-sub-orders-seriallot-items-and-locations) (sub-orders) and
[ADR-49](#adr-49-a-customer-order-is-the-order-its-items-are-its-sub-orders) (customer orders).

| # | Decision | Status |
|---|---|---|
| [1](#adr-1-full-stack-typescript-app-over-a-split-spa-and-api) | Full-stack TypeScript app over a split SPA and API | Accepted |
| [2](#adr-2-sqlite-over-postgresql) | SQLite over PostgreSQL | Accepted |
| [3](#adr-3-append-only-event-log-and-stock-ledger) | Append-only event log and stock ledger | Accepted |
| [4](#adr-4-reserve-on-start-consume-on-complete) | Reserve on start, consume on complete | Accepted |
| [5](#adr-5-materials-block-work-machine-and-labour-do-not) | Materials block work; machine and labour do not | Accepted (recipes now come from the order's route, ADR-19; labour is no longer a resource, ADR-32) |
| [6](#adr-6-server-actions-no-public-rest-api) | Server actions, no public REST API | Accepted |
| [7](#adr-7-no-authentication) | No authentication | Superseded by ADR-30 |
| [8](#adr-8-polling-over-websockets) | Polling over websockets | Accepted |
| [9](#adr-9-one-docker-image-for-local-and-hosted) | One Docker image for local and hosted | Accepted (hosting not yet deployed) |
| [10](#adr-10-workflow-as-seeded-read-only-data) | Workflow as seeded, read-only data | Superseded by ADR-19 and ADR-20 |
| [11](#adr-11-modular-monolith-over-microservices) | Modular monolith over microservices | Accepted |
| [12](#adr-12-due-date-as-a-calendar-date-late-after-end-of-day) | Due date as a calendar date; late after end of day | Accepted |
| [13](#adr-13-display-times-in-the-servers-local-timezone-asiabangkok-in-docker) | Display times in the server's local timezone | Accepted |
| [14](#adr-14-shadcnui-base-nova-base-ui-instead-of-radix) | shadcn/ui `base-nova` (Base UI) instead of Radix | Accepted |
| [15](#adr-15-self-hosted-fonts) | Self-hosted fonts | Accepted |
| [16](#adr-16-one-shared-14-local-day-consumption-window) | One shared 14-local-day consumption window | Accepted |
| [17](#adr-17-throw-on-invariant-bugs-return-rule-violations-for-user-errors) | Throw on invariant bugs; return rule violations for user errors | Accepted |
| [18](#adr-18-event-payloads-carry-snapshots-of-names) | Event payloads carry snapshots of names | Accepted (extended by ADR-19) |
| [19](#adr-19-per-product-route-copied-onto-the-order) | Per-product route copied onto the order | Accepted |
| [20](#adr-20-catalog-and-purchasing-modules) | Catalog and purchasing modules | Accepted |
| [21](#adr-21-receipts-are-the-only-stock-inflow) | Receipts are the only stock inflow | Accepted |
| [22](#adr-22-archive-vs-delete-for-master-data) | Archive vs delete for master data | Accepted |
| [23](#adr-23-unit-conversions-one-hop-material-specific-first) | Unit conversions: one hop, material-specific first | Accepted |
| [24](#adr-24-last-write-wins-for-master-data-and-a-disposable-demo-database) | Last-write-wins for master data; disposable demo database | Last-write-wins superseded by ADR-33 |
| [25](#adr-25-material-shortage-warns-on-create-and-is-a-live-order-status) | Material shortage warns on create and is a live order status | Accepted |
| [26](#adr-26-lot-genealogy-consume-oldest-lot-first-trace-both-ways) | Lot genealogy: consume oldest lot first, trace both ways | Accepted |
| [27](#adr-27-lot-holds-held-stock-is-on-hand-but-not-available) | Lot holds: held stock is on hand but not available | Accepted |
| [28](#adr-28-device-history-record-as-a-printable-page-with-paper-sign-off) | Device history record as a printable page with paper sign-off | Accepted |
| [29](#adr-29-incoming-inspection-reuses-lot-holds) | Incoming inspection reuses lot holds | Accepted |
| [30](#adr-30-sign-in-with-roles-checked-on-the-server) | Sign-in with roles checked on the server | Accepted |
| [31](#adr-31-owasp-top-10-hardening-csp-throttle-security-log) | OWASP Top 10 hardening: CSP, throttle, security log | Accepted |
| [32](#adr-32-labour-is-people-with-a-role-start-names-who-does-the-step) | Labour is people with a role; Start names who does the step | Accepted |
| [33](#adr-33-two-users-at-once-immediate-transactions-and-versioned-master-data) | Two users at once: immediate transactions and versioned master data | Accepted |

---

## ADR-1 Full-stack TypeScript app over a split SPA and API

**Context.** The brief grades reasoning about the whole process, code quality and the user
journey. The build window is four days plus refinement. There is one developer and no external
API consumer.

**Decision.** One Next.js 15 (App Router) application in TypeScript. React Server Components read
data through module queries; server actions call application services; business rules live in
framework-free domain functions.

**Alternatives.** (B) React SPA plus a separate FastAPI or NestJS API and PostgreSQL in
docker-compose: a visible service boundary and an OpenAPI contract, but more moving parts and time
spent on plumbing. (C) Event-sourced backend with websockets: disproportionate for a prototype and
easy to read as poor scope judgement.

**Consequences.** One language and one type system from schema to UI; one process; one command to
run. The frontend/backend split is less visible, so the domain core has to be visibly separate
(`src/modules/*/domain`, no framework imports) to show the layering.

**When we'd revisit.** A second client (mobile app, MES integration) needs the same commands, or a
separate team owns the UI.

## ADR-2 SQLite over PostgreSQL

**Context.** Single instance, low write volume, and a reviewer who should not have to configure a
database.

**Decision.** SQLite through `better-sqlite3`, accessed with Drizzle ORM; migrations generated by
drizzle-kit and applied on startup. The file lives at `./data/app.db` locally and `/data/app.db`
in the container.

**Alternatives.** PostgreSQL (needs a second container or a managed service and connection
config); an in-memory store (loses traceability on restart).

**Consequences.** Zero configuration and real ACID transactions. `better-sqlite3` is synchronous,
so a command's transaction cannot interleave with another inside the process; together with the
optimistic version check (R9) this makes capacity and stock checks race-free. The cost is a
single writer and a single instance: the app cannot scale horizontally, and the host needs a
persistent volume.

**When we'd revisit.** More than one app instance, concurrent writers across processes, or
reporting load. Drizzle keeps the move to PostgreSQL to a driver and dialect change plus a
review of the synchronous transaction code.

## ADR-3 Append-only event log and stock ledger

**Context.** The brief asks for a traceable process. Inventory figures must reconcile; numbers
that disagree between pages are an anti-goal.

**Decision.** Two append-only tables. `order_events` records every order state change (CREATED,
STARTED, COMPLETED_STEP, INSPECTION_FAILED, REWORK_SENT, FINISHED, CANCELLED) with actor and
time. `stock_movements` records every RESERVE, RELEASE, CONSUME, RESTOCK and ADJUST. Cached
balances (`resources.onHand`, `resources.reserved`) are updated in the same transaction as the
ledger insert. Tests assert that the cached balance equals the sum of the ledger after each
scenario.

**Alternatives.** Mutable status columns only (no history); full event sourcing with projections
rebuilt from events (more machinery than the prototype needs).

**Consequences.** Order timelines, recent activity, per-resource ledgers and consumption charts
are plain reads of these tables. The stock invariant is checkable. Rows are never updated or
deleted (except by the demo reset), so correcting a mistake needs a compensating movement.

**When we'd revisit.** Audit requirements that need tamper evidence (hash chaining, signed
records) or regulated retention, as medical device manufacturing would.

## ADR-4 Reserve on start, consume on complete

**Context.** Two orders must not both start on the last kilogram of powder. The client wants to
see consumption as work progresses, and actual use differs from plan.

**Decision.** Starting a step RESERVEs the planned material (recipe quantity × order quantity).
Completing a step RELEASEs that reservation and CONSUMEs the actual quantities the operator
enters (pre-filled with planned). Actual may exceed plan only by what is free:
`actual ≤ own reservation + (onHand − reserved)` (rule R4).

**Alternatives.** Consume at start (no record of actual vs planned); consume at complete without
reserving (two orders can start on the same stock and one fails at the end).

**Consequences.** `reserved ≤ onHand` always holds, and the tests assert it. Planned vs actual
shows variance per step and the cost of rework. Cancelling releases the reservation; material
already consumed stays consumed.

**When we'd revisit.** Lot or batch tracking for materials (which powder lot went into which
implant) would add lot selection at start; partial consumption during a long step would need
interim movements.

## ADR-5 Materials block work; machine and labour do not

*Update (ADR-19): the recipe is no longer one per step. It comes from the order's copied route:
machine and labour lines from the product's SOP and material lines from its BOM. The rule itself
is unchanged.*

**Context.** A recipe mixes stocked materials (powder, argon, packaging kits) with machine hours
and labour hours.

**Decision.** Only MATERIAL resources have a balance and can block a start (R2). MACHINE and
LABOUR consumption is recorded in hours as CONSUME movements with no balance. Machine
availability is represented by step capacity (maximum concurrent in-progress orders).

**Alternatives.** Model each machine and operator as a scheduled resource with calendars.

**Consequences.** The rules stay simple and the board's capacity counter (for example 2/2) is the
machine constraint. Labour and machine hours are still visible for cost and utilisation.

**When we'd revisit.** Scheduling, shift planning, or machine-level allocation enters scope.

## ADR-6 Server actions, no public REST API

**Context.** The only consumer of the commands is this application's UI.

**Decision.** Mutations are Next.js server actions. They check ids, call the module services and
map every outcome (including unexpected throws) to a plain result. The services validate their own
input: Zod for order creation, explicit checks elsewhere. The only HTTP endpoint is
`GET /api/health` for container health checks.

**Alternatives.** A REST or tRPC layer in front of the services.

**Consequences.** No hand-written API layer to keep in sync. Services take plain typed input and
return a `Result`, so an API can wrap them later without touching the rules.

**When we'd revisit.** An external system (ERP, MES, a mobile client) needs to read or write
orders.

## ADR-7 No authentication

> **Superseded by ADR-30.** Kept for the reasoning: the one-click demo accounts on the sign-in
> page are how ADR-30 keeps the anti-goal below.

**Context.** A login screen between a reviewer and the app is an anti-goal.

**Decision.** No accounts or roles. An optional operator name is kept in the browser and stamped
on events and stock movements as the actor.

**Alternatives.** Basic auth or a demo login.

**Consequences.** Anyone with the URL can change data, which is acceptable for demo data that
resets. The actor field is self-declared and not evidence of identity.

**When we'd revisit.** Any real use: add SSO, roles (operator, QA, planner), and server-side
identity on every command, which medical device traceability requires.

## ADR-8 Polling over websockets

**Context.** Several operators may look at the board at once.

**Decision.** Pages refresh after each mutation and re-fetch server data every 10 seconds while
the tab is visible. Open dialogs and typed values survive the refresh; a Complete, Fail or Cancel
dialog keeps the order version and step it was opened on, so the refresh cannot quietly change
what the operator is confirming.

**Alternatives.** Websockets or server-sent events.

**Consequences.** Up to 10 seconds of staleness. Conflicting actions are still safe because every
command checks the order version the operator acted on (R9) and refuses with "This order changed
— refreshed."; the dialog then closes and the page reloads its data.

**When we'd revisit.** Many concurrent users, or a need for sub-second updates such as andon
alerts.

## ADR-9 One Docker image for local and hosted

**Context.** The submission needs a repo with setup instructions or a hosted link; we aim for
both.

**Decision.** A multi-stage Dockerfile builds Next.js standalone output. The same image runs with
`docker compose up` locally and on a volume-capable PaaS (Railway proposed). Migrations run and
demo data is seeded on startup; `/data` is a volume. No environment variables are required.

**Alternatives.** Vercel (its serverless filesystem cannot keep a SQLite file); a VM with manual
setup.

**Consequences.** Local and hosted runs use an identical artefact. The hosted demo re-seeds on
every container start, and the sidebar shows "Demo data since …". The first local build
(linux/arm64 under Colima) failed at `npm ci`: no prebuilt better-sqlite3 binary matched, and the
slim base image had no compiler. The deps stage now installs `python3 make g++` (the runner image
does not carry them). CI now builds that image on every push, starts it and checks `/api/health`;
the first run passed. The hosted deploy waits on the account owner's approval.

**When we'd revisit.** Multiple instances (needs PostgreSQL, see ADR-2) or a platform without
persistent volumes.

## ADR-10 Workflow as seeded, read-only data

**Status: superseded by [ADR-19](#adr-19-per-product-route-copied-onto-the-order) and
[ADR-20](#adr-20-catalog-and-purchasing-modules).** Stations and routes are now editable master
data and each order carries its own copy. The record below is kept as written at the time.

**Context.** Steps, capacities and recipes should be configurable in principle, but an editor is
a large feature.

**Decision.** The workflow (seven steps, capacities, recipes) is data in tables, seeded at
startup and shown read-only on the Workflow page alongside the rules.

**Alternatives.** Hard-coded steps (not configurable); a full workflow editor.

**Consequences.** The model proves configurability without spending time on an editor. The code
relies on recipes and resource kinds not changing while orders are in progress; that holds
because nothing in the app can change them. **Reset demo data** rebuilds everything in one
transaction (a failed reseed keeps the previous data) and does not restart row ids, so an id is
never reused: a tab still showing pre-reset data gets "Order not found — it may have been reset."
instead of acting on a different new order.

**When we'd revisit.** Planners need to change steps or recipes. Then recipe versions must be
stored per order (or the reservation read back from the ledger) so in-flight orders are not
affected.

## ADR-11 Modular monolith over microservices

**Context.** The domain splits naturally into production (orders, steps), inventory (stock) and
traceability (events). The question was raised whether these should be separate services.

**Decision.** One deployable unit with three modules. Each module owns its tables and exposes a
public interface through `src/modules/<name>/index.ts`. Production depends on Inventory and
Traceability; they depend on nothing. ESLint forbids deep imports into another module and forbids
Inventory and Traceability from importing Production; CI runs the lint. Two documented
exceptions read across the boundary: the demo seed (`src/seed/seed.ts`) writes the definition
tables and wipes all tables directly, and `src/shared/db/schema.ts` re-exports every module's
schema so drizzle-kit can generate one set of migrations. Cross-module commands
share one transaction: the Production service opens it and passes the handle to Inventory and
Traceability.

**Alternatives.** Microservices per module with a message broker.

**Consequences.** The core rule (start = capacity check + reserve + order update + event) is one
ACID transaction, which a split would replace with a saga and eventual consistency on stock. No
independent teams, scaling or isolation needs exist in scope, and one container keeps reviewer
setup trivial. The seams are already drawn, so a later split follows them.

**When we'd revisit.** A separate team owns a module, inventory is shared with procurement, or the
event stream feeds analytics. Traceability would be split first (append-only, eventual
consistency is fine); Inventory last (reservation needs strong consistency with Production).

## ADR-12 Due date as a calendar date; late after end of day

**Context.** Rule R11 says an order is late when it is active and past its due date. A due date
entered as "28 Nov" means the whole of 28 November to the person entering it. Storing it as a
timestamp invites off-by-one-day errors across timezones.

**Decision.** `dueDate` is stored as a `YYYY-MM-DD` string. An order is late when it is ACTIVE and
the current time is at or after local midnight at the start of the following day. At risk means
active, not late, due within two local calendar days, and not yet at the final two steps. Due
dates are formatted as dates only, never shifted by timezone.

**Alternatives.** Store a timestamp at 00:00 or 23:59 UTC (shifts a day for non-UTC users); treat
"late" as starting at the beginning of the due day.

**Consequences.** An order due today is not late until tomorrow. "Late" depends on the server's
timezone (see ADR-13), which is consistent for a single-site prototype.

**When we'd revisit.** Multiple sites in different timezones, or due times (cut-offs at a given
hour for shipping).

## ADR-13 Display times in the server's local timezone; Asia/Bangkok in Docker

**Context.** Review of the shared kernel found event timestamps rendered in UTC, while "late"
(ADR-12) was computed in local time. A shop floor reads local time.

**Decision.** Timestamps are stored as ISO-8601 UTC and rendered in the server's local timezone.
The Docker image sets `TZ=Asia/Bangkok` and CI does the same, so "late", "today" and displayed
times agree. Date-only values are formatted without timezone conversion.

**Alternatives.** Per-browser timezone (server-rendered pages would need the client's zone and
could disagree with the server's "late" rule); UTC everywhere.

**Consequences.** One timezone for the whole app; timezone-sensitive tests set TZ explicitly.

**When we'd revisit.** Users across timezones: store a site timezone and pass it to formatting
and status rules.

## ADR-14 shadcn/ui base-nova (Base UI) instead of Radix

**Context.** The spec named shadcn/ui on Radix. When the project was scaffolded, the current
shadcn default style was `base-nova`, built on Base UI primitives.

**Decision.** Accept `base-nova`. The reason for choosing shadcn (accessible primitives, code
owned in the repo) still holds.

**Alternatives.** Force the older Radix-based style.

**Consequences.** Component APIs follow Base UI (for example `render` props instead of `asChild`).
Generated components live in `src/components/ui` and are excluded from lint.

**When we'd revisit.** An accessibility or behaviour gap in Base UI that Radix covers.

## ADR-15 Self-hosted fonts

**Context.** `next/font/google` downloads fonts at build time, which makes Docker and CI builds
depend on network access to Google.

**Decision.** Bundle IBM Plex Sans and Mono (latin subset, SIL OFL, licence included) in
`src/app/fonts` and load them with `next/font/local`.

**Alternatives.** Keep `next/font/google`; use system fonts only.

**Consequences.** Builds are offline-capable and reproducible. Only the latin subset is shipped.

**When we'd revisit.** Thai or other non-latin text needs to be displayed.

## ADR-16 One shared 14-local-day consumption window

**Context.** Review of the consumption charts found that totals and chart bars could disagree:
the totals query used `now − 14 × 24 h`, while the charts showed 14 local calendar days.

**Decision.** Both `getConsumptionByDay` and `getConsumptionTotals` use one window: from local
midnight 13 days before today up to now, that is, 14 local calendar days including today.

**Alternatives.** Rolling 336 hours (a partial 15th day that the chart cannot show).

**Consequences.** Totals equal the sum of the bars on every page. "Last 14 days" excludes the
part of the 15th day before midnight, which is what a reader expects.

**When we'd revisit.** Configurable reporting periods.

## ADR-17 Throw on invariant bugs; return rule violations for user errors

**Context.** Review of the inventory service found that releasing more than was reserved was
silently clamped to zero, and unknown resource ids were ignored. That hides bugs and lets the
ledger drift from the balances.

**Decision.** Two kinds of failure. Rule violations a user can cause (not enough stock, step at
capacity, stale version, invalid input) are returned as a `Result` error with a specific message.
Violations tied to a form field (invalid input) show inline next to the field; the others show as
a toast. Conditions that only a programming error can cause (over-release, unknown resource on a
release path) throw; the transaction rolls back, the error is logged on the server, and the
server action returns "Something went wrong on the server. Try again."

**Alternatives.** Clamp and continue; return every failure as a `Result`.

**Consequences.** The ledger cannot be corrupted by a bug that slips past the rules; it fails
loudly instead. Users see a generic error if such a bug ever fires, which is acceptable for an
invariant breach. Tests cover both paths, including contention between orders.

**When we'd revisit.** Never for the principle; the boundary between the two kinds may move as
rules are added.

## ADR-18 Event payloads carry snapshots of names

*Update (ADR-19): orders also copy the product name, and events carry the `operationId`.
Stations can now be renamed, so the snapshot matters more.*

**Context.** The order timeline, recent activity and resource ledger show order codes and step
names. Under ADR-11 no query may join across modules' tables. Review also found the order detail
page crashing on a malformed event payload.

**Decision.** Events store `orderCode` and `stepName`, and stock movements store `orderCode`, as
written at the time. Readers of Traceability and Inventory display those snapshots and never join
to Production tables. The order detail page validates payload contents before rendering and has
a fallback for unknown event types.

**Alternatives.** Join to `orders` and `steps` when reading (breaks module ownership and would
fail once Traceability is a separate service).

**Consequences.** Logs read correctly on their own, and they record names as they were when the
event happened, which is what an audit trail needs. A renamed step keeps its old name in history.

**When we'd revisit.** Not expected; this is how the log would work as a separate service.

## ADR-19 Per-product route copied onto the order

**Context.** The first build had one global workflow. Real implants differ: a polymer knee guide
is printed on an SLS machine, an orbital floor implant skips CNC finishing. A product therefore
needs its own route (SOP) and bill of materials (BOM). Editing a product must never change an
order already in production.

**Decision.** Products own an SOP (ordered operations at stations, each with instructions and
machine and labour time per unit) and a BOM (materials per unit, attached to an operation).
Creating an order copies the route, the resource lines and the product's revision onto it
(`order_operations`, `order_operation_lines`). The state machine runs on that copy. Capacity is
still the station's current capacity, counted across all orders. Saving a product definition
replaces the SOP and BOM in one transaction, guarded by the revision, and raises it by one.

**Alternatives.** Keep one global workflow and add only a BOM (an SOP that is just text, no
different routes). A live route read from the product (simple, but an SOP edit changes orders in
progress).

**Consequences.** An order keeps the definition it was built to, which is how device history
records work. The cost is more tables and an engine that reasons about "this order's route".
Orders store the product name and operation names as snapshots (as in ADR-18). A product can take
new orders only when it is active, has at least one operation and every station on its route is
active.

**When we'd revisit.** Planners need to revise a route for orders already in progress (an
explicit "re-route" action), or SOP changes need approval before they take effect.

## ADR-20 Catalog and purchasing modules

**Context.** Stations, products and receipts are new domain areas. Adding them to Production or
Inventory would blur the boundaries from ADR-11.

**Decision.** Two new modules. **Catalog** owns stations, products, the BOM and the SOP.
**Purchasing** owns receipts and their lines. Inventory additionally owns units of measure,
conversions and the CRUD for materials, machines and labour. Dependencies: production depends on
catalog, inventory and traceability; catalog depends on inventory; purchasing depends on
inventory; inventory and traceability depend on nothing. ESLint enforces it. Whether something is
"in use" is answered by the module that owns the history and composed in the server actions, so
no module reads another's tables.

**Alternatives.** Put products in Production and receipts in Inventory (fewer modules, but the
engine and the ledger would own master data). One generic "master data" module (it would depend
on everything).

**Consequences.** Each module keeps one public interface and its own tables. Delete checks need
a callback from the caller, which is a little more wiring.

**When we'd revisit.** Purchasing grows (suppliers, purchase orders) and wants to be a service of
its own, or catalog and production need to be merged for performance.

## ADR-21 Receipts are the only stock inflow

**Context.** The first build had a Restock button that added quantity with no provenance. With
units, lots and conversion in scope, "where did this stock come from" has to have an answer.

**Decision.** Stock enters only through a purchase receipt: a draft that is edited, then posted
in one transaction. Posting converts every line to the material's stock unit, writes a `RESTOCK`
movement per line with the receipt code and lot, raises on-hand and locks the receipt. If any
line cannot be converted, nothing is posted. A draft can be cancelled. The Restock command and
dialog were removed; "Receive stock" opens a receipt with the material filled in.

**Alternatives.** Keep Restock beside receipts (two inflow paths, and stock with no lot).
Stock adjustments and counts (out of scope).

**Consequences.** Every unit of stock traces to a receipt, lot and supplier. A posted receipt
cannot be edited; a correction would need a stock adjustment, which does not exist yet. The
ledger invariant (cached balance equals the ledger sum) is unchanged.

**When we'd revisit.** Stock counts, scrap or returns appear, or suppliers and purchase orders
become real entities.

## ADR-22 Archive vs delete for master data

**Context.** Master data is referenced by orders, movements, receipts and routes. Deleting a
referenced record would orphan history, and one of the anti-goals is a board that breaks when a
station is archived with orders at it.

**Decision.** Every master-data type can be archived and restored. A hard delete is allowed only
when nothing references the record; otherwise it is refused with `<name> is in use — archive it
instead.` Archived records disappear from pickers for new data, but existing references keep
working: an archived station with orders stays on the board, marked *Archived*, and an archived
resource keeps its name in the Complete dialog and charts. Codes are fixed after creation. A
resource's unit cannot change once it has movements or is referenced by a product or receipt.

**Alternatives.** Soft delete only (data never goes away, and junk entries accumulate). Cascade
delete (destroys history).

**Consequences.** History always resolves. The "is in use" checks are composed across modules
(ADR-20) and were the source of several review findings, for example station deletion orphaning
history, now covered by tests.

**When we'd revisit.** Retention rules (purge archived data after a period) or multi-user
permissions (who may delete) are needed.

## ADR-23 Unit conversions: one hop, material-specific first

**Context.** Suppliers deliver argon in cylinders and packaging in boxes, but stock is held in
m³ and kits. Receipts need to convert.

**Decision.** A conversion says 1 `from` = `factor` × `to`. It is either global (both units share a
dimension, such as `kg → g`) or specific to one material (a pack size, such as `cyl → m³ = 10`
for argon, where dimensions may differ). Either direction works; the reverse is 1/factor. Lookup
order: same unit; the material's own conversion; a global conversion; otherwise
`NO_CONVERSION`. One hop only, no chains.

**Alternatives.** Chains through intermediate units (ambiguous, and a wrong factor hides
easily). A fixed conversion table in code (not editable).

**Consequences.** Predictable and easy to explain; a missing conversion fails loudly at post
time and the line's unit picker offers only convertible units. Two hops (for example box → kit
→ pcs) need an explicit conversion.

**When we'd revisit.** Users routinely need chained conversions, or conversions that depend on
the supplier.

## ADR-24 Last-write-wins for master data, and a disposable demo database

**Context.** The prototype is single-site with no authentication (ADR-7). Two risks differ:
concurrent edits of master data are rare and low-stakes, while a product definition or a receipt
is a document that must not be silently overwritten.

**Decision.** Master-data edits (units, resources, stations, product header) are last-write-wins.
Product definitions are guarded by their revision, and receipts by a version; a stale write is
refused with a refresh message. The database is disposable demo data: migrations may drop and
recreate domain tables and clear the seeded marker, so an existing database on the old schema is
reseeded on the next start. Order history is therefore not carried across this schema change.

**Alternatives.** Version-lock every record (more code for little gain here). Write data
migrations that carry old orders onto the new route model (a lot of work for demo data).

**Consequences.** Simple CRUD, and real conflict protection where documents are edited. Someone
with a database they care about must not upgrade in place. There is no audit log of master-data
edits; order traceability rests on the route copy and product revision (ADR-19).

**When we'd revisit.** Real data enters the system (then proper data migrations) or several
people edit master data at once (then optimistic locking everywhere and an audit log).

## ADR-25 Material shortage warns on create and is a live order status

**Context.** Starting a step already refuses when material is short (R2), but only at the step.
Planners want to know when they take the order, and sometimes still want to take it (the
material is on its way). A product with no BOM would never touch stock, so its shortage could
never be seen.

**Decision.** Every product definition needs at least one BOM material, and a product without
one cannot be ordered. Creating an order compares its whole BOM, times the quantity, with what
is available now. If anything is short, the order is refused with `MATERIAL_SHORT` and the form
lists each material with what it needs and what is available. The user can go back or **Create
anyway**, which creates the order and records `materialShort` on its CREATED event ("Created while
short of material" in the timeline). After that, **Material out of stock** is a live status, not a
stored one: an active order shows it while what it still has to reserve (its current operation
while waiting, and every later operation) is more than is available. It appears on the board
card, the orders list (with a filter), the order page (with the list of short materials) and the
dashboard's attention list. Starting a step is still guarded by R2.

**Alternatives.** A stored `MATERIAL_SHORT` order status (it goes stale the moment a receipt is
posted or another order uses the stock, and needs jobs or triggers to keep it right). Allocating
stock across all waiting orders by priority (correct for planning, but a scheduling engine the
brief does not ask for). Blocking creation outright (stops legitimate orders whose material is
on its way).

**Consequences.** The status is always right, with no background work: posting a receipt clears
it, and another order reserving the stock brings it back. Each order is measured against
today's available stock on its own, so two waiting orders can each look covered by the same
material; R2 still decides who gets it at Start. The seed replays history with the shortage
accepted, so its orders are created exactly as before.

**When we'd revisit.** Planning across orders is needed (then allocate available stock to
waiting orders by priority and due date, and show each order's share).

## ADR-26 Lot genealogy: consume oldest lot first, trace both ways

**Context.** Receipts recorded a lot, but consumption did not say which lot it came from, so the
question an implant maker must answer after a supplier recall ("which orders, which patients'
cases, got powder lot X?") had no answer. ISO 13485:2016 §7.5.9.2 asks implant manufacturers to
keep traceability records of the components and materials used, and the FDA's QMSR (in force
since 2 Feb 2026) incorporates ISO 13485 by reference. MES products call this lot genealogy:
forward ("where used") and backward ("what went in"). See `docs/RESEARCH.md`.

**Decision.** Each material's lots are replayed from its own ledger: a receipt adds to its lot,
consumption takes from its lot, oldest lot first (FIFO by first receipt). When a step completes,
the consumed quantity is split across lots oldest first and written as one CONSUME row per lot,
with the lot on the row. No new table: the lot balance is derived, like on-hand. Stock received
without a lot is its own lot `''` ("No lot"); consumption booked before this change has lot
`null` ("Not recorded") and is spread oldest first when replaying. New pages and sections:
**Lots** (every lot, what is left, how many orders used it, with search), a lot's trace page
(its receipts, and every order that used it with product, case and status), **Material lots** on
the order page, and **Lots on hand** plus the lot on every consume row on a material's page. The
test helper that reconciles stock now also checks that the lots add up to on hand and that no
lot goes below zero, so every existing test guards it.

**Alternatives.** A `lots` table with stored balances (faster at scale, but a second source of
truth that must be kept in step with the ledger; the replay is a few hundred rows here). Letting
the operator pick the lot at Complete (that is how a real shop floor works when lots are
physically separate, but it adds a choice to every completion and the brief does not ask for it;
FIFO is the usual default). FEFO, first-expiry-first-out (needs expiry dates on receipts, which
we do not record).

The Complete dialog previews, under each material, which lot the actual quantity will come
from. It uses the same take-oldest-first helper as the server (`src/shared/fifo.ts`), so what the
operator sees is what gets recorded.

**Consequences.** Recall queries are one click from any lot link. Reservation stays per
material, not per lot: a reserved quantity is not tied to a lot until it is consumed, so the lot
an order gets is decided at Complete. Replaying is O(ledger rows of that material) per
consumption, which is fine for a prototype and would want a stored balance at volume.

**When we'd revisit.** Lots must be quarantined or blocked (then consumption must skip blocked
lots, which needs a lot status), operators must choose lots, materials expire (FEFO), or the
ledger grows to where replaying is slow (then store balances per lot and reconcile them in
the same test helper).

## ADR-27 Lot holds: held stock is on hand but not available

**Context.** Tracing a lot (ADR-26) tells you where a suspect lot went. The next thing quality
does in a recall is stop it being used while they find out. Without that, the next Complete would
take material from the suspect lot again.

**Decision.** A lot of a material can be **put on hold** with a required reason, and released
later. Holds live in `lot_holds` (who and when for both, released rows kept as history). While a
lot is held, what is left of it counts as **held**: still on hand, but not available. So
`available = on hand − reserved − held`, and the existing rules do the rest. R2 refuses to start a
step the free lots cannot cover. Complete refuses to use more than the free lots hold. Consumption
takes from the free lots oldest first. The order shortage status (ADR-25) and the low-stock alert
pick up the hold, because both read *available*. A held lot shows an **On hold** badge wherever
it appears. The order page warns "This order used a lot that is on hold", and the dashboard's
attention list names each held lot and how many active orders used it.

**Alternatives.** A per-lot status column on the ledger or the receipt line (a hold is not a
property of a receipt line: one lot can arrive on several receipts, and holds come and go).
Blocking holds on lots that are used up (a hold on a used-up lot still matters: it is the recall
flag on the orders that used it, so it is allowed). Reserving per lot (exact, but reservation
would have to pick lots at Start and re-pick when a lot is held; out of scope).

**Consequences.** Reservation stays per material. A lot held after its stock was reserved can
leave *available* below zero. The checks keep the real figure, and pages show it as 0. The order
that reserved it can complete only with what the free lots hold (or wait for a receipt, or be
cancelled). A hold does not change any past consumption: the trace still shows exactly where the
lot went.

**When we'd revisit.** Quality needs states beyond held and free (quarantine on receipt until
inspection, rejected, scrapped), or holds need approval by a second person (Part 11-style
signatures).

## ADR-28 Device history record as a printable page with paper sign-off

**Context.** For each device, a regulated maker keeps a record of how it was made: the product
revision, every step with who did it and when, inspection results, and the material lots used.
The order page has all of this but spread over an interactive screen, and the recall list for a
lot (ADR-26) is needed outside the app.

**Decision.** `/orders/[code]/record` puts it on one printable page: order facts, the route
copied from the product revision, the production history, material lots with the receipt that
brought each in, resources used against plan, and two blank sign-off lines (production and
quality). **Print or save as PDF** uses the browser's print, and print CSS hides the app's
sidebar. A lot's page has **Download CSV** with every order that used the lot. The CSV writer
prefixes text that a spreadsheet would run as a formula with an apostrophe.

**Alternatives.** Generating PDFs on the server (needs a headless browser or a PDF library in
the image, for the same result). Electronic sign-off in the app (needs authentication and
21 CFR Part 11 controls, out of scope: ADR-7).

**Consequences.** No new dependencies, and the record is always current because it is rendered
from the same data as the order page. The signatures are on paper, so the signed copy lives
outside the app.

**When we'd revisit.** Users log in (then sign in the app and store the signed record), or
records must be archived automatically when an order completes.

## ADR-29 Incoming inspection reuses lot holds

**Context.** ISO 13485 §7.4.3 asks for purchased product to be verified before use. For an
implant line that is usually a certificate-of-conformance check or a powder sample test before
a new lot goes to the printer. Until then, the delivered stock must not be consumed.

**Decision.** The Post receipt dialog has an opt-in **Hold these lots until incoming
inspection**. Posting with it books the stock as usual and, in the same transaction, puts each
lot the receipt brings in on hold (ADR-27) with the reason "Incoming inspection (PR-…)". Quality
releases each lot from its page once it passes. Every line then needs a lot, or the post is
refused and names the line. A lot that is already on hold keeps its first hold.

**Alternatives.** A separate quarantine stock location or status (a second mechanism with the
same effect as a hold). Holding by default (safer, but it changes the demo and the existing
flow without being asked; a per-site setting would decide it in production).

**Consequences.** No new table or rule: held stock is on hand but not available, steps use other
lots, and the release is recorded with who and when. The hold history on the lot page doubles
as the incoming inspection record.

**When we'd revisit.** Inspections need results (measurements, pass/fail, documents), sampling
plans, or a second-person release.

## ADR-30 Sign-in with roles checked on the server

**Context.** ADR-7 left the actor as a name typed into the browser and said real use needs
server-side identity and roles. Traceability for implants needs to know who did each step
(`docs/RESEARCH.md`, gap 6), and a QA release should not be something any operator can click.
ADR-7's anti-goal still holds: a reviewer must not be stuck at a login screen.

**Decision.** Users sign in with a username and password. Passwords are hashed with scrypt
(Node's `crypto`, random salt per user). A session is a random 32-byte token in an httpOnly,
SameSite=Lax cookie that lasts 12 hours; the database keeps only its SHA-256, so a copy of the
database cannot be replayed as a cookie. Four roles: **Admin** (everything, including users and
Reset demo), **Planner** (orders, receipts, setup and products), **Operator** (steps that are
not inspection), **QA** (inspection steps, lot holds). Every server action and the CSV export
resolve the user from the cookie and check the permission; the step actions decide by whether
the order's current operation is an inspection. The name stamped on events and stock movements
is the signed-in user's. Pages are in the `(app)` route group, whose layout requires a user; a
middleware redirects requests without a cookie early. Pages hide controls the role cannot use,
from a permission list the layout passes down; that is convenience, not the check.

Admins manage users on **Users**. The last active admin cannot be demoted, deactivated or
deleted, and an admin cannot change their own role or deactivate themselves. Deactivating a
user, or changing their role or password, ends their sessions. A user who has signed in is
deactivated, not deleted, as with setup records. The sign-in page lists the demo accounts
(`admin`, `planner`, `operator`, `qa`; password `demo`), named after the people in the seeded
history, and signs in with one click. Reset demo leaves users alone so it signs nobody out; a
start with `SEED_MODE=always` restores the demo accounts.

**Alternatives.** A user picker without passwords (quick to review, but anyone can pick Admin, so
roles protect nothing). Auth.js or Lucia (more moving parts than one credentials form needs).
Per-record permissions or a permissions editor (no need yet).

**Consequences.** A reviewer is one click from any role. The actor on new records is evidence of
who was signed in, not a typed claim. Seeded history keeps its names as text: events store the
name, not a user id, so renaming a user does not rewrite history (it should not). There is no
self-service password change, no lockout after failed attempts and no multi-factor sign-in.

**When we'd revisit.** Real deployment: SSO through the company's identity provider, rate limits
and lockout on sign-in, 21 CFR Part 11 electronic signatures (re-enter the password to sign a QA
release, with the meaning of the signature recorded), and a user id on each event alongside the
name.

## ADR-31 OWASP Top 10 hardening: CSP, throttle, security log

**Context.** With sign-in in place (ADR-30), the app was reviewed against the OWASP Top 10:2025 and
the OWASP Next.js cheat sheet. The review found an open redirect after sign-in, a read-only server
action without a session check, a timing difference that revealed which usernames exist, no
throttle on sign-in, no security headers, no record of security events, and a production
dependency advisory. Full table: `docs/SECURITY.md`.

**Decision.**
- **Headers.** A per-request nonce Content Security Policy from the middleware, with
  `strict-dynamic` scripts, no objects, no framing and same-origin forms. Inline styles are
  allowed, because the chart library and dialog positioning use style attributes and a style cannot
  run code. Static headers come from `next.config` (nosniff, DENY, referrer and permissions
  policies, COOP), plus HSTS behind HTTPS. `X-Powered-By` is off. Every page already renders per
  request (`force-dynamic`), so a nonce costs no caching.
- **Sign-in.** Five failures for a username in 15 minutes lock it for the rest of the window. The
  throttle is in memory, since the app is one process (ADR-2), and keyed by username, because a
  client can set the forwarded IP. Unknown usernames verify against a dummy scrypt hash, so all
  attempts take the same work. New passwords need 8 characters. Users can change their own
  password, which ends their other sessions.
- **Access.** A static test fails the build if an exported server action calls no session or role
  check. The post-sign-in `next` is parsed as a URL and kept only on this origin. A failing session
  lookup counts as signed out.
- **Security log.** A `security_events` table is written in the same transaction as the change,
  shown on the Users page, and echoed as one JSON line per event.
- **Supply chain.** The shadcn CLI moves to devDependencies, and PostCSS is pinned to the patched
  release through `overrides`. CI fails on a high advisory in production dependencies, and
  Dependabot is on.
- **Errors.** Error boundaries show a digest, never the error.

**Alternatives.** A Next 16 upgrade to clear the PostCSS advisory (a major version a few days
before the deadline; the override fixes it within 15.5). A CSP without nonces, using
`'unsafe-inline'` scripts (weaker against injected scripts). Per-IP throttling (spoofable behind
a proxy without a trusted-proxy setting). Logging to a file only (an admin could not see it).

**Consequences.** A known username can be locked out for 15 minutes by someone guessing at it.
Admins can still sign in with another admin account, and the lock expires by itself. The CSP blocks
any third-party script added later until the policy is changed on purpose. The security log grows
without limit, which is fine for demo data and needs retention in production.

**When we'd revisit.** SSO (most of A07 moves to the identity provider), more than one instance (a
shared throttle store), or a penetration test.

## ADR-32 Labour is people with a role; Start names who does the step

**Context.** Labour was a resource kind (Design engineer, Technician, QA inspector) booked in hours
on SOP operations next to machines and consumed as hour movements with no balance. Nobody in
particular did a step, so the board could not say who was busy, and a person could be "on" any
number of steps. The request: people with a name and a role, roles tied to stations (a station can
take several roles), Start shows the free people who may do that step with one preselected, and
one person works one station and one machine at a time.

**Decision.**
- **A `workforce` module** holds labour roles, the stations each role may work at
  (many-to-many) and the people (unique name, one role). It may import only `catalog`;
  `production` asks it who may work where. Labour is no longer a resource kind, so SOP operations
  carry machine lines only and the BOM materials only.
- **Start takes a person.** `startStep` checks, in its transaction, that the person is active,
  their role is active and works at the step's station, and they are not on another step. The
  order holds who is on it (`orders.labour_id`), cleared whenever the stage leaves IN_PROGRESS
  (complete, fail, cancel). The STARTED event records the person's id, name and role (ADR-18).
- **One person, one step, twice over.** Besides the check, a partial unique index on
  `orders.labour_id` makes a second assignment impossible at the database. If the index ever
  fires, Start reports it as an ordinary refusal, not a server error.
- **The dialog.** Start opens a dialog with what the step uses and *Who does it*: the free,
  qualified people, first by name preselected, and the busy ones listed with their order. A
  refusal because the person was just taken keeps the dialog open, refreshes the list and
  preselects someone free.
- **Migration 0008** turns each LABOUR resource into a role linked to every station whose SOP
  used it, then removes labour lines from SOPs and order routes and deletes labour hour
  movements and conversions. Orders in progress keep going with nobody named.
- **Rules for setup.** A person on a step cannot be archived; someone who ever worked on an order
  is archived, not deleted; a role with people cannot be deleted; a station a role works at counts
  as in use.

**Alternatives.** Keep labour as a resource and add a person picker beside it (two sources of
truth for the same work). A person ↔ station link without roles (every new station means editing
every person). Several roles per person (not asked for; a role per person keeps the pick list
honest). Modelling individual machines so that "one machine at a time" is a separate check: a
machine resource is a type (for example the SLM printer), and the station's capacity already
stands for how many can run at once.

**Consequences.** The planned-vs-actual labour hours on the Complete dialog are gone; time worked
is the gap between the STARTED and COMPLETED events. Who did each step is now on the order's
timeline and in the dashboard feed ("Started CNC Finishing — Anan"). The signed-in user who pressed
Start is still the event's actor, so the record shows both who did the work and who recorded it.
Old labour hour movements are deleted by the migration.

**When we'd revisit.** Shifts or rosters (free also depends on who is on shift), skill levels,
labour cost, or machines tracked as individual units (done in ADR-34).

## ADR-33 Two users at once: immediate transactions and versioned master data

**Context.** Orders, product definitions and receipts already refused a stale write (a version or
revision). Master data did not: two people editing the same station, material or user both saw
"Saved", and the second silently undid the first (ADR-24 accepted this before there were users).
A test with four processes on one database file showed a second problem: 356 of 600 commands
failed with `SQLITE_BUSY` or `SQLITE_BUSY_SNAPSHOT`, because transactions began deferred and the
connection did not wait for a lock. Full review: `docs/CONCURRENCY.md`.

**Decision.**
- **Commands begin `IMMEDIATE`** and connections wait up to 5 s for the lock (`busy_timeout`).
  What a command checks (version, capacity, stock, who is free) is still true when it writes.
- **Master data carries a version** (units, conversions, materials and machines, stations, product
  header, labour roles, people, users). Edit dialogs send the version they were opened on; a stale
  or deleted record is refused, the dialog closes with "… was changed by someone else since you
  opened it — refreshed. Open it again to see the latest." and the page re-reads. Server actions
  refuse an edit without a version; internal callers (reordering, the seed) may omit it.
- **Station reorder** is one transaction. **One current hold per lot** is also a partial unique
  index. **Sign-in** re-reads the user inside its transaction, so a password reset or
  deactivation that commits while the password is being checked wins.
- **A multi-process race test** (`tests/integration/races.test.ts`) stays in the suite: it fails
  if any collision throws or breaks an invariant.

**Alternatives.** Last-write-wins with an audit log (the overwrite still happens; the log only
explains it). Merging non-overlapping field changes (more code, and surprising when it guesses
wrong). Pessimistic locks while a dialog is open (stale locks when a tab is closed). `EXCLUSIVE`
transactions (also blocks readers in rollback mode; in WAL `IMMEDIATE` is enough).

**Consequences.** The second editor has to reopen and redo their change; for master data this is
rare and better than a silent loss. Reordering stations bumps their versions, so an edit dialog
open during a reorder is refused once. Writers queue behind each other, which SQLite did anyway.

**When we'd revisit.** Several instances under real load (Postgres, row locks), or users who need
to see who changed a record and when (an audit log of master-data edits).

## ADR-34 Machines are units at a station; capacity is machines, labour, a number or no limit

**Context.** Machines were only types (SLM printer, CNC machine) that product steps book hours on,
and a station's capacity was a typed number standing in for how many machines it had. The request:
a machine with a name, an ID and a station; capacity chosen as the number of machines, the number
of labour, a typed number, or no limit; a checkbox per machine in the station dialog; and Start
naming the machine, so one machine runs one step at a time.

**Decision.**
- **A machine is a unit with a type** (decided with the user). `catalog.machines`: ID (code),
  name, type (a MACHINE resource), station (or none, for a spare), active, version. Product steps
  keep booking hours on the type, and Complete keeps recording actual hours, so products, the BOM
  and SOP editor and stock are unchanged.
- **Capacity mode on the station**: `MACHINES` (active machines at the station), `LABOUR` (active
  people whose active role works there, busy or not), `FIXED` (the typed number, 1–20) or
  `UNLIMITED`. Production computes it (`capacityOf`), because it is the only module that sees
  both catalog and workforce; the board, dashboard, bottleneck and Start all use it. A station with
  no limit is never at capacity and never the bottleneck.
- **Start takes a machine** when the step books machine hours (decided with the user): an active
  machine at that station, of a type the step books, not running another step. One per step, even
  if a step books two types (my call). Checked in the transaction; a partial unique index on
  `orders.machine_id` is the backstop (`MACHINE_UNAVAILABLE`). Cleared on complete, fail and
  cancel. The STARTED event records the machine's id, ID and name; the timeline and the device
  history record show it.
- **The station dialog assigns machines.** One checkbox per machine it shows; ticking moves the
  machine here, unticking leaves it at no station. Only the machines the dialog showed are
  touched, so one added elsewhere after it opened stays put. A machine running a step cannot be
  moved, retyped or archived; one that ran a step is archived, not deleted; a station with
  machines is not deleted.
- **Migration 0010** creates one machine per unit of capacity for each machine type a station's
  steps book (`CNC-01`, `CNC-02` …) and sets `MACHINES` where a station books exactly one type, so
  every station's capacity is the same number as before. Orders in progress keep going with no
  machine named.

**Alternatives.** Machines replace types, so steps book hours on the station's machines (rewrites
every product, the editor and the migration of routes; the user chose units with a type). Units
without a Start pick (capacity only; does not stop one machine running two steps). Several
machines per step, one per type (no step in the demo needs it; more UI). Counting only free
people for "Number of labour" (the limit would move while people work, which is what it limits).

**Consequences.** Start needs a machine registered at the station for any step that books machine
hours: a station with none says so in the dialog. Setting a station to *Number of machines* with
no machines gives it capacity 0, and Start says to add one.

**When we'd revisit.** Machine maintenance and downtime (a machine out of service without being
archived), calibration due dates (ISO 13485 §7.6), or steps that need two machines at once.

## ADR-35 Expiry dates: lots used by expiry first, expired lots blocked, devices get a date on finishing

**Context.** Implant powder and sterile packaging expire, and so does a finished device. Lots were
used oldest first (ADR-26) with no dates. The request: a *has expiry date* checkbox on materials
and products, an expiry date on purchased items, items used by expiry date first, and a product
shelf life in its definition, so an order finished on 29 Nov 2026 with 6 months expires on
29 May 2027.

**Decision.**
- **Materials** have `has_expiry`. Each lot's date lives in `lot_expiries` (material, lot,
  date), written when a receipt is posted. A line of such a material needs a lot and a date to
  post (a draft may lack them, so the Receive stock shortcut still works); the date may not be
  before the date received; a later delivery of the same lot must carry the same date.
- **Use by expiry first (FEFO).** Consumption takes lots with a date, earliest first, then lots
  without one, oldest first. **Expired lots are blocked** (decided with the user): like a held lot
  (ADR-27) their stock is on hand but not available, so Start, Create order and Complete see the
  shortfall. A lot is usable through the end of its date, in the server's local time (as for due
  dates); expiry is judged against the clock, so a lot that expires overnight is blocked in the
  morning without any job running.
- **Products** have a shelf life, number plus days, months or years (decided with the user), as
  part of the revisioned definition. An order copies it at creation like the route; finishing sets
  `orders.expires_on` = finish date + shelf life. Months and years keep the day and clamp to the
  month's end (31 Aug + 6 months = 28 Feb). The date shows on the order page, the device history
  record, the orders list and the FINISHED event.
- **Lists sort by expiry**: the Lots page and a material's lots go soonest expiry first.

**Alternatives.** Warn on expired lots but still use them (the user chose to block). Store the
date on each ledger row (a lot would have as many dates as deliveries). A nightly job that moves
expired stock to a quarantine status (state that can go stale; computing from the clock cannot).
Months only for shelf life (the user chose a unit).

**Consequences.** Stock and lot pages depend on the date: the same data shows less available
tomorrow. Tests that seed fixed dates pin the clock. Unticking *has expiry date* keeps the dates
already recorded, and they still block.

**When we'd revisit.** Operators choosing a lot by hand, expiry warnings ahead of the date (for
example 30 days), shelf life that depends on storage conditions, or UDI labels that print the date.

## ADR-36 Customers on orders; every finished device carries a serial or lot number

**Context.** Orders had a free-text case reference but no customer, and finished devices had no
number of their own, so a device in a hospital could not be traced back to how it was made. The
request: customers maintained in Setup and chosen on each order, and a serial or lot on every
product to trace back.

**Decision.**
- **A `customers` module** (code, name, contact, phone, email, address, active, version) that
  imports no other module; production reads it. Setup → Customers; a customer an order names is
  archived, not deleted.
- **A customer is required** on every new order (decided with the user) and must be active. It is
  fixed once the order exists, like the product. The CREATED event records its code and name; the
  card, order page, orders list, device history record and lot recall show it.
- **Tracking is part of the product definition**: `SERIAL` (one number per unit, the default for
  patient-specific implants) or `LOT` (one number for the order). The order copies it.
- **Numbers are assigned automatically** when the order finishes (decided with the user):
  `SN-<product>-<YYMMDD>-<NN>` or `LOT-<product>-<YYMMDD>-<NN>`, counting per product, kind and
  day, in `device_ids` with a unique index, and on the FINISHED event.
- **Trace** (Operations): a serial, device lot or order code leads to the order, its customer, who
  did each step on which machine (ADR-32, ADR-34), the material lots that went in (ADR-26) and the
  device history record. A material lot's page lists the customers and device numbers it reached,
  which is the recall list.

**Alternatives.** Numbers typed by the operator (an external label system; the user chose
automatic). Customer optional (the user chose required). A free-text customer on the order (no
single list to recall against). Numbers at order creation (cancelled orders would burn numbers).

**Consequences.** Orders made before this have no customer and no numbers. Every test or script
that creates an order names a customer.

**When we'd revisit.** UDI (GS1 device identifier plus production identifiers) on labels, customer
addresses for shipping, or several deliveries per order.

## ADR-37 A simple user app beside the full app

**Context.** The app grew into 14 pages of setup, receipts, lots, trace and users: what a planner
or admin needs, but more than someone on the line does. The brief names four things a user must
be able to do. The user asked for a user interface built around those, separate from the admin
interface (design: `docs/superpowers/specs/2026-11-30-user-interface-design.md`).

**Decision.**
- **A second route group, `(work)`, at `/work`**, with its own layout: a top bar with three tabs
  (Overview, Steps, Orders), **New order** for roles that may create orders, the signed-in user and
  a **Full view** link. Phone first: 44 px touch targets, one column, nothing scrolls sideways.
- **One screen per task in the brief.** Overview: order counts, each step's working/limit and
  waiting, materials available and used today, machines running and machine time today, who is
  working on which order. Steps: every station (or one, `?step=CODE`) with the same cards, Start
  and Complete as the board. Orders: search and status tabs. Order: where it is and the one action
  it needs, progress, used vs plan with what the current step will use, and its history.
- **No second copy of the rules.** Every button opens the existing Start/Complete/New order
  dialogs and calls the existing server actions, so roles, capacity, machines, expiry, version
  locks and history are identical in both apps. The board card only gained an `href` prop.
- **Each role lands on its app.** After sign-in with no `?next=`, Operator and QA open `/work`,
  Admin and Planner the full app (`homeFor` in `src/lib/home.ts`). An explicit `?next=` still
  wins. Both apps link to each other.

**Alternatives.** A separate Next.js app (a second auth, build and deploy for no gain). Responsive
role-based variants of the existing pages (every page would carry two layouts). A customer portal
or a single-station kiosk (offered; the user chose the simple app).

**Consequences.** Two layouts to keep in step: a new action must be offered in both where it
belongs. Setup, receipts, lots, trace and users stay in the full app only.

**When we'd revisit.** A kiosk mode pinned to one station, offline use on the shop floor, or
barcode scanning of order and lot labels.

## ADR-38 Customer sign-up, sign-in and portal

**Context.** The user asked for customer sign-up and sign-in, and for customers to "do like in
the pdf": the brief's four abilities. Until now only staff could sign in, and customers were
records staff kept (ADR-36). Design: `docs/superpowers/specs/2026-11-30-customer-portal-design.md`.

**Decision.**
- **A `CUSTOMER` role outside the staff roles**, on the same `users` table with a `customer_id`
  (null for staff). It is granted only `portal.order`. Staff permissions, the staff layouts
  (`requireStaff`) and the lot CSV refuse it; the portal (`requireCustomer`) refuses staff.
- **Open sign-up** at `/signup`: organisation, name, email, phone, username, password. One
  transaction creates the customer (code from the initials, `-2` when taken) and its account, so a
  taken username leaves nothing behind; then it signs in. Sign-up can only create `CUSTOMER`.
- **The portal (`/portal`) is the brief for one organisation**: *create orders* (product, quantity,
  needed-by date, case ref; normal priority; straight onto the line), *orders at each step*
  (every step with their orders there, waiting or in progress), *resource consumption* (per order,
  used so far against the plan for the whole route), *overview* (counts and all their orders, with
  serial or lot numbers when finished). *Advancing* orders stays with staff: customers do not run
  the line.
- **Isolation by the session.** The customer id comes from the session, never a form; every page
  filters by it; another customer's order code gives the same 404 as an unknown one. Customers do
  not see staff names, stock levels or shortages (a short order is created and flagged for the
  planner).
- **Staff side.** Customer orders appear like any other, created by the contact's name. The Users
  page lists customer accounts as "Customer · organisation" with Deactivate and Delete, no Edit.
- **Demo.** `customer` / `demo` (Dr. Mali, Lakeside Medical Centre). Reset demo data replaces all
  customers, so it removes customer accounts and recreates the demo one.

**Alternatives.** Staff approval of each sign-up, or invite codes (safer; the user asked not to be
asked, so the prototype takes the simplest flow and records the gap in `docs/SECURITY.md`). Order
*requests* a planner accepts (one more state on orders). A separate customer identity store (two
sign-in systems for one prototype).

**Consequences.** Anyone can create a customer and place orders. Customer orders count in staff
KPIs at once. A customer account is tied to one customer for life.

**When we'd revisit.** Before any real customer uses it: approval or invites, email verification,
rate limits, several contacts per customer with their own accounts, and order requests instead of
direct orders.

## ADR-39 No sign-in lockout

**Context.** ADR-31 locked a username for the rest of a 15-minute window after 5 failed sign-ins.
In the demo that locked the admin out ("Too many failed sign-ins. Try again in 14 minutes"), and
the user asked for it to go.

**Decision.** Remove the lockout from sign-in and from the change-password form. Keep the rest of
ADR-31's sign-in hardening: one message and one scrypt for every failure, and a security log line
for each failed attempt with its reason.

**Consequences.** Password guessing is limited only by scrypt's cost per attempt. This is an open
OWASP A07 gap, listed in `docs/SECURITY.md`.

**When we'd revisit.** Before any deployment outside a demo: rate limits at the proxy, or the
lockout back with an admin unlock.

## ADR-40 The customer portal uses the first app's layout

**Context.** The portal (ADR-38) first had its own phone-style layout with top tabs. The user
asked for customers to use "our first UI": the original app from 26 Nov, with the sidebar,
Dashboard, Production board and Orders.

**Decision.** The portal keeps its routes and rules (ADR-38) but takes the first app's shell and
pages: a sidebar with **New order** and *My orders* → Dashboard (`/portal`), Production board
(`/portal/board`), Orders (`/portal/orders`); the order page and New order form stay. Each page
shows only the customer's orders. The board card reuses the staff card with `customerView`, which
hides the worker, machine, customer line and stock warning, and it has no buttons (customers hold
no step permission). The dashboard's chart is the staff WIP chart with `showCapacity={false}`, and
its activity list leaves out who did each step. The sidebar nav takes its own link groups and
lights the longest matching link.

**Consequences.** Customers and staff share one look and the same components, so a change to the
board card or chart shows in both; the `customerView` and `showCapacity` switches mark what
customers must not see.

## ADR-41 One customer order, several items

**Context.** The user asked that one order from a customer can hold more than one item. An order
here is one product moving through that product's route (ADR-25); the board, steps, reservations,
history, serial numbers and traceability are all per order.

**Decision.**
- **A customer order (`CO-####`, table `customer_orders`) groups production orders.** Placing one
  creates the customer order and one production order (`ORD-####`) per item, in one transaction,
  so a bad item leaves nothing behind. Each item keeps its own route, quantity, steps, serial or
  lot, and history, exactly as before; `orders` gains `customer_order_id` and `item_no`.
- **Items share** the customer, case reference and needed-by date. A product appears once per
  order (change its quantity instead); 1 to 20 items. Errors name the row (`items.<i>.<field>`).
- **Status follows the items:** active while any item is active, cancelled when every item was,
  otherwise completed.
- **Portal:** New order has item rows (Add item, Remove). Orders lists one row per customer order
  with its items and where each is; `/portal/orders/CO-…` shows every item's progress and the
  resources of all items; an item page says "Item 2 of 3 in order CO-…".
- **Staff** see ordinary production orders on the board and lists; the order page says which
  customer order an item belongs to, and searching `CO-…` finds its items.

**Alternatives.** Several products inside one production order (every step, reservation, event
and serial would need a per-item dimension: a rewrite of the core for one form). Several
products on one route (products have different routes, e.g. the knee guide skips CNC).

**Consequences.** Staff New order still makes a single order without a customer order. Items of
one customer order can finish on different days; the customer order is done when all are.

## ADR-42 The customer portal answers "is it on time, and where is it?" first

**Context.** The user asked for research on the best UX/UI for customers, keeping every ability
the brief asks for. Order-tracking research (Baymard) ranks tracking open orders as the most used
self-service feature, and its key details as status, expected date and the stages so far;
implant-case portals (Stryker iD, restor3d, Paragon 28 SMART28, MedCAD) track by case and stage;
B2B portal guidance adds easy reordering. Notes and sources: `docs/RESEARCH.md`.

**Decision.**
- **On-time status instead of "Active".** Every customer order and item shows *On track*,
  *At risk*, *Late*, *Finished* or *Cancelled* (`src/lib/order-health.ts`), from the same late and
  at-risk rules staff see; a customer order takes its worst unfinished item. Words first; colour
  and icon only reinforce them.
- **The dashboard leads with the orders.** Under the key figures, *Your active orders* shows a
  card per order, most urgent first: the case (or what was ordered), its status, needed-by date,
  and for each item a step bar and "Waiting for Design Review · step 1 of 7". The by-step chart
  keeps only steps holding their orders and links to the production board for every step.
- **Cases, not codes.** Titles and activity lines name the case and product, since a clinic knows
  its case reference, not `ORD-0016`; codes stay as secondary text.
- **Where it is, at the top of an order.** The item page opens with the step, "Step 4 of 7" and a
  step bar above the detailed progress, resources and history.
- **Order again.** On any of their orders, *Order again* opens New order with the same items
  (products no longer offered are left out and said so); the date and case are chosen again.
  Someone else's order code gives an empty form.

**Kept.** Everything the brief asks for is still there: create orders (New order, Order again),
orders at each step (production board, by-step chart), resource consumption (order pages), and an
overview of all orders (dashboard, Orders list).

**Not built, and why.** *An expected finish date*: the app has no step durations or queue model,
so a date would be a guess; the at-risk rule is the honest signal it has. *Notifications*: no email
or messaging in a local prototype. *Design approval by the surgeon*, the central step in implant
portals: it changes the process (a customer gate on a step), so it was left for the client; the
user then asked for it, see ADR-43.

## ADR-43 The surgeon approves the design before manufacture

**Context.** The user asked to see design approval by the surgeon, which ADR-42 left out because it
changes the process. In implant-case portals (Stryker iD, Paragon 28 SMART28, restor3d) and the
patent literature, the surgeon's approval of the design is the step before manufacture.

**Decision.**
- **A station setting, "Customer approves after this step"** (`stations.needs_approval`), on
  Design Review in the demo data. Like the inspection flag it is copied onto each order's route
  when the order is created, so changing the station later does not change orders already made.
- **Complete holds the order.** Completing such a step records the work and its consumption as
  usual, then leaves the order at that step in a third stage, `APPROVAL`, instead of moving on. It
  takes no station slot and cannot be started. Orders with no customer, and a flagged last step,
  move on as before.
- **Approve** moves the order to its next step, waiting. **Ask for changes** needs a reason and
  sends it back to the same step, waiting, counted as rework; done again, it asks again. Cancel
  still works while held. Each is one command in one transaction with the version check.
- **Who answers.** The customer, in the portal, on their own orders only (new permission
  `portal.approve`; another customer's code is refused like a missing one). Staff with order rights
  (planner, admin) can record an answer that came by email or phone; approving needs a note saying
  how, and the timeline says "(recorded by staff)".
- **Where it shows.** Portal: a "Needs your approval" box first on the dashboard, a *Needs your
  approval* status that outranks Late, and an approval panel on the item and customer-order pages.
  Staff: an "Awaiting approval" list in the board column, "Waiting for customer approval" on the
  card (no buttons), and the panel on the order page in both apps.
- **Events** `APPROVAL_REQUESTED`, `APPROVED` and `CHANGES_REQUESTED` keep the decision, its note or
  reason, and who recorded it on the order's timeline and device history record.

**Alternatives.** A separate "Customer approval" station (it would need capacity, people and a
Start, and would show on every route). An approval flag on the product's SOP operation (finer, but
every product would need editing; the station is where the rule lives today).

**Consequences.** Migration 0015 adds the flag, sets it on the DESIGN station and on Design Review
operations already copied, so in an existing database orders reaching the end of Design Review
start asking. The seed approves each order an hour after its design, as its customer, and leaves
ORD-0014 (Lakeside, the demo customer) waiting. The prototype has no design file to look at; a real
portal would attach the design (PDF or 3D model) to the approval.

## ADR-44 Customers sign in with Google

**Context.** The user asked for Google sign-in for customers. Surgeons and hospital buyers already
have a Google (Workspace) account; one less password lowers the bar to the portal (ADR-38).

**Decision.**
- **OpenID Connect authorization-code flow with PKCE, written out** (`src/lib/google-oauth.ts`, two
  route handlers under `/auth/google`), not a library: it is three small steps, and the code shows
  each check. `state` (CSRF), `nonce` (replay) and the PKCE verifier wait in a 10-minute httpOnly
  cookie scoped to `/auth/google`. The code is exchanged server to server with the client secret.
  The ID token comes straight from Google's token endpoint over TLS, so (OpenID Connect Core
  3.1.3.7) its signature is not checked; issuer, audience, expiry, nonce and `email_verified` are.
- **The Google account is the `sub`, not the email** (`users.google_sub`, unique). Emails change and
  are reused; `sub` never is.
- **No linking by email.** Sign-up (ADR-38) does not verify email, so anyone could have made an
  account with a surgeon's address; linking Google to it by email would hand the surgeon's Google
  sign-in to that account. A Google account is linked only (a) when it signs up, or (b) when a
  signed-in customer presses **Connect Google sign-in** in the portal.
- **First time with Google:** the callback keeps who Google said it is for 15 minutes
  (`google_sign_ups`, the browser holds the token, the table its SHA-256) and asks only for the
  hospital, name and phone. The email is Google's verified one; the username comes from it; the
  account has no usable password and signs in with Google.
- **Customers only.** Staff keep username and password; `linkGoogle` refuses staff; a linked account
  is always `CUSTOMER`. A deactivated account is refused and logged.
- **Off until configured.** No button shows without `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
  `APP_URL` fixes the redirect URI behind a proxy. `GOOGLE_AUTH_URL` and `GOOGLE_TOKEN_URL` point the
  e2e run at a stand-in Google (`tests/e2e/support/fake-google.mjs`), so the full round trip is tested
  offline.

**Alternatives.** Auth.js / NextAuth (another session system beside ADR-30's, for one provider).
Google Identity Services' one-tap button (loads Google's script: the CSP would need widening).
Linking by verified email (the takeover above).

**Consequences.** One outbound request (to Google's token endpoint), so SSRF is now in scope; its
URL comes from configuration only. A Google-only account cannot use **Change password** (it has no
password to give); it has nothing to change. The demo needs a Google OAuth client to show the
button; the README says how.

**When we'd revisit.** More providers (Microsoft for hospitals on Entra ID): a small provider table.
Verifying the token's signature against Google's keys if the token ever came through the browser.

## ADR-45 Slow down repeated sign-in failures, never lock out

**Context.** ADR-39 removed ADR-31's lockout (5 failures locked a username for 15 minutes) because
it locked the admin out of the demo. That left password guessing unlimited (OWASP A07), which the
code review of 1 Dec flagged, now that open sign-up (ADR-38) and Google sign-in (ADR-44) bring the
sign-in page to more people. A second review then showed that a plain per-username cooldown is a
lockout by another name: an attacker who guesses once every 5 seconds keeps it running forever.

**Decision.**
- **Cooldown.** After 5 failed sign-ins for a username within 15 minutes, each next attempt must
  come at least 5 seconds after the latest failure; earlier ones are refused with "Too many failed
  sign-ins. Wait N seconds" without checking the password. Counted from the security log (indexed
  on type, actor, time); per typed username, so unknown names behave the same.
- **Known devices skip it** (OWASP's "device cookies"). A successful sign-in gives the browser a
  random 1-year `device` cookie (HttpOnly; only its SHA-256 is stored, in `known_devices`). That
  browser, for that user, is not slowed, so the attacker slows only themselves. A known device whose
  user then has 5 failures in 15 minutes and fails again loses its pass, so a stolen device cookie
  is not unlimited guesses.
- **Change password has no cooldown**: the real user is signed in and must be able to change it
  while under attack. Instead, 5 wrong current passwords in 15 minutes end that session, so a stolen
  session cannot be used to guess the password.
- **Logging stays bounded:** a throttled attempt is logged at most once a minute per username.

**Alternatives.** The old lockout (what ADR-39 removed). Only a cooldown (the second review's
denial of service). Per-IP limits (belong at the proxy; the app sees the proxy's address). An
exponential delay (better against a patient attacker, but a mistyping user on a new browser could
wait long).

**Consequences.** Guessing is capped at about 720 tries an hour per username, still too many for a
weak password: the 8-character minimum and, before production, rate limits at the proxy matter. A
real user on a new browser during an attack waits up to 5 seconds; on their usual browser, never.

## ADR-46 Customer approval is off in the demo

**Context.** Read again, the brief's "user" is the manufacturer's staff: they create orders, move
them through the steps and watch materials, machine time and labour. A customer has no part in
that. Making the surgeon approve every design (ADR-43) put a customer action in the middle of the
staff flow: every new order stopped after Design Review until someone approved it, which is not
in the brief and slows the demo.

**Decision.** No station asks for customer approval in the demo data, so finishing Design Review
moves an order straight to its next step, and ORD-0014 is in Design Review instead of waiting for
Dr. Mali. The feature itself stays (ADR-43): **Customer approves after this step** on a station
turns it on for orders created from then on, and the portal and board show the hold only when an
order has one.

**Alternatives.** Remove the feature, its stage, panel, actions and columns (simpler code, but about
60 files a day before the deadline, and it is a real step in implant manufacture). Keep it on (the
customer stays in the middle of the staff flow).

**Consequences.** The tests that relied on the seeded hold turn the setting on first (e2e
`turnOnApproval`) or hold ORD-0014 themselves (integration). An existing database keeps its flag
until **Reset demo data**.

## ADR-47 Products made of products: sub-orders, serial/lot items and locations

**Context.** The user asked for products made of other products ("A = 2 B + 5 C, B = 3 D + E"),
building only what stock does not cover ("5 A with 4 B in stock builds 6 B, not 10"), separate
child orders that carry the main order's id, a different prefix, hidden from the order list by
default, staff orders with several products, "has serial" and "has lot" on every item, and a
current location for each item: `Stock`, `<Station> - <Machine>` or `Finished Good Stock`.

**Decision.**
- **A product is also a stock item.** Every product gets an inventory resource of kind `PRODUCT`
  (its code and name, counted in pieces), made and kept in step with the product. A BOM may list
  products next to materials, in whole units; a product that is, or is made of, the product being
  defined is refused (a loop). Reusing the resource keeps reservations, lots, FIFO, holds and the
  ledger for components with no new machinery.
- **Explosion with netting at creation.** For each component line, the order takes what is
  available (on hand − reserved − held − expired) and reserves it at once, so a second order cannot
  count the same stock; a sub-order builds the rest, exploded the same way down the tree. The
  material-shortage question covers every order the tree would make. One transaction: a refusal
  anywhere leaves nothing behind.
- **Sub-orders are real orders.** `SUB-0001` (own sequence), `parent_order_id` and
  `parent_operation_id` (the step that uses them). Same customer, case, priority and due date; no
  customer approval (ADR-43); never shown in the customer portal; on the board like any order. The
  order list hides them unless "Show sub-orders" is ticked; the dashboard's counts leave them out.
- **The parent waits for its parts.** Starting the step that uses components is refused
  (`PARTS_NOT_READY`) while a sub-order for it is active; the board's Start says which. A finished
  sub-order's units go into stock (with its lot and serials) and are reserved for its parent at
  once. Cancelling a parent cancels its unfinished sub-orders and releases everything reserved for
  it; a sub-order cannot be cancelled alone while its parent is active. After a rework the step
  takes its components from stock again.
- **Has lot / has serial** replace the product's single SERIAL/LOT choice (ADR-36) and apply to
  materials too. A receipt line needs a lot when the item has lot numbers (always with an expiry
  date), and one serial per unit, in a counted unit, when it has serials. A finished order gets a
  lot number and/or one serial per unit.
- **Locations.** Orders store `location`: `Stock` when made, `<Station> - <Machine>` (the station
  alone when no machine) when a step starts, kept until the next starts, then `Stock` for a
  finished sub-order or `Finished Good Stock` for a finished order; a sub-order whose output a step
  used becomes `Used in <order>`. Serial-numbered units are moved one by one: Start takes them from
  Stock to the step's location, oldest first (the material transfer), Complete marks them used and
  books their lots in the ledger, Cancel puts them back. A material's page shows how much is in
  Stock and how much each step in progress has taken to its station.
- **Staff orders with several products** make a customer order `CO-…` with one order per product,
  as the portal does (ADR-41), with one priority and one shortage question for all.

**Alternatives.** Sub-assemblies as extra operations on the parent's route (no separate stock, no
netting, no reuse across orders). A separate component-stock table (duplicates reservations, lots
and holds). Reserving components at Start instead of creation (two orders could net the same
stock). Netting finished goods against new customer orders (patient-specific devices are not
interchangeable). Booking lot transfers to stations in the ledger (the reservation already says
what a step has taken; only serial units are moved one by one).

**Consequences.** Migrations 0018 to 0020: the new columns and table, a stock item for every
existing product, products' and orders' SERIAL/LOT copied into the two flags, every existing
material marked as having lot numbers, locations filled from each order's last Start, and receipt
serials. The demo adds a spinal fixation kit (2 rods + 4 screws, packed and sterilised), 6 screws
counted into stock at opening, and ORD-0015 for 2 kits with SUB-0001 (4 rods) and SUB-0002 (2
screws). A sub-order's due date is its parent's, so it shows late with it; scheduling it earlier
is left out.

## ADR-48 Receipts make up lot and serial numbers left blank

**Context.** ADR-47 made a lot (and, for serial-numbered items, one serial per unit) mandatory on
every receipt of an item that has them. Typing them for every delivery is slow, and a counted
delivery of 50 pieces would need 50 serials typed by hand.

**Decision.** When a receipt is posted, a blank lot on an item that needs one (lot numbers, an
expiry date, or "hold for incoming inspection") becomes `LOT-<item code>-<yymmdd>-<nn>`, and blank
serial numbers become `SN-<item code>-<yymmdd>-<nnn>`, one per unit in the item's stock unit. The
date is the date received; the number is the next one free for that item and day, counting the
ledger and earlier lines of the same receipt. They are made up on posting, not when typing, so two
drafts never claim the same number, and they are written back to the receipt line. A lot or
serials typed in (the supplier's own, printed on the package) are kept as given. The receipt
editor shows the expiry date as its own date column, and "Stock quantity" is now "Adds to stock":
the line's quantity converted to the unit the item is kept in (2 boxes of 10 kits adds 20 kits).

**Rejected.** Generating on the page as soon as a line is added (two people's drafts would collide,
and the number would change if the date received changed). Making the fields read-only (a
supplier's lot is the better trace back to the supplier, ISO 13485 §7.5.9).

**Consequences.** The "give it a lot" refusals on posting are gone. Partly typed serials (fewer
than the quantity) are still refused rather than topped up, so a short list is caught, not padded.

## ADR-49 A customer order is the order; its items are its sub-orders

**Context.** A customer order (`CO-…`, ADR-41) of several products made one production order per
product, and staff saw only those: CO-0007 showed as ORD-0042 and ORD-0043 side by side. But the
customer ordered one thing, and it ships only when every item is finished.

**Decision.** On the staff side a customer order is one order. The Orders list shows it as one row:
its products, how many items are finished, and **Ready to ship** once every item not cancelled is
finished (its status follows its items, as in the portal). Its item orders are its sub-orders:
listed under it only with **Show sub-orders**, marked "for CO-…". `/orders/CO-…` shows its items,
each with its step, location and status. The status filter applies to the customer order's own
status; the other filters and search find it through any of its items. Item orders keep their
`ORD-` codes and stay on the board, where the work is done; their cards say which customer order
they belong to.

**Rejected.** Making the customer order a row of `orders` with its own route (an order with no
product or steps breaks every rule that assumes one). Renaming items to `SUB-` (SUB- means a part
made for another order, ADR-47; an item is something the customer ordered, with its own
traceability record).

**Consequences.** Dashboard counts and KPIs still count item orders, since they measure production.
There is no Ship action yet: "Ready to ship" is where shipping would start.

## ADR-50 Shipping a customer order

**Context.** ADR-49 shows a customer order as **Ready to ship** once every item is finished, but
nothing recorded that it left: the items stayed in Finished Good Stock for ever, and the customer
could not tell finished from on its way.

**Decision.** A **Ship** button on a ready customer order (planners and admins, `orders.manage`)
asks for an optional shipping reference (courier and tracking number) and records when, by whom
and that reference on the customer order. Its finished items move from Finished Good Stock to
**Shipped**, and each item's history gets a SHIPPED event, so the device history record ends with
the shipment. Items that were cancelled are left out. Shipping is refused before every item is
finished, when every item was cancelled, and a second time (the update only applies while
`shipped_at` is empty, so two people pressing Ship together ship it once). The portal shows the
order as **Shipped** with the date and reference.

**Rejected.** A shipment entity with several parcels and partial shipments (one patient case ships
together; partial shipping is a later step). Shipping single orders not in a customer order (staff
orders without one have no customer to ship to in this demo).

**Consequences.** Migration 0021 adds `shipped_at`, `shipped_by` and `ship_ref` to
`customer_orders`. Shipping cannot be undone in the app.

## ADR-51 A choice of demo data sets

**Context.** There was one demo data set: titanium cranio-maxillofacial and orthopaedic implants.
Showing the tracker to someone from another device line meant explaining products they do not
make, and the seed had no customer order that was shipped or ready to ship (ADR-49, ADR-50).

**Decision.** Reset demo data asks which data set to load. A registry (`src/seed/datasets.ts`,
names and descriptions in `src/seed/dataset-options.ts`) holds **classic** (the original data,
unchanged and still the default) and **dental**: a dental implant and restoration lab with its own
units, materials, stations, machines, people, customers and 18 orders. Its fixtures are
Swiss-turned and lot-tracked; abutments, zirconia crowns and bridges are serial-tracked; a guide
order was cancelled while printing; a crown failed QC and was milled again; a bridge is late, two
orders are at risk and one is short of zirconia (a draft receipt waits to be posted); a kit order
made sub-orders for cover screws and healing abutments; and of its three customer orders one has
shipped, one is ready to ship and one has one item finished. Both data sets are replayed by the
same seed through the module commands, so the ledger, events and device history are consistent.
`resetDemoAction(dataset)` still needs `demo.reset`, then refuses a key that is not in the
registry. `SEED_DATASET` picks the data set for seeding on start (default classic; an unknown
value logs a warning and uses classic). The demo customer account belongs to each data set's own
demo customer (Lakeside Medical Centre in classic, Bangna Dental Clinic in dental).

**Rejected.** Editing the classic data into the new line (tests and the walkthrough depend on its
exact codes). Uploading a data set as JSON (a seed has to replay commands in a valid order; a
bad file would fail halfway, and validating it is a feature of its own). Keeping both data sets
in the database at once (codes such as `ORD-0001` would clash; one factory at a time).

**Consequences.** Both data sets share the one seed engine, so a change to a command's rules is
checked against both by the seed tests. Reset replaces everything, whichever data set was loaded
before; there is no record of which data set is in the database beyond its contents.

## ADR-52 Stay on SQLite for the submission; PostgreSQL is the next step

**Context.** Moving to PostgreSQL was weighed again before the deadline (ADR-2 chose SQLite).
The cost was measured, not guessed: about 350 query calls across 24 files run synchronously
through `better-sqlite3`, and every command's transaction relies on that (ADR-2, R9). Drizzle's
PostgreSQL drivers are asynchronous, so the move means making every service, action and page
that touches the database async, regenerating the 22 migrations as `pgTable` schema, moving the
672 Vitest tests off a fresh in-memory database each, and giving Docker and Fly a database server.
Estimate: two to three days.

**Decision.** Keep SQLite for this prototype. The schema is in Drizzle and the queries use its
builder rather than SQLite-only SQL (no `julianday`, `strftime` or `datetime`), so the move stays
mechanical when it is needed.

**When to move.** More than one site or app instance, many users writing at once, or a
requirement for managed backups and point-in-time recovery. Then: PostgreSQL with Drizzle's
`node-postgres` driver, `SELECT … FOR UPDATE` (or serializable transactions) in place of the
single-writer guarantee for capacity and stock checks, and PGlite or a test container for the
test suite.

**Rejected.** Migrating now (two to three days, against a same-day deadline, for no gain at one
site). Supporting both databases at once (two schemas and two sets of migrations to keep in step).

**Consequences.** The submission still starts with one command and no configuration. Scaling
past one writer is a known, costed change rather than a surprise.

## ADR-53 Change demo data: four data sets and three workspaces kept in their own files

**Context.** An interviewer trying the app wants two things the single reset did not give: more
than one ready-made factory to compare, and a blank factory to set up their own way without
losing it the next time someone loads demo data. ADR-51 rejected keeping several data sets in one
database (codes such as `ORD-0001` would clash).

**Decision.** **Reset demo data** becomes **Change demo data** (admin only). It offers:
- **Four demo data sets**, loaded into the demo database and replacing what it held: classic,
  dental, **joints** (hip stems, cups and knee components; a total knee kit with sub-orders for
  tibial trays) and **guides** (patient-specific guides SLS-printed in PA12, colour anatomical
  models; one printer per material). The loaded set is recorded in `app_meta`, so the dialog
  shows which one is open.
- **Three workspaces**, each its own SQLite file beside the demo one (`app.db` →
  `app-workspace-1.db` …). A workspace starts with only the standard units and the staff
  accounts, keeps its data when you switch away, and can be emptied from the dialog.

The open database is remembered in `<demo file>.open` and read by `getDb()`; every module keeps
calling `getDb()` and is unchanged. Sign-in sessions live in each database, so switching opens a
session for the same username (else `admin`) in the target and sets the cookie: the admin stays
signed in. Workspaces are migrated at start-up and on first open. A start with
`SEED_MODE=always` opens the demo data again. In-memory databases (tests) have no workspaces.

**Alternatives.** A `workspace_id` column on every table (touches every query and index for a
demo feature). Copying files to save and restore a slot (a copy of a WAL database mid-write can
be inconsistent; separate files that are never copied avoid that). Workspaces per user (the
interviewer is one person; per-user databases would need a database per session).

**Consequences.** Switching changes what everyone on the instance sees, and other browsers'
sessions belong to the database they signed in to, so they are signed out until they sign in
again. Users created in one database do not exist in the others. Each workspace file needs the
same persistent volume as the demo database (on Fly, `/data`).

**When we'd revisit.** Several people demoing at once (then a database per session or a
`tenant_id`), or workspaces worth keeping beyond a demo (then they are tenants, with proper
backups).

## ADR-54 Trace a customer order down to its items and their sub-orders

**Context.** Trace (ADR-36) took a serial, a lot or an order code. A customer order (ADR-49) is
the order the customer placed, but tracing `CO-0001` found nothing, and an order made of
products (ADR-47) did not show the sub-orders that made its parts.

**Decision.** `traceOrders(db, query, now)` returns the customer order when the query is its code,
and a tree of orders: each item (or the order found by code, serial or lot) with the sub-orders
that made its parts, nested as deep as they go. The Trace page shows a summary of the customer
order (customer, case, due date, items, finished, shipped with its reference), then each item's
full trace (who made it on which machine, the material lots), with its sub-orders indented under
it. Each order names where it belongs: "Part of CO-…" or "Makes parts for ORD-…", linking up.

**Alternatives.** Linking from the customer order to each item's trace separately (one recall
question, several page loads). A flat list of every order involved (loses which part went into
which item).

**Consequences.** One search answers "what went into everything we shipped on this customer
order". The tree is built from the order cards already loaded, so it adds no new queries per item.
