# Expiry dates for materials and products — design

29 Nov 2026. Follows ADR-26 (lots, FIFO) and ADR-27 (holds).

## Why

Implant materials (powder, sterile packaging) expire, and so do finished devices. The user asked
for an expiry date on items when they are purchased, a "has expiry date" checkbox on items and
products, items used by expiry date first, and a product's shelf life set in its definition so a
finished order gets an expiry date: finished 29 Nov 2026 with a 6-month shelf life expires
29 May 2027.

## Decided with the user

- **An expired lot is blocked**, like a lot on hold: not available, skipped by consumption.
- **Shelf life is a number and a unit** (days, months or years). Month and year math keeps the
  day and clamps to the month's end (31 Aug + 6 months = 28 Feb).

## Design

- **Materials:** `resources.has_expiry`. Setup → Materials has a *Has expiry date* checkbox.
- **Receipts:** a line of a material with expiry needs a lot and an expiry date (*Expires*), not
  before the date received, by the time it is posted. Lot expiries live in `lot_expiries` (material, lot, expires on); a
  later delivery of the same lot must carry the same date.
- **Use by expiry first (FEFO):** consumption takes lots with the earliest expiry first, then lots
  without one oldest first; expired and held lots are skipped. Expired stock is on hand but not
  available (`expired` next to `held`), so Start and Create order see the shortfall.
- **Lots and stock pages:** an *Expires* column, an *Expired* badge, lots sorted by expiry first.
- **Products:** the definition (revisioned, next to the SOP) has *Has expiry date* and a shelf
  life. An order copies it at creation like the route; when the order finishes, its expiry date
  is the finish date (server local date) plus the shelf life. It shows on the order page, the
  device history record, the orders list and the FINISHED event.
- **Today** is the server's local date, as for due dates. A lot expires at the end of its date.

## Calls I made (correct me)

- A draft may lack the lot or date (the Receive stock shortcut makes a draft first); posting needs both. A date given on save is still checked.
- A lot with an expiry must have a lot name.
- Unticking *Has expiry date* on a material keeps the dates already recorded (they still block).
