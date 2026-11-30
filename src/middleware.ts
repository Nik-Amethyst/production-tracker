import { NextResponse, type NextRequest } from 'next/server';

/**
 * Runs before every page (not static assets or the health check):
 *
 * 1. **Content Security Policy with a per-request nonce** (OWASP A02/A05, ADR-31). Next reads the
 *    policy from the request headers and puts the nonce on its own scripts, so only scripts this
 *    server rendered run. Styles allow inline: Recharts and the dialogs position with style
 *    attributes, and a style cannot run code.
 * 2. **Early redirect to /login** when there is no session cookie at all (ADR-30). It does not
 *    check the session (no database here): the (app) layout and every server action do that.
 */
/** Google's way in and back (ADR-44) is public too: the callback checks everything itself. */
const PUBLIC = ['/login', '/signup', '/signup/google', '/auth/google', '/auth/google/callback'];

export function contentSecurityPolicy(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  // A server action (POST with a Next-Action header) is not redirected: it checks the session
  // itself and answers "Your session has ended", which the page can show; a redirect it cannot.
  const isAction = req.method === 'POST' && req.headers.has('next-action');
  if (!PUBLIC.includes(pathname) && !isAction && !req.cookies.has('session')) {
    const url = req.nextUrl.clone();
    const next = pathname + search;
    url.pathname = '/login';
    url.search = next === '/' ? '' : `?next=${encodeURIComponent(next)}`;
    return NextResponse.redirect(url);
  }

  const nonce = btoa(crypto.randomUUID());
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');
  const headers = new Headers(req.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  // HSTS only means something over HTTPS; behind a TLS proxy it tells browsers to stay there.
  if (req.headers.get('x-forwarded-proto') === 'https') {
    res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return res;
}

export const config = {
  // Every page, including /login (it needs the CSP too). Not the health check, Next's static
  // assets or the favicon. Prefetches skip it: they reuse the page's policy.
  matcher: [
    {
      source: '/((?!api/health|_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
