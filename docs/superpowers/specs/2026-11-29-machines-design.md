# Machines as units at a station, and station capacity modes — design

29 Nov 2026. Follows ADR-32 (labour as people).

## Why

The user wants real machines: each with a name, an ID and the station it sits at; station
capacity chosen from what the station actually has; and Start naming the machine as well as the
person, so one machine runs one step at a time (the "1 labour, 1 station, 1 machine" rule).

## Decided with the user

- **A machine unit has a type.** The existing machine resources (SLM printer, CNC machine …) stay
  as *machine types*: product steps keep booking hours on a type, and Complete keeps recording
  actual hours. A *machine* is a physical unit: ID (e.g. `CNC-01`), name (e.g. `Haas VF-2`), type,
  station.
- **Start picks a machine** as well as a person: free machines at that station, first one
  preselected, changeable before pressing Start again.

## Design

**Data (catalog module, next to stations).**
- `machines`: id, code (the machine ID, unique), name, typeId (a MACHINE resource, no FK across
  the module boundary), stationId (nullable: unassigned), active, version.
- `stations.capacity_mode`: `MACHINES` | `LABOUR` | `FIXED` | `UNLIMITED`; `stations.capacity`
  is used only for `FIXED` (1–20).
- `orders.machine_id`, set by Start and cleared on complete/fail/cancel, with a partial unique
  index like `orders.labour_id`. STARTED payload adds machineId, machineCode, machineName.

**Effective capacity** (computed in production, which can see both catalog and workforce):
- Number of machines: active machines at the station.
- Number of labour: active people whose active role works at the station.
- Input: the number typed.
- No limit: never at capacity. The board shows "no limit" instead of `n/N`.
Board, dashboard WIP chart, bottleneck and the Start check all use it.

**Start.** A step whose recipe books machine hours needs a machine: the dialog offers the free,
active machines at the station whose type the step uses (busy ones listed with their order). A step
with no machine lines (Design Review, Packaging) shows no machine picker. The server re-checks in
the transaction; the unique index is the backstop (refusal code `MACHINE_UNAVAILABLE`).

**Setup.**
- Setup → Machines gets two tables: *Machines* (ID, name, type, station, status; create/edit/
  archive/delete) and *Machine types* (today's table).
- Station create/edit: a *Capacity* select (Number of machines (n) / Number of labour (n) / Input /
  No limit) with the number field shown only for Input; and one checkbox per machine, "Use CNC-01
  at this station". Ticking moves the machine here; unticking leaves it unassigned. A machine on a
  step cannot be moved, archived or deleted.

**History.** "Started CNC Finishing — Anan on CNC-01"; the record page gets a *Machine* column.

**Migration 0010.** For each station, one machine per unit of current capacity for each machine
type its steps use (`CNC-01`, `CNC-02` …), and mode `MACHINES` for those stations; stations with
no machines keep `FIXED` with today's number. So every capacity stays what it is today.

## Calls I made (correct me)

- One machine per step, of a type the step uses (a step listing two machine types picks one).
- A machine belongs to at most one station; unassigned machines cannot be picked.
- "Number of labour" counts people qualified for the station, not people free right now.
- A machine that ran a step is archived, not deleted (like people).

## Approaches considered

- Units with a type (chosen): least disruption, products and hour tracking unchanged.
- Units replace types: SOP/BOM editor and every product rewritten; rejected by the user.
- Units without a Start pick: capacity only; rejected, it would not enforce one machine per step.
