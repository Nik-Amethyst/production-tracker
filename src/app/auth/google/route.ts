import { NextResponse, type NextRequest } from 'next/server';
import { GOOGLE_STATE_COOKIE, authorizeUrl, googleConfig, newOAuthState, redirectUriFor } from '@/lib/google-oauth';
import { requestOrigin } from '@/lib/request-origin';
import { safeNext } from '@/lib/safe-next';

/**
 * Leave for Google (ADR-44). `?mode=link` links Google to the signed-in customer instead of
 * signing in. The state, nonce and PKCE verifier wait in a 10-minute cookie only the callback reads.
 */
export function GET(req: NextRequest) {
  const origin = requestOrigin(req);
  const cfg = googleConfig();
  if (!cfg) return NextResponse.redirect(new URL('/login?error=google-off', origin));
  const p = req.nextUrl.searchParams;
  const s = newOAuthState(safeNext(p.get('next') ?? undefined), p.get('mode') === 'link' ? 'link' : 'signin');
  let to: string;
  try {
    to = authorizeUrl(cfg, s, redirectUriFor(origin));
  } catch (e) {
    console.error('[google] could not build the sign-in address', e);
    return NextResponse.redirect(new URL('/login?error=google-failed', origin));
  }
  const res = NextResponse.redirect(to);
  res.cookies.set(GOOGLE_STATE_COOKIE, JSON.stringify(s), {
    httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/auth/google', maxAge: 600,
  });
  return res;
}
