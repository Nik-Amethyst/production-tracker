# How AI was used

This prototype was built with AI assistance throughout. This note says which tools were used, how
the work was organised, what the human decided, how the output was checked, and what has not
been verified.

## Tools

- **Claude Code** (Anthropic's CLI agent), with **Claude Opus 5.5** as the orchestrating model.
- **superpowers skill set** for process: brainstorming, writing plans, subagent-driven
  development, test-driven development, code review requests, and verification before claiming
  completion.
- **Subagents**: a fresh implementer subagent per plan task and a separate reviewer subagent per
  task. The orchestrator chose a model tier per task (a stronger model for domain rules and
  review, a lighter one for mechanical work).
- **frontend-design** skill for visual direction (typography, layout, colour) and **dataviz**
  skill for the WIP and consumption charts.
- **Playwright** for end-to-end tests and for screenshots that the orchestrator inspected after
  each UI task.

## How the work flowed

1. **Brainstorming.** The orchestrator questioned the human about scope and constraints, then
   proposed three approaches (full-stack TypeScript monolith, SPA plus separate API, event-sourced
   backend) with trade-offs.
2. **Design document.** The agreed design was written up as
   [the design spec](superpowers/specs/2026-11-25-manufacturing-tracker-design.md): requirements
   mapped to a functional specification, goals and anti-goals, domain rules R1–R11, UX, module
   boundaries, stack, and the seed of this project's [decision log](DECISIONS.md).
3. **Independent builder check.** A separate reviewer subagent read the design as if it had to
   build from it, and flagged gaps before planning.
4. **Plan.** A task-by-task [implementation plan](superpowers/plans/2026-11-25-manufacturing-tracker.md)
   with files, tests and commit messages per task, ordered so that a smaller version was always
   shippable.
5. **Subagent-driven development.** For each task: a fresh implementer subagent (no memory of
   earlier tasks beyond the brief it was given) wrote tests first for domain and service code,
   then the implementation, and committed. A separate reviewer subagent checked the diff against
   the spec and for code quality. Important findings went back to an implementer as a fix round,
   followed by a review scoped to the fix. Minor findings were logged and deferred. The
   orchestrator recorded rulings on anything the spec did not settle (several became ADR-13 to
   ADR-18).
6. **Verification.** The full test suite and the Playwright journey ran after each UI task, and
   the orchestrator inspected screenshots of every screen.
7. **Final whole-branch review.** Once every task was done, a reviewer read the whole branch at
   once and found cross-cutting issues that per-task review had missed (for example, open dialogs
   picking up a refreshed order version, and a non-atomic reseed). One fix wave addressed them,
   test-first, before handover.

## What the human decided

- Approved the design document. The AI proposed the stack and architecture; the human approved
  them.
- Asked whether the system should be microservices, and chose a modular monolith after the
  trade-off was laid out (ADR-11).
- Compressed the schedule to a four-day build followed by a refinement window.
- Chose which questions to put to the client.
- Owns the repository and hosting decisions (GitHub repository, Railway account and cost). The AI
  did not push code or deploy.

The AI drafted the design, the plan, the code, the tests and these documents. Within the design
the human delegated technical choices such as exact styling, seed data and folder layout.

## How the output was checked

- **Tests first** for domain rules and services. At the time of writing: 431 Vitest unit and
  integration tests and 110 Playwright end-to-end tests, all passing locally.
- **The stock invariant.** Integration tests assert after each scenario that cached balances equal
  the sum of the ledger and that `reserved ≤ onHand`, including contention between two orders.
- **Per-task review** by a reviewer that had not written the code.
- **Browser checks** through Playwright, plus screenshots read by the orchestrator.
- **Accessibility.** An axe-core e2e check runs on every page at desktop and phone widths and on
  the main dialogs, and fails on any serious or critical violation. Its first run found mismatched
  accessible names, keyboard focus inside hidden charts, unreachable scroll regions on phones and
  two colours below 4.5:1; all were fixed.
- **Lint-enforced module boundaries** (ESLint `no-restricted-imports`) and strict TypeScript.

### Defects that review caught

These were found by the reviewer subagent, not by the implementer's own tests:

- **Timestamps rendered in UTC.** The formatting helper ignored the local-timezone ruling, and its
  test locked in UTC. Fixed and recorded as ADR-13.
- **Inventory release clamped instead of failing.** Releasing more than was reserved was silently
  clamped to zero, and unknown resource ids were ignored, so a bug could make the ledger drift
  from the balances. Now throws and rolls back (ADR-17); contention tests added.
- **Order detail crashed on malformed event payloads.** Payload lines were rendered without
  validation and the timeline had no fallback for unknown event types. Now validated, with a
  default branch (ADR-18).
- **Consumption totals disagreed between pages.** Totals used a rolling 14 × 24 h window while
  charts showed 14 calendar days. Both now use one window (ADR-16).

## Second build round: master data, product routes and receipts

After the first handover the human asked for the app to manage its own setup data, as a small
MES: units, materials, machines, labour, stations, products with a BOM and an SOP route, and
purchase receipts. It was the human's own idea; they said "just dive in", so the design choices
were the orchestrator's calls and were not approved line by line (the design spec says so, and
ADR-19 to ADR-24 record them).

- **Design and plan.** The orchestrator wrote the
  [design spec](superpowers/specs/2026-11-26-master-data-design.md) and the
  [plan](superpowers/plans/2026-11-26-master-data.md) itself, with three approaches compared
  (per-product route copied onto the order, chosen).
- **Build.** Eight tasks, each by a fresh implementer subagent and then a reviewer subagent, as
  in the first round. A ledger recorded rulings on anything the spec left open (for example PA12
  opening stock, and moving one demo order's history by a day so a receipt precedes its use). The
  whole-branch review and one fix wave ran before this documentation task, so the docs describe
  the final code.
- **Checked by.** 431 Vitest unit and integration tests and 110 Playwright end-to-end tests, all
  passing locally, plus screenshots read by the orchestrator.

### What review caught this round

- **False "changed, refreshed" message after a failed post.** Saving a receipt bumped its
  version, then a failed post made the page think another user had edited it. Fixed by tracking
  the saved version locally.
- **Silent loss of BOM lines.** Removing an operation in the product editor dropped its BOM lines
  without a word; a BOM line with no operation gave a generic error. Lines are now kept and the
  messages say what to choose.
- **Archived resources lost their names in the Complete dialog.** On in-flight orders the
  Complete/Fail dialog listed archived resources as "Resource N" with no unit.
- **Dashboard chart dropped archived materials.** The consumption chart left out the history of
  archived materials.
- **Station deletion would have orphaned history (caught before it could ship).** The Task 3
  reviewer found that production's `isStationUsed` did not check stock movements and order
  events, which would have let a station with history be deleted once Task 4 removed recipe
  lines. It was carried into Task 4 as a requirement and built there.
- **Server actions that could throw.** Some server actions called `getDb()` or read queries
  outside the `run()` try block, breaking the rule that actions never throw. They were moved
  inside.
- **Unit changes on referenced resources and archived units.** Changing the unit of a resource
  that something referenced was allowed, and an archived stock unit could not be received. Both
  fixed.

## Known limitations

- **Docker verified by CI, not on the build machine.** The first local image build failed at
  `npm ci` (better-sqlite3 had to compile on linux/arm64 and the slim image had no compiler); the
  Dockerfile now installs the build tools in its deps stage. The GitHub Actions workflow builds the
  image on every push, starts it and checks `/api/health`; its first run passed.
- **Not yet hosted.** The hosted deploy waits on the account owner's approval.
- **Sign-in is basic.** Username and password with server-checked roles (ADR-30) and a per-username
  throttle (ADR-31; removed at the user's request, ADR-39), but no SSO, multi-factor sign-in, per-IP limits or Part 11 electronic
  signatures. The OWASP review (`docs/SECURITY.md`) was done by the same AI that wrote the code,
  not by an independent tester.
- **Single instance.** SQLite in one container; no horizontal scaling (ADR-2).
- **Labour round run unattended.** The human asked for people with roles tied to stations and a
  Start dialog that asks who (ADR-32), and asked not to be consulted for 8 hours. The calls the AI
  made (a new module, one role per person, machines not modelled as units, deleting old labour hour
  movements in the migration) are listed in the labour spec for review.
- **Machines round: two questions, then unattended.** The human asked for machines with an ID,
  name and station, a capacity choice and machine checkboxes on the station. The AI asked two
  questions (units keep a type; Start picks a machine), the human approved the written design and
  asked not to be consulted for 8 hours. The AI's own calls (one machine per step, "number of
  labour" counts qualified people, a station edit touches only the machines it showed) are in
  ADR-34 and the machines spec for review.
- **Expiry round.** The AI asked two questions (expired lots blocked or only flagged; shelf life
  unit) and built the rest. One of its own calls was wrong and corrected before commit: requiring
  the expiry date when a draft is saved broke the Receive stock shortcut, so the date is now
  required when the receipt is posted (ADR-35).
- **Customers round.** Two questions (numbers automatic or typed; customer required or optional),
  then built unattended. The AI's calls (number format, metal implants by serial, the customer
  fixed once the order exists, fictional seed customers) are in ADR-36.
- **User interface round.** One question (what "user interface" means: simple app, station
  screen, customer portal or restyle; the human chose the simple app), a short design the human
  approved, then built unattended. The AI's calls (Operator and QA land on it, no new rules, the
  card reused through an `href` prop) are in ADR-37.
- **Customer portal round.** The AI offered two questions (what customers can do; how accounts are
  approved); the human answered "do like in the pdf", so the AI mapped the brief's four abilities
  onto one customer's orders and chose open sign-up itself. Those calls, and the security gap they
  leave (no approval, no rate limit), are in ADR-38 and `docs/SECURITY.md`.
- **Customer UX round.** The human asked for research on the best customer UX that keeps the
  brief's functions, with no questions. The AI searched order-tracking, B2B portal and implant-case
  portal sources, wrote the findings with sources into `docs/RESEARCH.md`, and chose what to build
  (on-time status, order cards, cases over codes, Order again) and what not to (expected date,
  notifications, design approval) itself; those calls are in ADR-42.
- **Design approval round.** The human asked to see the surgeon's design approval that ADR-42 had
  left out. The AI chose the model itself (a station flag copied onto routes, a held stage,
  approve or ask for changes, staff recording answers by email) and changed one seeded order so the
  demo customer has a design to approve; ADR-43 records the calls.
- **Google sign-in round.** The human asked for Google login for customers. The AI wrote the
  OpenID Connect flow by hand rather than add Auth.js, chose not to link accounts by email (open
  sign-up does not verify email, so it would allow a takeover), and built a stand-in Google server
  so the e2e run covers the whole round trip offline. It has not been tried against real Google:
  that needs the human's OAuth client (ADR-44).
- **Customer test, review and OWASP round (1 Dec).** The human asked for customer test cases, a
  code review with fixes, then an OWASP Top 10 pass, unattended. The AI wrote tests that call the
  real server actions with a real customer session (every staff action must refuse one), ran an
  AI code review over the customer features, and fixed what it found; the most serious was staff
  data reaching the customer's browser in the RSC payload although hidden on screen. It also chose
  to answer the review's brute-force finding with a 5-second cooldown rather than restore the
  lockout the human had asked to remove; a second AI review then showed an attacker could hold that
  cooldown, so known browsers (device cookies) skip it (ADR-45). Worth confirming with the human.
- **Concurrency checked by one machine.** The race test runs 4 processes on one laptop; it proves
  the design refuses collisions cleanly, not how the app behaves under real multi-site load
  (`docs/CONCURRENCY.md`).
- **Second-round design not approved line by line.** The master-data design was the orchestrator's
  call ("just dive in"). A parked minor finding is a cosmetic " (archived)" suffix in one
  editor message.
- **Lots are FIFO only.** Material comes out of the oldest free lot; operators cannot pick a lot,
  and the only lot status is on hold (ADR-27). Devices are traced per order and case, not per serial
  number or UDI. See `docs/RESEARCH.md` for the gaps a production system would close (ADR-26).
- **Demo database is disposable.** Migrations reseed the demo data (ADR-24); do not upgrade a
  database you care about in place.
- **Deferred minor findings.** Review logged a number of minor issues (for example, comma decimal
  input gives a generic error; some edge cases lack tests). They were triaged as not affecting the
  core rules and left for the refinement window.
- **AI-reviewed code.** Every task was reviewed, but the per-task reviewer was another AI agent.
  Passing review and tests reduces risk; it does not replace a human reading the code.
