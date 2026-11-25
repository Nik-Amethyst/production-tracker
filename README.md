# Production Tracker

A manufacturing order tracker for an implant production line. It follows each order through its
workflow steps, reserves and consumes inventory (raw materials, consumables) as steps complete, and
records a traceability trail of who did what and which lots went into which order. A dashboard shows
KPIs, work in progress, late or blocked orders, and recent activity. This is a prototype backed by a
local SQLite file.

![Dashboard](docs/screenshots/dashboard.png)

_Screenshot placeholder: `docs/screenshots/dashboard.png` will be added later._

## Run

**Hosted:** coming soon.

**Docker** (no configuration needed):

```bash
docker compose up --build
```

Then open http://localhost:3000. Data lives in the `app-data` volume.

**Node 20:**

```bash
npm ci
npm run dev
```

Then open http://localhost:3000. The database (`./data/app.db`) is created, migrated and seeded on
startup. No environment variables are required. Optional: `DB_PATH`, `SEED_MODE`, `PORT`.

Demo data resets on container start; use **Reset demo data** in the sidebar any time.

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
    traceability/ event ledger and lot/operator trail
  shared/         DB client, formatting, common helpers
  seed/           demo data
drizzle/          SQL migrations
tests/            unit, integration and e2e tests
```

## Docs

See `docs/` for the design spec and implementation plan (`docs/superpowers/`), plus `DECISIONS.md`,
`AI_USAGE.md` and `SUMMARY.md` (some of these are still being written).
