import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Pin the tracing root to this project, so a lockfile in a parent folder can't change the
  // standalone layout (or trigger Next's "inferred your workspace root" warning).
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ['better-sqlite3'],
};

export default nextConfig;
