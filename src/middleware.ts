import { NextResponse, type NextRequest } from 'next/server';

/**
 * Early redirect to /login when there is no session cookie at all (ADR-30). It does not check the
 * session itself (no database here): the (app) layout and every server action do that.
 */
export function middleware(req: NextRequest) {
  if (req.cookies.has('session')) return NextResponse.next();
  const url = req.nextUrl.clone();
  const next = req.nextUrl.pathname + req.nextUrl.search;
  url.pathname = '/login';
  url.search = next === '/' ? '' : `?next=${encodeURIComponent(next)}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except the login page, the health check, Next's assets and the favicon.
  matcher: ['/((?!login|api/health|_next/|favicon.ico).*)'],
};
