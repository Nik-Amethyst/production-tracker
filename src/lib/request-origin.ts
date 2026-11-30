import type { NextRequest } from 'next/server';

/**
 * This site's origin as the browser sees it. Behind a proxy the server listens on another host
 * and port, so x-forwarded-* win when present; APP_URL (see `redirectUriFor`) overrides both.
 */
export function requestOrigin(req: NextRequest): string {
  if (process.env.APP_URL?.trim()) return process.env.APP_URL.trim().replace(/\/+$/, '');
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || req.nextUrl.protocol.replace(':', '');
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim() || req.headers.get('host') || req.nextUrl.host;
  return `${proto}://${host}`;
}
