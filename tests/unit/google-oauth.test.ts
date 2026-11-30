import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { authorizeUrl, checkIdToken, exchangeCode, googleConfig, newOAuthState, redirectUriFor } from '@/lib/google-oauth';

/** Sign in with Google (ADR-44): the parts that decide whether to trust what comes back. */
const cfg = googleConfig({ GOOGLE_CLIENT_ID: 'client-1', GOOGLE_CLIENT_SECRET: 'secret' })!;
const now = new Date('2026-11-30T05:00:00Z');
const jwt = (claims: Record<string, unknown>) =>
  ['{"alg":"RS256"}', JSON.stringify(claims), 'sig'].map((p, i) => (i < 2 ? Buffer.from(p).toString('base64url') : p)).join('.');
const good = {
  iss: 'https://accounts.google.com', aud: 'client-1', exp: now.getTime() / 1000 + 300, nonce: 'n-1',
  sub: '1234', email: 'Mali@Lakeside.example', email_verified: true, name: 'Dr. Mali',
};
const check = (claims: Record<string, unknown>) => checkIdToken(jwt(claims), { clientId: 'client-1', nonce: 'n-1', now });

describe('googleConfig', () => {
  it('is off until both the client id and secret are set', () => {
    expect(googleConfig({})).toBeNull();
    expect(googleConfig({ GOOGLE_CLIENT_ID: 'x' })).toBeNull();
    expect(cfg.authUrl).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(cfg.tokenUrl).toBe('https://oauth2.googleapis.com/token');
  });
  it('refuses endpoint overrides that are not https, except http to this machine (the e2e stand-in)', () => {
    const base = { GOOGLE_CLIENT_ID: 'c', GOOGLE_CLIENT_SECRET: 's' };
    expect(googleConfig({ ...base, GOOGLE_TOKEN_URL: 'http://evil.example/token' })).toBeNull();
    expect(googleConfig({ ...base, GOOGLE_AUTH_URL: 'javascript:alert(1)' })).toBeNull();
    expect(googleConfig({ ...base, GOOGLE_TOKEN_URL: 'not a url' })).toBeNull();
    expect(googleConfig({ ...base, GOOGLE_TOKEN_URL: 'http://localhost:3999/token' })?.tokenUrl).toBe('http://localhost:3999/token');
    expect(googleConfig({ ...base, GOOGLE_TOKEN_URL: 'https://idp.example/token' })?.tokenUrl).toBe('https://idp.example/token');
  });
});

describe('authorizeUrl', () => {
  it('asks for openid email profile with state, nonce and an S256 PKCE challenge of the verifier', () => {
    const s = newOAuthState('/portal/orders', 'signin');
    const u = new URL(authorizeUrl(cfg, s, 'http://localhost:3000/auth/google/callback'));
    const q = Object.fromEntries(u.searchParams);
    expect(q).toMatchObject({
      client_id: 'client-1', redirect_uri: 'http://localhost:3000/auth/google/callback', response_type: 'code',
      scope: 'openid email profile', state: s.state, nonce: s.nonce, code_challenge_method: 'S256',
    });
    expect(q.code_challenge).toBe(createHash('sha256').update(s.verifier).digest('base64url'));
    // Fresh secrets every time.
    expect(newOAuthState('/', 'signin').state).not.toBe(s.state);
  });
});

describe('checkIdToken', () => {
  it('reads who signed in, with the email in lower case', () => {
    expect(check(good)).toEqual({ ok: true, value: { sub: '1234', email: 'mali@lakeside.example', name: 'Dr. Mali' } });
  });
  it.each([
    ['another issuer', { iss: 'https://evil.example' }],
    ['another app (audience)', { aud: 'client-2' }],
    ['an expired token', { exp: now.getTime() / 1000 - 1 }],
    ['another request (nonce)', { nonce: 'n-2' }],
    ['no subject', { sub: '' }],
    ['an email Google has not verified', { email_verified: false }],
  ])('refuses %s', (_, change) => {
    expect(check({ ...good, ...change }).ok).toBe(false);
  });
  it('refuses something that is not a JWT', () => {
    expect(checkIdToken('nonsense', { clientId: 'client-1', nonce: 'n-1', now }).ok).toBe(false);
  });
  it('says why when the email is not verified', () => {
    const r = check({ ...good, email_verified: false });
    expect(!r.ok && r.error.message).toMatch(/not verified/);
  });
});

describe('exchangeCode', () => {
  const input = { code: 'c', verifier: 'v', redirectUri: 'http://x/auth/google/callback' };
  it('posts the code, secret and PKCE verifier and returns the ID token', async () => {
    let sent: URLSearchParams | undefined;
    const fake = (async (_url: string, init: RequestInit) => {
      sent = init.body as URLSearchParams;
      return new Response(JSON.stringify({ id_token: 'tok' }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await exchangeCode(cfg, input, fake)).toEqual({ ok: true, value: 'tok' });
    expect(Object.fromEntries(sent!)).toMatchObject({ code: 'c', code_verifier: 'v', client_secret: 'secret', grant_type: 'authorization_code' });
  });
  it('answers with an error, never throws, when Google refuses or cannot be reached', async () => {
    const refused = (async () => new Response('{"error":"invalid_grant"}', { status: 400 })) as unknown as typeof fetch;
    const down = (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch;
    expect((await exchangeCode(cfg, input, refused)).ok).toBe(false);
    expect((await exchangeCode(cfg, input, down)).ok).toBe(false);
  });
});

describe('redirectUriFor', () => {
  it('uses APP_URL when set (behind a proxy), else the request origin', () => {
    expect(redirectUriFor('http://localhost:3000', {})).toBe('http://localhost:3000/auth/google/callback');
    expect(redirectUriFor('http://10.0.0.5:3000', { APP_URL: 'https://tracker.example/' })).toBe('https://tracker.example/auth/google/callback');
  });
});
