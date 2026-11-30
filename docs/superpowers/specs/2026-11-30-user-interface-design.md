# User interface (simple view) — design

**Date:** 30 Nov 2026 · **Branch:** `user-interface` · **Status:** approved by the user ("approve, do it not asking")

## Why
The full app grew into 14 pages of setup, receipts, lots and users: an admin tool. Most people on
the line only need the four things the brief asks a user to do. A second, simpler interface gives
them exactly those, on a phone, without hiding anything from the people who run the system.

## Goals
Four screens under `/work`, one per task in the brief:

| Brief | Screen |
|---|---|
| create orders and advance them through the steps | **New order** button (top bar) + **Start / Complete** on Steps and on the order page |
| view the orders in progress at each step | **Steps** (`/work/steps`, `?step=` shows one station) |
| observe resource consumption as work progresses | **Overview** (material left, machine hours used today, who is working) + per-order **Used vs plan** |
| an overview of the status of all orders | **Overview** counts + **Orders** (`/work/orders`, search and status) |

## Non-goals / anti-goals
- No new data, rules or permissions: setup, receipts, holds and users stay in the full app.
- No second copy of business logic: every button calls the existing server actions and dialogs,
  so version locks, capacity, machines, expiry, roles and history behave exactly as before.

## Approaches considered
1. **Separate route group sharing modules and actions** (chosen): cheap, one source of truth.
2. A separate Next app: duplicates auth and deploy for no gain.
3. Responsive mode of the existing pages: the pages are built for planners; hiding parts per role
   makes every page carry two layouts.

## Decisions (my calls)
- Route group `(work)` with its own layout: top bar (brand, tabs Overview / Steps / Orders,
  New order when allowed, user menu, "Full view" link). Phone-first, big touch targets.
- After sign-in, Operator and QA land on `/work`; Admin and Planner on the full app. An explicit
  `?next=` still wins. Both apps link to each other ("Simple view" / "Full view").
- The board card gets an `href` prop so the same card links to `/work/orders/…` here.
- Machine hours "today" come from CONSUME movements of MACHINE resources since local midnight.
