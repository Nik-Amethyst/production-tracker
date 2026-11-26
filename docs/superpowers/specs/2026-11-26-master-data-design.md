# Master data, product routes and purchase receipts: design

Status: the user's own idea, built on branch `new-design`. The user said "just dive in", so
the choices below are the builder's calls; the user did not approve them line by line.
Base: `main` at `ad0b876` (design `2026-11-25-manufacturing-tracker-design.md`, ADR-1..18).

## 1. Intent

Turn the prototype's fixed setup data into data people manage, so the app looks and works like a
small MES:

- CRUD for **units of measure (UOM)**, **materials**, **machines**, **labour** and **stations**,
  the work centres that are the board's columns.
- **Products**, each with a **BOM** (materials per unit) and an **SOP** (the product's own
  route: an ordered list of operations at stations, with instructions and machine and labour
  time per unit).
- A **purchase receipt** flow that is the only way stock comes in (draft, then post), with lot
  numbers and unit conversion.
- The existing demo data moves onto the new types: products, receipts, and orders created from
  products.

The aim is to show a reviewer real master-data management and a per-product route, while every
existing rule (R1–R11) and the stock invariant still holds.

## 2. Goals, non-goals, anti-goals

**Goals.**
- Every master-data type can be listed, created, edited and archived, and deleted when it has
  never been used.
- Orders follow their product's route.
- Stock enters only through posted receipts.
- Demo data shows all of this.

**Non-goals.**
- Suppliers master (free text on the receipt).
- Purchase orders.
- Costing.
- Stock adjustments and stock counts.
- Scheduling.
- Approval workflows for SOP changes.
- Multiple sites.
- An audit log of master-data edits. The product revision and the order route copy cover order
  traceability.

**Anti-goals.** Any of these makes it a failure, even if it runs:
- Editing a product changes an order already in production.
- Stock that doesn't reconcile with the ledger.
- Deleting something that history points to.
- The board breaking when a station is archived while orders are at it.

## 3. Approaches

1. **Per-product route, copied onto the order (chosen).** Products own an SOP and a BOM. When an
   order is created, its route and quantities are copied onto it, together with the product's
   revision. The engine then runs on the order's copy.
   - **For:** this is how medical-device manufacturing records work; an order keeps the
     definition it was built to.
   - **Against:** more tables, and the engine changes from "global workflow" to "this order's
     route".
2. **Keep one global workflow; add a per-product BOM only.** Smaller, but products can't take
   different routes, and the SOP would just be text. That loses the point of an SOP.
3. **Live route (no copy).** Orders read the product's current SOP. It's simple, but editing an
   SOP changes orders in progress, which breaks the first anti-goal.

## 4. Domain model

### 4.1 Inventory module: units, resources, stock

- `uoms`
  - Columns: `id`, `code` (unique, e.g. `kg`), `name`, `dimension`
    (`MASS | VOLUME | COUNT | TIME`), `active`.
- `uom_conversions`
  - Columns: `id`, `fromUomId`, `toUomId`, `factor` (> 0), `resourceId` (nullable).
  - Meaning: 1 `from` = `factor` × `to`.
  - When `resourceId` is null, the conversion applies to every resource and both units must
    share a dimension, e.g. `kg → g = 1000`.
  - When it is set, the conversion is a pack size for that one material, e.g. a 10 m³ argon
    cylinder: `cyl → m³ = 10` for ARGON. Dimensions may then differ.
  - The reverse direction is derived as 1/factor.
  - At most one conversion per (from, to, resource).
- `resources`
  - Columns: `id`, `code`, `name`, `kind` (`MATERIAL | MACHINE | LABOUR`), `uomId` (the stock
    unit, replacing the text `unit`), `description`, `lowStockThreshold`, `onHand`, `reserved`,
    `active`.
  - The `ResourceView.unit` string stays: it's the UOM code, so existing UI and copy are
    unchanged.
- `stock_movements`
  - Adds `receiptId`, `receiptCode` and `lot`, all nullable.
  - `RESTOCK` now means "received on a receipt".
- `convert(tx, qty, fromUomId, toUomId, resourceId)` returns `Result<number>`:
  1. same unit → the quantity unchanged;
  2. otherwise a resource-specific conversion, in either direction;
  3. otherwise a global conversion, in either direction;
  4. otherwise `NO_CONVERSION`.

  It takes one hop only; no conversion chains.

### 4.2 Catalog module (new): stations and products

- `stations`
  - The current `steps` table, moved here and renamed.
  - Columns: `id`, `code`, `name`, `sortOrder` (column order on the board), `capacity` (1–20),
    `isInspection`, `description`, `active`.
- `products`
  - Columns: `id`, `code`, `name`, `description`, `active`, `revision` (starts at 1),
    `updatedAt`.
- `sop_operations`
  - Columns: `id`, `productId`, `sequence` (1..n, contiguous), `stationId`, `instructions`.
- `sop_operation_resources`
  - Columns: `id`, `operationId`, `resourceId` (MACHINE or LABOUR), `quantityPerUnit` (> 0).
- `bom_lines`
  - Columns: `id`, `productId`, `resourceId` (MATERIAL), `quantityPerUnit` (> 0), `operationSeq`
    (the SOP operation that consumes it).
- **Saving a product definition** (`saveDefinition`) replaces the SOP and the BOM in one
  transaction. It is guarded by `revision`: a stale revision is rejected with
  `This product changed — refreshed.` On success `revision` goes up by one.
- **Validation** of a definition:
  - at least 1 operation;
  - each operation's station exists and is active;
  - operation resources are active machines or labour;
  - BOM resources are active materials;
  - every `operationSeq` names an existing operation;
  - no duplicate resource within one operation, and no duplicate (material, operation) in the
    BOM;
  - quantities are finite, greater than 0 and at most `MAX_QTY`;
  - instructions are at most `MAX_TEXT` characters.
- **Orderable:** a product can take new orders when it is active, has at least one operation,
  and every station on its route is active.

### 4.3 Production module: orders on a copied route

- `orders` adds:
  - `productId`;
  - `productRevision`;
  - `currentOperationId`.

  It keeps `product`, now a copy of the product's name taken at order time (ADR-18 style), and
  `currentStepId`, which now holds the **station id**. That denormalised copy lets the board and
  capacity queries stay simple.
- `order_operations`
  - Columns: `id`, `orderId`, `sequence`, `stationId`, `stationName`, `isInspection`,
    `instructions`.
  - Copied when the order is created.
- `order_operation_lines`
  - Columns: `id`, `operationId`, `resourceId`, `quantityPerUnit`.
  - Copied from the operation's machine and labour lines plus the BOM lines attached to that
    operation.
- **Engine.** The state machine works on `StepDef[]` built from the order's own operations:
  - `id` = the operation id;
  - `stationId`;
  - `capacity` = the station's **current** capacity, because capacity is a property of the
    station, not of the order;
  - `isInspection` and the recipe come from the copy.

  On top of that:
  - Capacity is still counted per station, across all orders.
  - A rework target is any earlier operation on the order's route.
  - Stock movements and events keep `stepId` = station id and `stepName` = station name, so
    the consumption and activity queries keep working; events also carry `operationId` in the
    payload.
- **Creating an order** takes `productId` instead of free text. It is rejected with
  `NOT_ORDERABLE` when the product isn't orderable.

### 4.4 Purchasing module (new): receipts

- `purchase_receipts`
  - Columns: `id`, `code` (`PR-0001`), `supplier` (1–80 characters), `supplierRef` (0–40),
    `receivedDate` (`YYYY-MM-DD`), `note`, `status` (`DRAFT | POSTED | CANCELLED`), `version`,
    `createdAt`, `postedAt`, `postedBy`.
- `receipt_lines`
  - Columns: `id`, `receiptId`, `resourceId` (an active MATERIAL), `quantity` (> 0, at most
    `MAX_QTY`), `uomId`, `lot` (0–40), `stockQuantity` (null until posted).
- **Commands:**
  - `createReceipt`;
  - `updateReceipt` (header plus all lines, replaced; drafts only; version-locked);
  - `postReceipt`;
  - `cancelReceipt` (drafts only).
- **Posting** happens in one transaction:
  1. Require at least 1 line.
  2. Convert every line to its material's stock unit; any `NO_CONVERSION` rejects the whole
     post.
  3. Call `inventory.receive(tx, lines, ref)`, which writes a `RESTOCK` movement per line with
     `receiptId`, `receiptCode`, `lot` and the actor, and raises `onHand`.
  4. Set `POSTED`.

  A posted receipt can't be changed. Corrections would be a stock adjustment, which is a
  non-goal.
- The old `restock` command and the Restock dialog are removed. "Receive stock" opens a new
  receipt with that material already filled in.

### 4.5 Deleting and archiving master data (all types)

- `code`
  - Unique per type and fixed after creation. Codes are references.
  - UOM codes: 1–10 characters, letters, digits, `³`, `/` and `.`.
  - Other codes: 2–20 characters of `A–Z`, `0–9` and `-`, stored in upper case.
- **Delete**
  - A hard delete is allowed only if nothing references the record: movements, recipe lines,
    BOM, SOP, receipts, orders, conversions or resources.
  - Otherwise it is rejected with `IN_USE`: `<name> is in use — archive it instead.`
- **Archive**
  - Archiving sets `active = false`, and archived records are hidden from pickers for new data.
  - Existing references keep working. An archived station that still has orders stays on the
    board, marked *Archived*. An archived product can't take new orders.
- **Changing a material's stock UOM** is allowed only while the material has no stock
  movements.
- **Master data is last-write-wins**, except product definitions (revision lock) and receipts
  (version lock). This is acceptable for a single-site prototype, and an ADR records it.

### 4.6 Module dependencies

`production → catalog, inventory, traceability`; `catalog → inventory`;
`purchasing → inventory`. `inventory` and `traceability` import no other module. ESLint enforces
this.

## 5. UX

The navigation is split into two groups:
- **Operations:** Dashboard, Production board, Orders, Receipts, Stock (the current Resources
  page).
- **Setup:** Products, Materials, Machines, Labour, Stations, Units.

The pages:
- **Setup lists.** Each is a table with a search box, a *Show archived* toggle, and a **New**
  button that opens a dialog. Each row has Edit (dialog), Archive/Restore and Delete; Delete is
  offered always, with the `IN_USE` message shown if it's refused.
- **Units** page: two tables, one for units and one for conversions.
- **Product detail** (`/setup/products/[code]`):
  - The header shows code, name, revision and status.
  - An **SOP** section lists the operations in order. Each operation shows its station,
    instructions, machine and labour lines, and the BOM materials it consumes.
  - **Edit definition** opens an editor page (`/setup/products/[code]/edit`). There you can
    add, remove and move operations up or down, pick a station, write instructions, add
    machine/labour lines and attach BOM lines to an operation. **Save** writes the whole
    definition in one go; a stale revision gives the refreshed message.
- **Receipts.**
  - The list (`/receipts`) has status filters.
  - **New receipt** creates a draft and goes to its page.
  - On the draft page (`/receipts/[code]`) you edit the header and the lines; each line has a
    material, quantity, unit (only the units that convert to that material's stock unit), and
    lot. The page has Save, **Post receipt** (with a confirmation) and Cancel.
  - A posted receipt is read-only and shows each line's stock quantity.
- **Stock** (`/resources/[code]`): the ledger shows the receipt code (a link) and the lot on
  `RESTOCK` rows, and "Receive stock" replaces Restock.
- **New order dialog:** a product picker that lists orderable products only, in place of the
  free-text product field.
- **Order detail:** the stepper and the consumption section come from the order's copied route.
  The page shows "Product rev N" and each operation's instructions.
- `/workflow` redirects to `/setup/stations`.

## 6. Demo data

- **Units:** `kg`, `g`, `m³`, `L`, `cyl` (cylinder), `kit`, `box`, `pcs`, `h`, `min`, `cycle`.
  - Global conversions: `kg→g 1000`, `m³→L 1000`, `h→min 60`.
  - Material-specific conversions: `cyl→m³ 10` for ARGON, `box→kit 10` for PACK.
- **Materials:** TI64, ARGON, PACK, plus **PA12** (PA12 nylon powder, kg, low-stock threshold 3).
- **Machines and labour:** as today, plus the **SLS printer** (h).
- **Stations:** the 7 current steps, plus **SLS** "3D Printing (SLS polymer)", capacity 1,
  sorted after PRINT.
- **Products:** 8 in all.
  - CRANIAL, MANDIBLE, ACETAB, SPINE, TALUS and HEMIPELVIS run the full 7-step metal route.
    Their powder per unit differs: 0.6, 0.8, 1.2, 0.4, 0.9 and 2.5 kg.
  - ORBITAL skips CNC Finishing.
  - KNEE-GUIDE runs DESIGN → SLS → QC → CLEAN → PACK, using PA12 0.3 kg, the SLS printer 4 h and
    a technician 0.5 h.
  - Operation instructions are adapted from today's step descriptions.
- **Receipts:**
  - PR-0001, "Opening stock", posted 12 days ago (the current opening quantities, with lots).
  - PR-0002, argon in cylinders, posted 5 days ago (3 cyl → 30 m³). Opening argon is lowered by
    30 so today's balances stay the same.
  - PR-0003, a **draft** for the user to post: PACK, 2 boxes.
- **Orders:** the same 15 histories, each pointing at a product; ORD-0004 becomes KNEE-GUIDE,
  cancelled at SLS. Each is generated through the real commands, as today.

## 7. What's left to the builder

- Component structure.
- Exact table columns.
- Copy for empty states.
- Index choices.
- How the migration is written. The demo database is disposable: the new migration may drop
  and recreate domain tables, and a database that was on the old schema is reseeded on boot.
  An ADR records this.
