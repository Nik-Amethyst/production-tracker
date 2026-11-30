# Customer sign-up, sign-in and portal — design

**Date:** 30 Nov 2026 · **Branch:** `customer-portal` (off `user-interface`)
**Request:** "create sign up sign in for customer", and "they should do like in pdf file".

## What a customer can do (the brief's four abilities, for their own orders)
| Brief | Portal |
|---|---|
| create orders and advance them through the steps | **New order** (product, quantity, due date, case ref). Advancing stays with staff: the customer does not run the line. |
| view the orders in progress at each step | **Overview → At each step**: their active orders grouped by the step they are at, waiting or in progress |
| observe resource consumption as work progresses | **Order page → Resources**: used so far against the plan for the whole order, per material and machine |
| an overview of the status of all orders | **Overview** counts and the list of all their orders, finished ones with serial or lot numbers |

## Decisions (my calls; the user asked not to be asked)
- **Open sign-up, instant access.** `/signup` takes organisation, your name, username, email, phone
  and password; it creates a customer record and a `CUSTOMER` account linked to it in one
  transaction, then signs in. Trade-off: anyone can create a customer and place orders; a real
  deployment would add staff approval or invites (noted in ADR-38).
- **`CUSTOMER` is a role outside the staff roles.** Users keep `customer_id` (null for staff). The
  role is granted only `portal.order`. Every staff action already checks a staff permission, so a
  customer is refused there; staff layouts and the lot CSV route send customers to `/portal`.
- **A customer only sees their own orders.** Every portal page filters by `customer_id`; another
  customer's order code gives 404. Staff names are not shown to customers (step history shows
  what happened and when, not who).
- **Customer orders go straight onto the line** as NORMAL priority; a material shortage is accepted
  (the planner sees "Material out of stock"), and stock levels are not shown to customers.
- **Demo:** account `customer` / `demo` for Lakeside Medical Centre. Reset demo data removes
  self-signed-up customer accounts (their customers are reset too) and recreates the demo one.
- Staff Users page lists customer accounts (Customer · organisation) with Deactivate and Delete,
  not Edit (a customer account's role and link are fixed).
