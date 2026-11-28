# Labour as people: design

**Asked (28 Nov):** "make labor has labor name and labor role. extract labor out of BOM. make
labor role relative with station. when click start show labor that available in that role that
can do that machine and made default select 1 but can change before have to click start again.
1 station can have more than 1 role can do. 1 labor can do 1 station and 1 machine at 1 time."
Run unattended; the calls below are mine, each with its reason.

## Today

Labour is a resource kind (`LABOUR`: Design engineer, Technician, QA inspector) booked in hours
on SOP operation lines next to machines, copied onto each order's route and consumed as
`CONSUME` movements with no balance. Nobody in particular does a step.

## What changes

1. **Labour roles** (code, name, description, active) and the **stations each role may work
   at** (many-to-many: one station can have several roles, one role several stations).
2. **Labour** = a person: name (unique) and one role, active or archived.
3. **Labour leaves the recipe.** `LABOUR` is no longer a resource kind; SOP operations carry
   machine lines only, the BOM materials. Time worked is the step's start → completion.
4. **Start asks who.** Start opens a dialog listing the labour who is free *and* whose role works
   at that station, the first one (by name) preselected; the user may change it and confirms
   with a second Start. The dialog also shows the station's machine lines, so the user sees what
   the person will run. No one free → the dialog says why and Start stays disabled.
5. **One person, one step at a time.** A person on an in-progress step is busy: not offered and
   refused by the server. Completing, failing or cancelling the step frees them.

## Calls I made

- **New module `workforce`** (roles, role ↔ station links, labour). It may import only
  `catalog` (to check stations exist); `production` may import it. Why: labour is master data
  like stations, but it is not part of the product definition, and production needs to ask it
  "who may work here".
- **The order holds who is on it now** (`orders.labour_id`, cleared whenever the stage leaves
  IN_PROGRESS), plus a **partial unique index** on it. Why: the check in `startStep` runs in the
  command's transaction; the index makes "one person, one step" hold even if a future code path
  forgets the check. The STARTED event records labour id, name and role for history.
- **Machine exclusivity is not modelled.** A machine resource (e.g. "SLM printer") is a type,
  not a unit; the station's capacity already stands for how many can run at once. "1 machine at
  1 time" is satisfied because a person can be on one step, and a step is at one station.
- **Who may start is unchanged** (operator, QA at inspection, admin; ADR-30). The labour chosen
  is who does the work; the signed-in user is who recorded it.
- **Data migration** turns each `LABOUR` resource into a role, links it to every station whose
  SOP used it, removes labour lines from SOPs and order routes, and deletes labour hour
  movements (they had no balance and nothing reads them once labour is not a resource).
- **Archive / delete rules.** A busy person cannot be archived. A person or role that history
  refers to cannot be deleted (archive instead). A station a role works at counts as in use.
- **Seed:** 4 roles (Design engineer, Technician, Machinist, QA inspector) and 12 people; CNC
  and Post-processing accept Technician or Machinist, Packaging accepts Technician or QA
  inspector, so "more than one role" shows in the demo. History start events pick the first free
  qualified person.

## Not doing

Shifts, skills levels, hours per person, labour cost, per-machine units.
