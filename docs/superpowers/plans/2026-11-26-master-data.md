# Master data, product routes and receipts: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Manage units, materials, machines, labour, stations and products (with BOM and SOP),
receive stock through purchase receipts, and run orders on a route copied from their product.

**Architecture:** This extends the modular monolith with two new modules, `catalog` (stations,
products, BOM, SOP) and `purchasing` (receipts), and moves the production engine from one global
workflow to each order's copied route. Services are synchronous drizzle transactions through
`runCommand` and return `Result`.

**Tech stack:** unchanged. Next.js 15, React 19, TypeScript strict, better-sqlite3 + Drizzle,
Zod, Tailwind v4 + shadcn base-nova, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-26-master-data-design.md`. The spec is binding, and its
section numbers are cited as §n.

## Global constraints

Every constraint in the base plan's *Global Constraints* still applies
(`docs/superpowers/plans/2026-11-25-manufacturing-tracker.md`): the `Result` pattern,
`runCommand`, `roundQty`, `MAX_QTY`/`MAX_TEXT`, actor normalisation, local timezone, exact copy,
no PDF commits, and one commit per task with the Co-Authored-By line. On top of those:

- **Module dependencies:**
  - `production → catalog, inventory, traceability`;
  - `catalog → inventory`;
  - `purchasing → inventory`.

  `inventory` and `traceability` import no other module. Update `eslint.config.mjs` so each
  module's banned imports are enforced, and import modules only through `@/modules/<m>`.
- **Exact copy:**
  - In use: `<name> is in use — archive it instead.`
  - Stale product: `This product changed — refreshed.`
  - Stale receipt: `This receipt changed — refreshed.`
  - No conversion: `No conversion from <from> to <to> for <material name>`
  - Not orderable: `<product name> cannot be ordered: <reason>`, where the reason is one of
    `it is archived`, `it has no SOP operations` or `station <name> is archived`.
- **Codes:**
  - Non-UOM codes match `^[A-Z0-9-]{2,20}$`, after `trim().toUpperCase()`.
  - UOM codes match `^[A-Za-z0-9³²/.]{1,10}$` and keep their case.
  - Names are 1–80 characters after trimming; descriptions and instructions are at most
    `MAX_TEXT`.
  - Receipt codes are `PR-` followed by 4 digits, zero-padded.
  - A code is fixed after creation; update inputs never take one.
- **Archive and delete semantics:** exactly as in §4.5. Every module exposes an `isInUse` check
  per type, used by `delete`.
- **Stock invariant:** after every integration scenario, `assertStockReconciles` still holds:
  the cached `onHand` and `reserved` equal the sums in the ledger, and reserved ≤ onHand.
- **The `ResourceView.unit` string** keeps meaning the stock UOM code, so UI and copy that
  depend on it don't change.
- **Every task leaves everything green:** `npm run lint`, `npm run typecheck`, `npm test` and
  `npx playwright test`, with existing e2e tests updated wherever a behaviour change requires it.
- **The demo database is disposable.** Migrations may drop and recreate tables. When the schema
  changes, the migration also deletes the seeded marker so that `SEED_MODE=if-empty` reseeds.
- **Docker is still unavailable locally.** Never claim a Docker build passed.

## Review focus

1. **Editing a product while orders are in flight.** The orders keep their copied route and
   recipe; the board and the Complete dialog show the copy. Task 4 adds a test that edits the
   definition, then completes an in-flight order with the old recipe.
2. **Archiving a station that has orders.** The station stays on the board (marked Archived) and
   its orders can finish, but no new product route can pick it. Tests in Tasks 3 and 4.
3. **Unit conversion edge cases on receipts.** Covered by tests in Tasks 1 and 2:
   - the reverse direction of a conversion;
   - a material-specific conversion winning over a global one;
   - a missing conversion rejecting the whole post with no partial stock;
   - rounding through `roundQty`.
4. **Deleting something history points to.** Any reference makes delete return `IN_USE`, with
   no partial delete. Tests per type in Tasks 1 and 3.
5. **Two people editing the same product definition or draft receipt.** The second save gets
   the refreshed message. Tests in Tasks 2 and 3.

---

### Task 1: Inventory master data (UOM, conversions, materials, machines, labour)

**Files:**
- Modify:
  - `src/modules/inventory/schema.ts` (add `uoms` and `uomConversions`; on `resources`, add
    `uomId`, `description` and `active` and drop `unit`; on `stockMovements`, add `receiptId`,
    `receiptCode` and `lot`);
  - `src/modules/inventory/service.ts`, `queries.ts`, `index.ts`;
  - `src/seed/data.ts`, `src/seed/seed.ts`;
  - `tests/helpers/fixtures.ts`.
- Create:
  - `src/modules/inventory/master.ts` (UOM, conversion and resource CRUD);
  - `src/modules/inventory/convert.ts`;
  - `src/shared/codes.ts` (Zod schemas for codes and names, shared by every module);
  - a new drizzle migration (via `npm run db:generate`; edit it by hand if a column drop needs
    a table rebuild).
- Tests:
  - `tests/integration/inventory-master.test.ts`;
  - `tests/unit/convert.test.ts`.

**Interfaces (produced):**
- `type Uom = { id; code; name; dimension: 'MASS'|'VOLUME'|'COUNT'|'TIME'; active }`
- `listUoms(db, { includeArchived? }): Uom[]`
- `createUom(db, input, ctx): Result<{ id }>`
- `updateUom(db, { id, name, dimension }, ctx)`: changing the dimension is rejected when the
  unit is used in a conversion or by a resource.
- `setUomActive(db, { id, active })`
- `deleteUom(db, { id })`
- `type Conversion = { id; fromUomId; toUomId; factor; resourceId|null }`
- `listConversions(db)`, `createConversion`, `updateConversion` (factor only),
  `deleteConversion`
- `convert(tx|db, qty, fromUomId, toUomId, resourceId): Result<number>`, in the order defined in
  §4.1.
- `convertibleUoms(db, resourceId): Uom[]`: the material's stock unit plus every active unit
  with a direct conversion to it (global or for this material). The receipt line picker uses it.
- `createResource(db, { code, name, kind, uomId, description, lowStockThreshold }, ctx)`.
  `lowStockThreshold` is MATERIAL only; otherwise it must be null.
- `updateResource(db, { id, name, uomId, description, lowStockThreshold })`. Changing `uomId` is
  rejected when the resource has stock movements, with the message
  `<name> has stock history — its unit cannot change`.
- `setResourceActive(db, { id, active })`
- `deleteResource(db, { id })`. It is refused when anything references the resource. Because
  catalog and production tables live in other modules, `deleteResource` accepts an
  `isReferencedElsewhere: (resourceId) => boolean` argument. The server action composes it from
  `catalog.isResourceUsed`, `production.isResourceUsed` and `purchasing.isResourceUsed`, so
  inventory imports no other module.
- `listResources(db, { kind?, includeArchived? })`. The default stays: active resources of all
  kinds. `ResourceView` gains `uomId`, `description` and `active`; `unit` is the UOM code.
- `receive(tx, lines: { resourceId; quantity }[], ref: { receiptId; receiptCode; lot?: string|null
  per line; actor; at })`. It writes `RESTOCK` movements and raises `onHand`. It **replaces**
  `restock`, which is deleted; the seed's opening stock goes through `receive` directly, as a
  temporary measure until Task 2. Remove the Restock dialog and the `restockAction` here, and
  update the e2e tests that used them. The *Receive stock* link is added in Task 7; until then
  there is no button.

**Tests (key assertions):**
- **Conversions:**
  - `convert` kg→g of 1.5 gives 1500;
  - g→kg of 250 gives 0.25 (reverse);
  - for ARGON, cyl→m³ of 3 gives 30, and the material-specific conversion wins over any global
    one;
  - cyl→m³ for PACK gives `NO_CONVERSION` with the exact copy;
  - same unit returns the quantity unchanged;
  - a global conversion between units of different dimensions is rejected at create time.
- **Codes:** a duplicate code gives `INVALID_INPUT` on the `code` field, and a code typed in
  lower case is upper-cased.
- **Delete:**
  - a resource with movements gives `IN_USE`;
  - a resource referenced only by `isReferencedElsewhere` gives `IN_USE`;
  - an unused resource deletes;
  - a unit used by a resource, or by a conversion, gives `IN_USE`.
- **Unit change:** `updateResource` changing the unit of a material with movements is rejected;
  without movements it succeeds.
- **Archive:** archiving hides the record from `listResources()`, and it shows again with
  `includeArchived`.
- **Receiving:** `receive` raises `onHand`, the movement row carries `receiptCode` and `lot`, and
  `assertStockReconciles` holds.
- **Regression:** every existing inventory, production and seed test still passes (fixtures
  updated to create units first).

- [ ] Write the failing tests listed above.
- [ ] Implement the schema, migration, `codes.ts`, `convert.ts`, `master.ts` and `receive`;
  remove `restock`.
- [ ] Update the seed: units, conversions and resources, plus PA12 and the SLS printer (§6).
  Opening stock still has today's quantities, using `receive` with receipt fields left null for
  now.
- [ ] Run lint, typecheck, `npm test` and `npx playwright test`; all green.
- [ ] Commit: `feat(inventory): units, conversions and CRUD for materials, machines and labour`.

### Task 2: Purchasing module (receipts)

**Files:**
- Create:
  - `src/modules/purchasing/{schema,service,queries,index}.ts`;
  - a migration.
- Modify:
  - `src/shared/db/schema.ts` (re-export);
  - `eslint.config.mjs` (the purchasing ban list);
  - `src/seed/seed.ts`, `src/seed/data.ts` (receipts PR-0001..0003 per §6, replacing the
    temporary opening stock).
- Test: `tests/integration/purchasing.test.ts`.

**Interfaces (produced):**
- `createReceipt(db, { supplier, supplierRef, receivedDate, note, lines }, ctx):
  Result<{ id, code }>`, where `lines: { resourceId, quantity, uomId, lot }[]`. Drafts may
  have 0 lines.
- `updateReceipt(db, { id, version, ...header, lines }, ctx)`: DRAFT only, version-locked,
  replaces all lines.
- `postReceipt(db, { id, version }, ctx)` and `cancelReceipt(db, { id, version }, ctx)`.
- `listReceipts(db, { status? })`: newest first, with line count and total line quantities.
- `getReceiptByCode(db, code)`: header, lines with material name, unit code and stock
  quantity.
- `isResourceUsed(db, resourceId)` and `isUomUsed(db, uomId)`.

**Tests:**
- **Posting:**
  - posting converts each line: 3 cyl of ARGON becomes onHand +30 m³, with `stockQuantity` 30
    stored on the line;
  - movements carry `receiptCode` `PR-000n` and the line's `lot`;
  - after posting, the receipt is immutable: update, post again and cancel all give
    `WRONG_STATUS`;
  - a post with one convertible and one non-convertible line gives `NO_CONVERSION`, and
    *nothing* changes (stock and status as before);
  - posting with 0 lines is rejected;
  - an archived material on a line is rejected at post.
- **Versions:** a stale `version` on update or post gives `STALE_VERSION` with the exact copy.
- **Validation:** `receivedDate` must be a calendar date, the quantity must be > 0 and at most
  `MAX_QTY`, and the supplier must be 1–80 characters.
- **Seed:** after seeding, today's material balances equal the values before this task
  (snapshot test). PR-0003 is DRAFT.
- **Invariant:** `assertStockReconciles` holds.

- [ ] Write the tests, implement, update the seed, run everything green.
- [ ] Commit: `feat(purchasing): purchase receipts with unit conversion, lots and posting`.

### Task 3: Catalog module (stations, products, BOM, SOP)

**Files:**
- Create:
  - `src/modules/catalog/{schema,service,queries,index}.ts`;
  - a migration.
- Modify:
  - move the `steps` table from production into catalog as `stations`, adding `sortOrder` and
    `active` (keep `recipe_lines` in production for now, pointing at `stations.id`);
  - production's `queries.ts`/`service.ts`, which read stations through `@/modules/catalog`;
  - `eslint.config.mjs`;
  - the seed (stations including SLS, and the 8 products per §6).
- Test: `tests/integration/catalog.test.ts`.

**Interfaces (produced):**
- `type Station = { id; code; name; sortOrder; capacity; isInspection; description; active }`
- `listStations(db, { includeArchived? })`: ordered by `sortOrder`.
- `createStation`, `updateStation` (name, capacity 1–20, isInspection, description, sortOrder),
  `setStationActive`, `deleteStation`.
- `type ProductDefinition = { operations: { sequence; stationId; instructions;
  resources: { resourceId; quantityPerUnit }[] }[]; bom: { resourceId; quantityPerUnit;
  operationSeq }[] }`
- `createProduct(db, { code, name, description }, ctx)`: revision 1, empty definition, not
  orderable yet.
- `updateProduct(db, { id, name, description })`, `setProductActive`, `deleteProduct`.
- `saveDefinition(db, { id, revision, definition }, ctx): Result<{ revision }>`, with the
  validation in §4.2.
- `getProductByCode(db, code)`: header plus the definition joined with station and resource
  names and units.
- `listProducts(db, { includeArchived? })`: with operation count, BOM line count and
  `orderable` plus its reason.
- `orderability(tx, productId): Result<{ product; operations; bom }>`: the data Task 4 copies
  onto the order. Fails with `NOT_ORDERABLE` and the exact copy.
- `isResourceUsed(db, resourceId)` and `isStationUsed(db, stationId)`. The latter is also true
  when production orders reference the station: `deleteStation` takes an
  `isReferencedElsewhere` argument, the same pattern as Task 1.

**Tests:**
- **`saveDefinition` validation:**
  - a valid definition saves, and the revision goes 1 → 2;
  - a stale revision gives `STALE_VERSION`, `This product changed — refreshed.`;
  - each of these gives `INVALID_INPUT`:
    - 0 operations;
    - a BOM line whose `operationSeq` doesn't exist;
    - a MATERIAL in operation resources;
    - a MACHINE in the BOM;
    - an archived station;
    - a duplicate resource in one operation;
    - a quantity of 0 or `Infinity`;
    - non-contiguous sequences.
- **Orderability:**
  - archiving a station used by product X makes X not orderable, with the reason
    `station <name> is archived`;
  - an archived product gives the reason `it is archived`.
- **Delete:**
  - a station or product in use gives `IN_USE`;
  - deleting an unused product removes its SOP and BOM rows too.
- **Seed:** 8 products, all orderable; KNEE-GUIDE's route codes are
  `[DESIGN, SLS, QC, CLEAN, PACK]` and ORBITAL has no CNC.
- **Regression:** the existing production tests still pass on the global workflow (stations
  read from catalog).

- [ ] Write the tests, implement, run everything green.
- [ ] Commit: `feat(catalog): stations, products, BOM and SOP with revisioned definitions`.

### Task 4: Production engine on copied product routes

Use the most capable model: this is the core engine.

**Files:**
- Modify:
  - `src/modules/production/{schema,service,queries,index,domain/machine}.ts`;
  - a migration (add `orders.productId`, `productRevision` and `currentOperationId`; add
    `order_operations` and `order_operation_lines`; drop `recipe_lines`);
  - `src/app/actions.ts` (`createOrderAction` takes `productId`);
  - `src/components/new-order-dialog.tsx` (a product picker of orderable products);
  - `src/app/board/page.tsx`, `src/components/order-card.tsx`,
    `src/components/complete-dialog.tsx` (recipe and rework targets come from each order's
    route);
  - `src/app/orders/[code]/page.tsx` (stepper from the route, plus "Product rev N" and
    instructions);
  - the seed (orders by product code; ORD-0004 is KNEE-GUIDE, cancelled at SLS);
  - `tests/**` (fixtures, production tests, e2e).

**Interfaces:**
- `createOrderSchema` now takes `productId: number` instead of `product`. `createOrder` calls
  `catalog.orderability`, copies the route and stores `product` = the product name and
  `productRevision`.
- `StepDef` gains `stationId`, and `id` becomes the **operation** id. `decideStart`,
  `decideComplete`, `decideFail` and `decideCancel` keep their signatures and work on the
  order's `StepDef[]`. Capacity counts orders `ACTIVE`, `IN_PROGRESS` with
  `currentStepId` = the station id.
- `failInspection` input: `reworkOperationId` replaces `reworkStepId`.
- Movements and events: `stepId` = station id, `stepName` = station name, and the payload adds
  `operationId`.
- `getBoard(db, now)`: columns are active stations in `sortOrder`, plus archived stations that
  still hold active orders (`archived: true`). Each `OrderCard` carries `operation` (its current
  `StepDef`) and `route` (`{ id, name, sequence }[]`, for rework targets).
- `getOrderProgress(db, orderId)`: per route operation, with visit counts as today.
- `getWorkflow` is removed. `getWip` and `getKpis` group by station.
- `isResourceUsed(db, resourceId)` (order operation lines) and `isStationUsed(db, stationId)`.

**Tests:**
- **Copied route:**
  - a KNEE-GUIDE order goes DESIGN → SLS → QC → CLEAN → PACK and finishes;
  - an ORBITAL order never visits CNC.
- **Editing in flight:** create an order, `saveDefinition` with powder 0.6 → 1.0, then start and
  complete the order. It reserves and consumes based on 0.6, and a new order uses 1.0.
- **Capacity:** capacity is per station across products. Two different products at SLS
  (capacity 1) means the second start gives `AT_CAPACITY`.
- **Rework:** the target must be an earlier operation on *this* order's route; an operation from
  another order gives `INVALID_REWORK_TARGET`.
- **Archived station:** archive a station with an order waiting at it. The board still shows the
  column with `archived: true`, and the order can start and complete.
- **Ordering checks:** creating an order for a non-orderable product gives `NOT_ORDERABLE` with
  the exact copy.
- **Regression:** every existing rule test (R1–R11) passes after porting fixtures to products.
  The concurrency, version and rollback tests are unchanged in intent.
- **E2E:**
  - the journey picks a product in the New order dialog;
  - the board shows 8 columns;
  - the rework flow sends back to an earlier operation on the order's route.

- [ ] Write the tests, implement, run everything green (including the full Playwright suite).
- [ ] Commit: `feat(production): orders follow a route copied from their product`.

### Task 5: Setup UI (navigation, units, materials, machines, labour, stations)

**Files:**
- Create:
  - `src/app/setup/{units,materials,machines,labour,stations}/page.tsx`;
  - `src/app/setup/actions.ts`;
  - shared `src/components/setup/*`: list table with search and a *Show archived* toggle, an
    entity form dialog, archive/restore and delete buttons with confirmation.
- Modify:
  - `src/components/app-nav.tsx` (the Operations/Setup groups in §5; Resources becomes "Stock");
  - `/workflow`, which now redirects to `/setup/stations`;
  - e2e tests for the navigation.
- Test: `tests/e2e/setup.spec.ts`.

**Behaviour:**
- Server actions return `ActionResult` as in the existing `src/app/actions.ts`, and call
  `revalidatePath`.
- Delete always asks for confirmation and shows the `IN_USE` copy when it's refused.
- The materials form has a low-stock threshold; machines and labour don't. The unit pickers
  list active units only.
- The Units page has two tables, units and conversions; a conversion's material field is
  optional.
- The station form has capacity 1–20 and the inspection flag; sort order is set by up/down
  buttons in the list.

**E2E:**
- **Units:** create unit `pkt`, then create a conversion `pkt → kit = 5` for PACK; it appears in
  the list.
- **Materials:** create material `CoCr powder` (code `COCR`, kg, low stock 2). It appears on the
  Stock page with 0 on hand. Delete it and it's gone.
- **Archiving:** archive `PA12` and it disappears from the list. Turn on *Show archived* and it's
  shown as Archived; restore it.
- **In use:** deleting `TI64` shows `Ti-6Al-4V powder is in use — archive it instead.`
- **Stations:** edit the SLS capacity to 2; the board header shows `/2`.
- **Phone width:** the 390px no-overflow test gains the new pages.

- [ ] Implement, write the e2e tests, run everything green.
- [ ] Commit: `feat(ui): setup pages for units, materials, machines, labour and stations`.

### Task 6: Products UI (list, detail, definition editor)

**Files:**
- Create:
  - `src/app/setup/products/page.tsx`;
  - `src/app/setup/products/[code]/page.tsx`;
  - `src/app/setup/products/[code]/edit/page.tsx` plus a client editor component;
  - the actions.
- Test: `tests/e2e/products.spec.ts`.

**Behaviour:**
- **List:** code, name, operation count, BOM lines, revision, and Orderable status (with the
  reason when it isn't).
- **Detail:** the SOP in order. Each operation has its station, instructions, machine/labour
  lines and the BOM materials consumed there.
- **Editor:**
  - operations can be added, removed and moved up/down; sequences are renumbered on save;
  - each operation has a station select (active only), an instructions textarea, and resource
  lines (active machine/labour select plus quantity per unit);
  - the BOM section has material select, quantity per unit and an operation select;
  - Save calls `saveDefinition` with the revision captured when the editor loaded. On
    `STALE_VERSION` it shows the toast and reloads.
- **New product:** a dialog for code, name and description, which then opens the editor.

**E2E:**
- **Create:** create product `RIB-PLATE` with route DESIGN → PRINT → QC → PACK, Ti powder 0.3 at
  PRINT and a packaging kit 1 at PACK. It shows as Orderable, can be picked in New order, and the
  order appears at Design Review.
- **Edit in flight:** edit CRANIAL to add 0.1 kg powder. The revision goes up, and an existing
  CRANIAL order's detail still shows the old recipe.
- **Concurrent edit:** save in two tabs; the second gets `This product changed — refreshed.`

- [ ] Implement, write the e2e tests, run everything green.
- [ ] Commit: `feat(ui): products with SOP and BOM editor`.

### Task 7: Receipts UI and stock page links

**Files:**
- Create:
  - `src/app/receipts/page.tsx`;
  - `src/app/receipts/[code]/page.tsx`, with a client editor for drafts;
  - `src/app/receipts/actions.ts`.
- Modify:
  - `src/app/resources/[code]/page.tsx` and `src/app/resources/page.tsx` (*Receive stock* links
    to a new draft with the material prefilled, via `/receipts/new?material=CODE`; the ledger
    shows the receipt code as a link and the lot);
  - the navigation, if Task 5 didn't add Receipts.
- Test: `tests/e2e/receipts.spec.ts`.

**Behaviour:**
- **List:** a status filter (All / Draft / Posted / Cancelled), with code, supplier, received
  date, line count and status.
- **Draft page:** the header fields and a lines table (material, quantity, unit, lot, and the
  stock quantity that will be posted, shown live via a conversion preview). It has Save, **Post
  receipt** (with a confirmation that lists the stock changes) and Cancel receipt.
- **Unit choices:** the unit select for a line lists `convertibleUoms` for its material.
- **Posted:** read-only, with stock quantities, posted by and posted at.

**E2E:**
- **Seeded draft:** open the seeded draft PR-0003 (2 boxes of PACK) and post it. Sterile
  packaging kit on hand goes up by 20, and its ledger shows `PR-0003` with the lot.
- **New receipt:** create a new receipt for 3 cylinders of argon, lot `AR-7781`. The preview shows
  30 m³; post it and the dashboard's low-argon alert clears.
- **Cancel:** cancel a draft; its status is Cancelled and it can't be edited.
- **Phone width:** the 390px no-overflow test gains `/receipts` and `/receipts/PR-0001`.

- [ ] Implement, write the e2e tests, run everything green.
- [ ] Commit: `feat(ui): purchase receipts and receive-stock flow`.

### Task 8: Docs, screenshots, summary

**Files:**
- `README.md` (features, pages and a short user manual for setup and receipts).
- `docs/DECISIONS.md`: ADR-19 per-product route copied onto the order; ADR-20 catalog and
  purchasing modules; ADR-21 receipts as the only stock inflow; ADR-22 archive vs delete;
  ADR-23 unit conversions (one hop, material-specific first); ADR-24 last-write-wins for
  master data and the disposable demo database migration.
- `docs/SUMMARY.md` and the PDF (`npm run docs:summary`, which must stay 1 page).
- `docs/AI_USAGE.md` (this second build round).
- `docs/screenshots/*` (refresh, and add `product.png` and `receipt.png`).
- The real test counts.

- [ ] Write the docs. Verify every claim against the code (for example routes, copy and counts).
- [ ] Commit: `docs: master data, product routes and receipts`.
