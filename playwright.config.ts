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
  webServer: [
    // Stands in for Google's sign-in (ADR-44), so the whole round trip runs offline.
    { command: 'node tests/e2e/support/fake-google.mjs', url: 'http://localhost:3999/health', reuseExistingServer: false },
    {
      // Workspaces (ADR-53) left by an earlier run would otherwise survive SEED_MODE=always.
      command: 'rm -f data/e2e-workspace-* data/e2e.db.open && npm run build && npm run start:standalone',
      url: 'http://localhost:3000/api/health',
      reuseExistingServer: false,
      timeout: 240_000,
      env: {
        DB_PATH: './data/e2e.db', SEED_MODE: 'always', PORT: '3000',
        GOOGLE_CLIENT_ID: 'e2e-client', GOOGLE_CLIENT_SECRET: 'e2e-secret',
        GOOGLE_AUTH_URL: 'http://localhost:3999/auth', GOOGLE_TOKEN_URL: 'http://localhost:3999/token',
      },
    },
  ],
});
