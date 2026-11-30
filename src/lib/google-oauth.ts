import { createHash, randomBytes } from 'node:crypto';
import { err, ok, type Result } from '@/shared/result';
import type { GoogleIdentity } from '@/modules/identity';

/**
 * Sign in with Google (ADR-44): OpenID Connect's authorization-code flow with PKCE, written out
 * rather than pulled in as a library, because it is three small steps.
 *
 * 1. `authorizeUrl` sends the browser to Google with a random `state` (ties the answer to this
 *    browser: CSRF), `nonce` (ties the ID token to this request: replay) and a PKCE challenge.
 * 2. `exchangeCode` trades the one-time code for tokens, server to server, with the client secret
 *    and the PKCE verifier.
 * 3. `checkIdToken` reads who it is. The token came straight from Google's token endpoint over
 *    TLS, so OpenID Connect Core 3.1.3.7 lets the client skip the signature check; it still checks
 *    the issuer, audience, expiry, nonce and that Google verified the email.
 */
export type GoogleConfig = { clientId: string; clientSecret: string; authUrl: string; tokenUrl: string };

/** Off until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set. The URLs are overridable for tests. */
export function googleConfig(env: Record<string, string | undefined> = process.env): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const authUrl = env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
  const tokenUrl = env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  // The ID token is trusted because it comes straight from the token endpoint over TLS, so an
  // override must be HTTPS too; plain http only to this machine (the e2e stand-in for Google).
  if (!safeEndpoint(authUrl) || !safeEndpoint(tokenUrl)) {
    // Once per process: this runs on every sign-in page view.
    if (!warnedUnsafe) console.error('[google] GOOGLE_AUTH_URL and GOOGLE_TOKEN_URL must be https (or http://localhost): Google sign-in is off');
    warnedUnsafe = true;
    return null;
  }
  return { clientId, clientSecret, authUrl, tokenUrl };
}

let warnedUnsafe = false;

function safeEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
  } catch {
    return false;
  }
}

/** Between leaving for Google and coming back (path /auth/google, 10 minutes). */
export const GOOGLE_STATE_COOKIE = 'g_oauth';
/** A Google sign-in that still has to name its hospital (`startGoogleSignUp`). */
export const GOOGLE_SIGN_UP_COOKIE = 'g_signup';

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const random = () => randomBytes(32).toString('base64url');

/** What the browser keeps (in a short-lived cookie) between leaving for Google and coming back. */
export type OAuthState = { state: string; nonce: string; verifier: string; next: string; mode: 'signin' | 'link' };

export function newOAuthState(next: string, mode: OAuthState['mode']): OAuthState {
  return { state: random(), nonce: random(), verifier: random(), next, mode };
}

export function authorizeUrl(cfg: GoogleConfig, s: OAuthState, redirectUri: string): string {
  const url = new URL(cfg.authUrl);
  url.search = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state: s.state,
    nonce: s.nonce,
    code_challenge: createHash('sha256').update(s.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return url.toString();
}

/** The ID token for this code, or why not. Never throws: a network failure is an answer too. */
export async function exchangeCode(
  cfg: GoogleConfig, input: { code: string; verifier: string; redirectUri: string }, fetchImpl: typeof fetch = fetch,
): Promise<Result<string>> {
  try {
    const res = await fetchImpl(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({
        code: input.code, client_id: cfg.clientId, client_secret: cfg.clientSecret,
        redirect_uri: input.redirectUri, grant_type: 'authorization_code', code_verifier: input.verifier,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({})) as { id_token?: unknown; error?: unknown };
    if (!res.ok || typeof body.id_token !== 'string') {
      console.error('[google] token exchange failed', res.status, typeof body.error === 'string' ? body.error : '');
      return err('INVALID_INPUT', 'Google did not confirm the sign-in. Try again.');
    }
    return ok(body.id_token);
  } catch (e) {
    console.error('[google] token exchange failed', e);
    return err('INVALID_INPUT', 'Could not reach Google. Try again.');
  }
}

/** Who the ID token says signed in, after checking it is for us, fresh, this request's, and verified. */
export function checkIdToken(idToken: string, expect: { clientId: string; nonce: string; now: Date }): Result<GoogleIdentity> {
  const bad = (why: string) => {
    console.error(`[google] ID token refused: ${why}`);
    return err('INVALID_INPUT', 'Google did not confirm the sign-in. Try again.');
  };
  let c: Record<string, unknown>;
  try {
    const part = idToken.split('.')[1];
    c = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    return bad('not a JWT');
  }
  if (!ISSUERS.includes(String(c.iss))) return bad('issuer');
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(expect.clientId)) return bad('audience');
  if (typeof c.exp !== 'number' || c.exp * 1000 <= expect.now.getTime()) return bad('expired');
  if (c.nonce !== expect.nonce) return bad('nonce');
  if (typeof c.sub !== 'string' || !c.sub) return bad('no subject');
  if (typeof c.email !== 'string' || !c.email) return err('INVALID_INPUT', 'Your Google account has no email address.');
  if (c.email_verified !== true && c.email_verified !== 'true') {
    return err('INVALID_INPUT', 'Google has not verified this email address. Verify it with Google, then try again.');
  }
  const name = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : c.email.split('@')[0];
  return ok({ sub: c.sub, email: c.email.toLowerCase(), name });
}

/** Where Google sends the browser back: APP_URL when set (behind a proxy), else this request's origin. */
export function redirectUriFor(requestOrigin: string, env: Record<string, string | undefined> = process.env): string {
  const base = (env.APP_URL?.trim() || requestOrigin).replace(/\/+$/, '');
  return `${base}/auth/google/callback`;
}

/** Messages for /login?error=…, so the callback can redirect without putting text in the URL. */
export const GOOGLE_ERRORS = {
  'google-off': 'Sign in with Google is not set up on this server.',
  'google-cancelled': 'Google sign-in was cancelled.',
  'google-failed': 'Google did not confirm the sign-in. Try again.',
  'google-unverified': 'Google has not verified that email address. Verify it with Google, then try again.',
  'google-inactive': 'This account is turned off. Ask the manufacturer to turn it back on.',
  'google-taken': 'That Google account is already linked to another account.',
  'google-expired': 'Your Google sign-in has expired. Continue with Google again.',
} as const;
export type GoogleErrorCode = keyof typeof GOOGLE_ERRORS;
