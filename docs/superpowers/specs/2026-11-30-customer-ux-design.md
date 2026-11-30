# Customer portal UX — design (30 Nov 2026)

**Ask.** Research the best UX/UI for customers and keep every function the brief requires. The
human asked for no questions, so the calls below are the AI's (ADR-42).

**Why.** A clinic opens the portal to answer two questions: is my order on time, and where is it?
Research (docs/RESEARCH.md, "The customer's view") puts order status, the expected date and the
stages first, tracks implants per case, and makes reordering easy.

**Approaches considered.**
1. *Restyle only* (colours, spacing): cheap, but leaves the answer to "is it on time?" buried.
2. *Customer-first content on the same shell* (chosen): keep the sidebar app and every page, change
   what each page leads with. Small, testable, keeps the brief's four abilities.
3. *A separate customer app* (tracking-page style, no board): closest to consumer tracking, but
   drops the brief's "orders at each step" view or duplicates it.

**Design.**
- On-time status (On track / At risk / Late / Finished / Cancelled) on every order and item, from
  the existing late and at-risk rules; a customer order takes its worst unfinished item.
- Dashboard: key figures, then a card per active order (case, status, needed-by, each item's step
  bar and step x of n), then the by-step chart (only steps holding their orders, link to the
  board), needs attention and recent activity labelled with product and case.
- Order pages: status badge in the title, "where it is" with step x of n and a step bar on top.
- Order again: New order prefilled from one of their orders; date and case chosen afresh.

**Non-goals.** Expected finish date (no duration model), notifications, design approval (a
process change for the client to decide).

**Left to the builder.** Visual details within the existing tokens and components.
