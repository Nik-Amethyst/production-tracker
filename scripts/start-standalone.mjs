// Runs the `output: 'standalone'` build the way the container does: `next start` does not serve
// standalone output, and the standalone server needs static assets, public/ and the migrations
// copied next to it.
import { cpSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/** server.js sits at the standalone root, or nested under the project's path relative to the
 *  inferred workspace root (when a lockfile exists in a parent directory). */
function findServerDir(dir, depth = 0) {
  if (existsSync(path.join(dir, 'server.js'))) return dir;
  if (depth > 6) return null;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const sub = path.join(dir, name);
    if (statSync(sub).isDirectory()) {
      const found = findServerDir(sub, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const out = findServerDir('.next/standalone');
if (!out) throw new Error('No standalone server.js found — run `npm run build` first.');
cpSync('.next/static', path.join(out, '.next/static'), { recursive: true });
if (existsSync('public')) cpSync('public', path.join(out, 'public'), { recursive: true });
// Migrations are read from process.cwd()/drizzle; server.js chdirs into its own directory.
cpSync('drizzle', path.join(out, 'drizzle'), { recursive: true });

// server.js chdirs to its own directory, so resolve a relative DB_PATH against the project root.
// With no DB_PATH, use the project's data/app.db: the server's own default would land inside
// .next/standalone, which every build replaces.
// Settings such as GOOGLE_CLIENT_ID (ADR-44) can live in .env.local (git-ignored); the shell wins.
if (existsSync('.env.local')) {
  const shell = { ...process.env };
  process.loadEnvFile('.env.local');
  Object.assign(process.env, shell);
}
const env = { ...process.env, DB_PATH: process.env.DB_PATH ?? 'data/app.db' };
if (env.DB_PATH && env.DB_PATH !== ':memory:') env.DB_PATH = path.resolve(env.DB_PATH);

const child = spawn(process.execPath, [path.join(out, 'server.js')], { stdio: 'inherit', env });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
