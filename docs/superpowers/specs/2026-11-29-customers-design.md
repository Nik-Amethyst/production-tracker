# Customers on orders, and a serial or lot number on every finished device — design

29 Nov 2026. Follows ADR-26/28 (traceability) and ADR-35 (expiry).

## Why

The user asked for customers (create, edit, archive, delete) chosen on each order, and for every
product to carry a serial or lot number so a device can be traced back: from the number to its
order, customer, the people and machines that made it and the material lots that went in.

## Decided with the user

- **Numbers are assigned automatically**; each product says whether it is tracked by *serial
  number* (one per unit) or *lot number* (one per order).
- **A customer is required** on every new order; orders made before have none.

## Design

- **Customers module** (`customers`, imports no other module): code, name, contact person, phone,
  email, address, active, version (ADR-33). Setup → Customers with search, archive, delete (refused
  once an order names the customer). Production may import it.
- **Orders** get `customer_id`. New order asks for an active customer; the CREATED event records
  the customer's code and name. The board card, order page, orders list (column and search) and
  device history record show the customer.
- **Tracking** is part of the product definition (revisioned): `SERIAL` or `LOT`; existing products
  become `LOT`. The order copies it at creation.
- **On finishing**, production assigns the numbers in `device_ids` (order, kind, code, unique):
  serials `SN-<product>-<YYMMDD>-<NN>` one per unit, or one lot `LOT-<product>-<YYMMDD>-<NN>`;
  `NN` counts that product's numbers of that kind for that day. The FINISHED event records them.
- **Trace**: a page under Operations; search a serial, device lot or order code and get the order,
  customer, product revision, expiry, who did each step on which machine, and the material lots,
  with a link to the device history record. The orders list search also matches serials and lots.
  A material lot's page lists the customers and device numbers of the orders that used it (recall).

## Calls I made (correct me)

- Seed: metal implants by serial (patient-specific), the polymer knee guide by lot; six fictional
  customers.
- The customer is fixed once the order exists (no edit), like the product.
- Number format above; counters per product, kind and day.
