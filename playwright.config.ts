import { defineConfig, devices } from '@playwright/test';

/**
 * E2E runs against a production build on a throwaway database (data/e2e.db), reseeded on start.
 * One worker, no parallelism: every spec mutates the same SQLite file and resets it first.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    // Signs in once as the demo admin and saves the session for every other spec (ADR-30).
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/admin.json' },
      dependencies: ['setup'],
    },
  ],
  webServer: {
    command: 'npm run build && npm run start:standalone',
    url: 'http://localhost:3000/api/health',
    reuseExistingServer: false,
    timeout: 240_000,
    env: { DB_PATH: './data/e2e.db', SEED_MODE: 'always', PORT: '3000' },
  },
});
