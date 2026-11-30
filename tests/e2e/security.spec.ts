import { expect, test, type Page } from '@playwright/test';
import { signedOut } from './helpers';

/** Collect Content Security Policy violations the page reports (OWASP A02, ADR-31). */
function cspViolations(page: Page): string[] {
  const seen: string[] = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) seen.push(m.text()); });
  return seen;
}

test('every page carries the security headers and a fresh CSP nonce', async ({ request }) => {
  const a = await request.get('/');
  const b = await request.get('/');
  const h = a.headers();
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(h['x-powered-by']).toBeUndefined();
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['content-security-policy']).toContain("object-src 'none'");
  const nonce = (csp: string) => csp.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce(h['content-security-policy'])).toBeTruthy();
  expect(nonce(b.headers()['content-security-policy'])).not.toBe(nonce(h['content-security-policy']));
});

test('the main pages run under the CSP without violations', async ({ page }) => {
  const violations = cspViolations(page);
  for (const path of ['/', '/board', '/orders/ORD-0008', '/resources/ARGON', '/users']) {
    await page.goto(path, { waitUntil: 'networkidle' });
  }
  await page.goto('/board');
  await page.getByRole('button', { name: 'New order' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(violations).toEqual([]);
});

test.describe('signed out', () => {
  test.use(signedOut);
  test('the login page has the CSP too, and signing in works under it', async ({ page }) => {
    const violations = cspViolations(page);
    const res = await page.goto('/login');
    expect(res!.headers()['content-security-policy']).toContain("script-src 'self' 'nonce-");
    await page.getByRole('button', { name: /^Sign in as Admin\b/ }).click();
    await expect(page.getByTestId('signed-in-user')).toContainText('Ploy');
    expect(violations).toEqual([]);
  });
});

test.describe('customer side (1 Dec review)', () => {
  test.use(signedOut);

  test('sign-up, the Google hand-off and the portal carry the headers; the portal runs under the CSP', async ({ page, request }) => {
    for (const path of ['/signup', '/login?error=google-cancelled']) {
      const h = (await request.get(path)).headers();
      expect(h['content-security-policy'], path).toContain("script-src 'self' 'nonce-");
      expect(h['x-frame-options'], path).toBe('DENY');
    }
    // Leaving for Google: a redirect, with the state cookie HttpOnly and scoped to /auth/google.
    const res = await request.get('/auth/google', { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers()['location']).toMatch(/^http:\/\/localhost:3999\/auth\?.*code_challenge_method=S256/);
    const cookie = res.headers()['set-cookie'];
    expect(cookie).toMatch(/^g_oauth=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/auth\/google/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const violations = cspViolations(page);
    await page.goto('/login');
    await page.getByRole('button', { name: /^Sign in as Customer\b/ }).click();
    await expect(page.getByTestId('signed-in-user')).toBeVisible();
    for (const path of ['/portal', '/portal/board', '/portal/orders', '/portal/orders/ORD-0014', '/portal/orders/new']) {
      await page.goto(path, { waitUntil: 'networkidle' });
    }
    await page.goto('/portal/orders/ORD-0014');
    await page.getByRole('button', { name: 'Ask for changes' }).click();
    await expect(page.getByLabel('What should change?')).toBeVisible();
    expect(violations).toEqual([]);
  });
});
