# Material transfer: components, sub-orders, serial/lot items, locations — design

Branch `material-transfer`, 1 Dec 2026. The user's request, in their words: products made of other
products ("A = 2 B + 5 C, B = 3 D + E"); build only what stock does not cover ("should build 6 not
10"); separate child orders with the main order's id on them, a different prefix, hidden from the
order list by default; staff can create one order with several products, as customers can; every
item has "has serial" and "has lot", and serial/lot are required when on; and a "current location":
`Stock`, `<Station> - <Machine>`, or `Finished Good Stock`.

## Rulings (my calls; the user asked for an unattended run)

1. **A product can be a component.** Every product has a stock item: an inventory resource of kind
   `PRODUCT` (code and name of the product, unit `pcs`), made with the product. A product's BOM may
   list other products' stock items next to materials, in whole numbers per unit. A BOM that would
   contain its own product, directly or further down, is refused.
2. **Explosion with netting.** Creating an order of 5 A needing 2 B per unit: 10 B are needed; if 4
   B are available, those 4 are reserved for the order at once and a sub-order builds 6. Sub-orders
   explode the same way, recursively. The material-shortage warning covers the whole tree.
3. **Sub-orders are real orders.** Code `SUB-0001` (own sequence), `parent_order_id` and
   `parent_operation_id` point at the order and operation that consume them. Same customer, case,
   priority and due date as the parent; no customer approval; not shown in the customer portal.
   They run on the board like any order. The order list hides them unless "Show sub-orders" is on.
4. **The parent waits for its parts.** The operation that consumes components cannot start until
   every sub-order for it is completed. A finished sub-order's output goes into stock and is reserved
   for its parent at once. Cancelling the parent cancels its unfinished sub-orders and frees what
   was reserved for it; a sub-order cannot be cancelled on its own while its parent is active.
5. **Has serial / has lot** replace the product's single SERIAL/LOT choice and apply to materials
   too. Materials: a receipt line needs a lot when "has lot" is on, and one serial per unit (whole
   quantity) when "has serial" is on. Products: a finished order gets a lot number when "has lot"
   is on and one serial per unit when "has serial" is on (both, either, or none).
6. **Current location.** Orders carry a stored `location`: `Stock` when created (nothing made
   yet), `<Station> - <Machine>` when a step starts (station alone when it uses no machine), kept
   until the next step starts, then `Stock` (sub-order) or `Finished Good Stock` (top-level order)
   when finished. A sub-order's location follows its parent: `<Station> - <Machine>` when the
   consuming step starts, `Used in ORD-0016` when it completes. Serial-numbered stock units carry
   the same location one by one (picked oldest first when the consuming step starts). Lots show
   where their quantity is: in `Stock`, or at `<Station> - <Machine>` for in-progress orders.
7. **Staff multi-item orders.** Staff "New order" takes several products; with more than one it
   makes a customer order `CO-…` with one production order per item, as the portal does, with the
   priority and the shortage question applying to all.

## Left as is

Units are whole pieces for products; machine hours are not stock; FG stock is not netted against
new customer orders (patient-specific); no partial transfer of lots to stations is booked in the
ledger (the reservation is the transfer).
