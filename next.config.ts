import type { NextConfig } from 'next';

/** Sent on every response (OWASP A02, ADR-31). The CSP is per request, in src/middleware.ts. */
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  // Pin the tracing root to this project, so a lockfile in a parent folder can't change the
  // standalone layout (or trigger Next's "inferred your workspace root" warning).
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ['better-sqlite3'],
  // Do not advertise the framework (X-Powered-By: Next.js).
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
