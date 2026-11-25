# Production Tracker

A manufacturing order tracker for an implant production line. It follows each order through its
workflow steps, reserves material when a step starts and records actual consumption when it
completes, and keeps an append-only trail of every order change and stock movement (who, what,
when). A dashboard shows KPIs, work in progress per step, late and at-risk orders, low stock and
recent activity. This is a prototype backed by a local SQLite file.

![Dashboard](docs/screenshots/dashboard.png)

More screens: [production board](docs/screenshots/board.png) ·
[order detail with a rework loop](docs/screenshots/order-detail.png) ·
[resources](docs/screenshots/resources.png).

## Run

**Hosted:** coming soon.

**Docker** (no configuration needed):

```bash
docker compose up --build
```

Then open http://localhost:3000. The container re-seeds the demo data on every start
(`SEED_MODE=always`), so the `app-data` volume only keeps your changes between restarts if you set
`SEED_MODE=if-empty` — uncomment the `environment:` lines in `docker-compose.yml`:

```yaml
    environment:
      SEED_MODE: if-empty
```

**Node 20:**

```bash
npm ci
npm run dev
```

Then open http://localhost:3000. The database (`./data/app.db`) is created and migrated on startup
and seeded on the first start (it keeps your data after that). No environment variables are required. Optional: `DB_PATH`, `SEED_MODE`, `PORT`.

Use **Reset demo data** in the sidebar any time to start over.

## Test

```bash
npm test            # unit and integration tests (Vitest)
npm run test:e2e    # end-to-end tests (Playwright; builds the app and starts it on a throwaway DB)
```

Also: `npm run lint` and `npm run typecheck`. For the first e2e run you may need
`npx playwright install chromium`.

## Project structure

Modular monolith (Next.js 15, React 19, SQLite via better-sqlite3 and Drizzle):

```
src/
  app/            Next.js routes, layout and server actions
  components/     UI components
  modules/
    production/   orders, workflow steps and status rules
    inventory/    resources, stock levels, reservations, restock
    traceability/ append-only order event log
  shared/         DB client, formatting, common helpers
  seed/           demo data
drizzle/          SQL migrations
tests/            unit, integration and e2e tests
```

## Docs

- [One-page summary](docs/SUMMARY.md) ([PDF](docs/SUMMARY.pdf)): requirements, functional
  specification, design, user manual. Regenerate the PDF with `npm run docs:summary`.
- [Decision log](docs/DECISIONS.md): architecture decision records ADR-1 to ADR-18.
- [AI usage](docs/AI_USAGE.md): how AI tools were used, what the human decided, how output was
  checked, known limitations.
- [Design spec](docs/superpowers/specs/2026-11-25-manufacturing-tracker-design.md) and
  [implementation plan](docs/superpowers/plans/2026-11-25-manufacturing-tracker.md).
