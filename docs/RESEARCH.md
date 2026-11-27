# Research note: material traceability for implant production

Why the app tracks lots the way it does (ADR-26), and what a production system for implants
would still need. This note is a short desk review, not legal or regulatory advice.

## What the rules ask for

- **ISO 13485:2016 §7.5.9.2, traceability for implantable devices.** Beyond general traceability,
  an implant maker keeps records of the components and materials used, and of the work
  environment where that could affect safety. In practice: for any finished implant, which lot
  of each material went into it, and for any material lot, which implants it went into.
- **US FDA QMSR.** Since 2 February 2026, 21 CFR Part 820 incorporates ISO 13485:2016 by
  reference and adds US-specific provisions on top. It names the implant traceability clause
  §7.5.9.2 explicitly. So the same lot records serve both the EU/ISO and the US audit.
- **Why it matters.** When a supplier recalls a powder lot, or an inspection finds a defect
  traced to a material, the maker must find every affected device quickly. For patient-specific
  implants that means every case.

## How MES products do it

Manufacturing execution systems call this **lot genealogy**. They record each material lot
consumed by each production lot, and search it both ways:

- **Forward, or "where used":** from a supplier lot to every order or device it went into.
  This is the recall query.
- **Backward, or "what went in":** from one device to every lot, step, machine and operator that
  contributed to it. This is the device history.

Lot choice at consumption is usually by rule. FIFO (oldest first) is the default. FEFO (first
expiry first) applies where materials expire. An operator scan replaces the rule where lots sit
physically apart on the floor.

## What this app does now

| Need | In the app |
|---|---|
| Lot recorded on receipt | Yes: every receipt line has a lot (ADR-21) |
| Lot recorded on consumption | Yes: each CONSUME row carries the lot, split oldest first (ADR-26) |
| Forward trace (lot → orders, cases) | **Lots** page → a lot → *Used in orders* |
| Backward trace (order → lots) | Order page → *Material lots* |
| Steps, operators and times per order | Order timeline: append-only events with the signed-in user and time (ADR-3, ADR-30) |
| Machines and labour per step | Planned vs actual consumption per visit, on the order page |
| Lots still on hand, next to be used | Material page → *Lots on hand* |
| Stop a suspect lot being used | Lot page → *Put on hold*; held stock is not available (ADR-27) |
| Verify purchased material before use (§7.4.3) | Post receipt → *Hold these lots until incoming inspection* (ADR-29) |
| Recall list to work through | Lot page → *Download CSV* (ADR-28) |
| Device history record | Order → *History record*: one printable page with paper sign-off (ADR-28) |
| Ledger and lots always agree | The test helper checks lots sum to on hand and none go below zero |

## Gaps a production system would close

1. **Device identity.** One order makes `quantity` implants. A real device history record also
   needs a serial number or UDI per implant. The app's record (ADR-28) is per order and its case
   reference.
2. **Lot status beyond hold.** The app has hold and release (ADR-27), and can hold new lots for
   incoming inspection (ADR-29). A production system also records inspection results, and
   rejected and scrapped lots.
3. **Operator lot choice.** Scanning the lot at the machine instead of FIFO.
4. **Expiry and FEFO.** Receipts do not record an expiry date.
5. **Machine identity.** The app records machine hours by machine type. A DHR records the
   specific machine, and its calibration state, per step.
6. **Electronic records.** 21 CFR Part 11 asks for signed, attributable records. The app now has
   sign-in and roles, and stamps the signed-in user on every change (ADR-30), but no electronic
   signature: a QA release does not ask for the password again or record what the signature means.
7. **Work environment.** §7.5.9.2 also covers the conditions of the work environment, for
   example the argon purity or the cleanroom class during printing. The app does not record them.

## Sources

- Advisera, ISO 13485 Academy, on traceability for implantable devices (§7.5.9.2):
  https://community.advisera.com/topic/inspection-and-traceability-of-implantable-devices/
- I3CGlobal, ISO 13485 traceability: https://www.i3cglobal.com/?p=35316
- eCFR, 21 CFR 820.10, which incorporates §7.5.9.2 for implantable devices:
  https://www.ecfr.gov/current/title-21/chapter-I/subchapter-H/part-820/subpart-A/section-820.10
- US FDA, Quality Management System Regulation (QMSR):
  https://www.fda.gov/medical-devices/postmarket-requirements-devices/quality-system-qs-regulationmedical-device-good-manufacturing-practices
- NSF, FDA QMSR: what changed and why it matters:
  https://www.nsf.org/life-science-regulatory-news/fda-qmsr-what-changed-and-why-it-matters
- Siemens, lot traceability (forward and backward, where-used):
  https://www.siemens.com/en-us/technology/lot-traceability/
- GE Vernova, MES traceability and genealogy:
  https://gevernova.com/software/blog/mes-traceability-genealogy
