# Research notes: traceability for implant production, and the customer's view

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
| Machines per step | Planned vs actual consumption per visit, on the order page |
| Who did each step | The person chosen at Start, on the STARTED event and the timeline; a person is on one step at a time (ADR-32) |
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

## Who does the step: competence (added 28 Nov)

The labour work (ADR-32) records *who* did each step and checks their role may work at the
station. The rules and the MES products go one step further.

- **ISO 13485 §6.2.** The maker determines the competence needed for work that affects product
  quality, trains or otherwise gets people there, checks that the training worked, and keeps
  records of education, training, skills and experience. Auditors look for more than
  completion logs: the competence decision and the evidence it worked.
- **Per operator, per equipment.** Guidance for device makers describes qualification records
  kept per operator and per piece of equipment, and qualified people for validated processes
  (IQ/OQ/PQ). Printing a titanium implant on an SLM printer is such a validated process.
- **What eDHR systems do.** Siemens describes its electronic device history record as guiding
  the operator, checking at the step that the operator's training is current and the equipment
  is qualified, and recording signatures. I found no vendor page that shows the exact blocking
  behaviour, so this is the vendor's description, not a verified feature.

| Need | In the app now | Gap |
|---|---|---|
| Who did the step | Person on STARTED, on the timeline and history record | None for a prototype |
| May this person do this work | Their **role** works at the station | Competence is per **person**, per process or machine, with a date |
| Training still valid | Not recorded | Qualification with an expiry; Start refuses a lapsed one, and says when it lapsed |
| Equipment qualified | Machine type only | Specific machine and its calibration due date (gap 5 above) |
| Signature | Signed-in user stamped on every change | Part 11 signature at QA release (gap 6 above) |
| Time worked | Gap between STARTED and COMPLETED events | Reported per person and per station, if labour cost matters |

**Recommended next step, if the client wants one:** a *qualification* per person (station or
machine, valid until a date) that Start checks next to the role, shown in the Start dialog as
"Suda — Machinist · qualified until 12 Mar 2027" and refused with the date when it has lapsed.
It reuses the Start dialog and the person check that ADR-32 already put in the transaction, so it
is a small change. A question for the client first: do they qualify people per machine, or is
the role enough on their line?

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
- Greenlight Guru, ISO 13485 training and competency requirements (§6.2):
  https://www.greenlight.guru/blog/iso-13485-training
- ISO 13485 Expert, training requirements, competence records and effectiveness:
  https://iso13485expert.pages.dev/blog/iso-13485-training-requirements-competence-records-effectiveness-evaluation/
- MedDevice Guide, training management (per-operator, per-equipment qualification):
  https://meddeviceguide.com/blog/training-management-medical-devices-guide
- Siemens, electronic device history records (training and equipment checks at the step):
  https://www.siemens.com/en-us/technology/electronic-device-history-records-edhr/

## The customer's view (added 30 Nov)

What customers of an order-tracking or case portal look for first, and what the portal does
about it (ADR-42).

| Finding | Source | In the portal |
|---|---|---|
| Tracking open orders is the most important self-service feature; the key details are status, expected date and the stages so far, on the site itself | Baymard, order tracking and accounts research | On-time status on every order; step bar and "step x of n" on dashboard cards and order pages |
| Show the status up top | Baymard, user testing | Status badge next to the order code; "where it is" opens the order page |
| Implant portals track per case through stages, from case creation to shipment, with live updates | Stryker iD Portal, restor3d, MedCAD | Cards titled by case reference; each item's stage |
| Surgeon approval of the design comes before manufacture | Patent literature on patient-specific implants; Paragon 28 SMART28 | Built (ADR-43): Design Review waits for the customer's approval or change request |
| Easy reordering of a whole order or chosen items | B2B portal guidance (BigCommerce, Shopify, Salesforce) | *Order again* prefills New order |
| Notifications for actions and delays; requested vs promised vs projected dates | B2B guidance; Oracle order management; Xometry milestones | Not built: no messaging, and no duration model to project a date |

Most sources are vendor pages and guidance, not usability studies, so they are directional. The
Baymard findings are from moderated testing, but the detailed guidelines are behind its paywall.

### Sources

- Baymard Institute, integrate tracking info: https://baymard.com/blog/integrate-tracking-info
- Baymard, 2024 order tracking and returns benchmark: https://baymard.com/research-articles/2024-benchmark-order-tracking-and-returns
- Baymard, accounts and self-service UX research 2026: https://baymard.com/blog/accounts-and-self-service-ux-research-2026
- Baymard guideline 913, key order tracking details: https://baymard.com/guidelines/913-key-order-tracking-details
- Stryker iD Portal: https://cmf.stryker.com/idportal
- restor3d, patient-specific design process: https://www.restor3d.com/technology/patient-implant-process
- Paragon 28, SMART28 case management portal: https://smart.paragon28.com/technology/smart28-case-management-portal/
- MedCAD, MyMedCAD: https://www.medcad.com/mymedcad/
- BigCommerce, B2B customer portals: https://www.bigcommerce.com/articles/b2b-ecommerce/customer-portal
- Shopify, B2B ecommerce experience: https://www.shopify.com/enterprise/blog/b2b-ecommerce-experience
- Xometry, improved post-order milestones: https://www.xometry.com/resources/blog/improved-order-statuses/
- Oracle order and service management, viewing order status: https://docs.oracle.com/en/industries/communications/order-service-management/7.5/order-lifecycle-help/viewing-order-status-information.html
