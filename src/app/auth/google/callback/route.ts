import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/shared/db/client';
import { linkGoogle, logSecurityEvent, signInWithGoogle, startGoogleSignUp } from '@/modules/identity';
import { safeNext } from '@/lib/safe-next';
import { GOOGLE_SIGN_UP_COOKIE, GOOGLE_STATE_COOKIE, checkIdToken, exchangeCode, googleConfig, redirectUriFor, type GoogleErrorCode, type OAuthState } from '@/lib/google-oauth';
import { requestOrigin } from '@/lib/request-origin';
import { currentUser, setSessionCookie } from '@/lib/session';
import { PORTAL_HOME } from '@/lib/home';

/**
 * The browser's copy of what we sent to Google. A cookie can be edited by its owner, so every field
 * is checked again here: `next` goes back through safeNext, `mode` is one of two values.
 */
function readState(raw: string | undefined): OAuthState | null {
  try {
    const s = JSON.parse(raw ?? '') as Record<string, unknown>;
    if (typeof s.state !== 'string' || typeof s.nonce !== 'string' || typeof s.verifier !== 'string') return null;
    return {
      state: s.state, nonce: s.nonce, verifier: s.verifier,
      next: safeNext(typeof s.next === 'string' ? s.next : '/'), mode: s.mode === 'link' ? 'link' : 'signin',
    };
  } catch {
    return null;
  }
}

/**
 * Back from Google (ADR-44). Checks the state against this browser's cookie, trades the code for
 * the ID token and checks it, then: a linked customer is signed in; a new person goes on to name
 * their hospital (/signup/google); in link mode, Google is linked to the signed-in customer.
 */
export async function GET(req: NextRequest) {
  const origin = requestOrigin(req);
  const jar = await cookies();
  const saved = readState(jar.get(GOOGLE_STATE_COOKIE)?.value);
  jar.delete({ name: GOOGLE_STATE_COOKIE, path: '/auth/google' });
  const p = req.nextUrl.searchParams;
  const cfg = googleConfig();
  const linking = saved?.mode === 'link';
  const fail = (code: GoogleErrorCode, why?: string) => {
    // A refused Google sign-in goes in the security log like a wrong password (OWASP A09); a
    // cancel or a server without Google is not an attack.
    if (why) {
      try {
        logSecurityEvent(getDb(), { type: 'SIGN_IN_FAILED', actor: null, detail: `Google: ${why}` }, new Date());
      } catch (e) {
        console.error('[security] could not log Google failure', e);
      }
    }
    return NextResponse.redirect(new URL(linking ? `${PORTAL_HOME}?google=${code}` : `/login?error=${code}`, origin));
  };

  if (!cfg) return fail('google-off');
  if (p.get('error')) return fail('google-cancelled');
  const code = p.get('code');
  if (!saved || !code || p.get('state') !== saved.state) return fail('google-failed', saved ? 'state did not match' : 'no sign-in in progress');

  const t = await exchangeCode(cfg, { code, verifier: saved.verifier, redirectUri: redirectUriFor(origin) });
  if (!t.ok) return fail('google-failed', 'code exchange refused');
  const now = new Date();
  const who = checkIdToken(t.value, { clientId: cfg.clientId, nonce: saved.nonce, now });
  if (!who.ok) return fail(/verified/.test(who.error.message) ? 'google-unverified' : 'google-failed', who.error.message);

  try {
    const db = getDb();
    if (linking) {
      const user = await currentUser();
      if (!user) return NextResponse.redirect(new URL('/login', origin));
      const r = linkGoogle(db, { userId: user.id, sub: who.value.sub }, now);
      if (r.ok) return NextResponse.redirect(new URL(`${PORTAL_HOME}?google=linked`, origin));
      // Say what actually went wrong: no longer signed in, a staff account (no Google for staff, and
      // their app has no Connect link), or taken by someone else.
      if (r.error.code === 'NOT_FOUND') return NextResponse.redirect(new URL('/login', origin));
      if (r.error.code === 'FORBIDDEN') return NextResponse.redirect(new URL('/', origin));
      return NextResponse.redirect(new URL(`${PORTAL_HOME}?google=google-taken`, origin));
    }
    const s = signInWithGoogle(db, who.value.sub, now);
    if (s.ok) {
      await setSessionCookie(s.value.token, s.value.expiresAt);
      return NextResponse.redirect(new URL(saved.next === '/' ? PORTAL_HOME : saved.next, origin));
    }
    if (s.error.code === 'NOT_ACTIVE') return fail('google-inactive');
    // Nobody uses this Google account yet: sign up, with what Google told us filled in.
    const pending = startGoogleSignUp(db, who.value, now);
    jar.set(GOOGLE_SIGN_UP_COOKIE, pending.token, {
      httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/', expires: pending.expiresAt,
    });
    return NextResponse.redirect(new URL('/signup/google', origin));
  } catch (e) {
    console.error('[google] callback failed', e);
    return fail('google-failed');
  }
}
