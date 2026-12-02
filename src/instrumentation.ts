/** Next.js startup hook: migrate the SQLite db and seed demo data (SEED_MODE=if-empty|always). */
export async function register(): Promise<void> {
  // Written as an if-block (not an early return) so the edge bundle drops the node-only import.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { bootstrapFromEnv, migrateWorkspaces } = await import('./instrumentation-node');
    bootstrapFromEnv();
    migrateWorkspaces();
  }
}
