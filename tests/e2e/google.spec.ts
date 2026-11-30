import { expect, test, type Page } from '@playwright/test';
import { resetDemoAsAdmin, signedOut, signInAs } from './helpers';

/** Sign in with Google for customers (ADR-44), against the stand-in Google (support/fake-google.mjs). */
test.use(signedOut);
test.beforeEach(async ({ browser }) => { await resetDemoAsAdmin(browser); });

/** On "Google": pick the account by email, as on Google's account chooser. */
async function chooseGoogleAccount(page: Page, email: string, name = '') {
  await expect(page.getByRole('heading', { name: 'Choose an account' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  if (name) await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
}

test('a new surgeon signs up with Google, names their hospital once, then signs in with one click', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseGoogleAccount(page, 'pim@riverside.example', 'Dr. Pim');

  await expect(page).toHaveURL('/signup/google');
  await expect(page.getByTestId('google-email')).toHaveText('pim@riverside.example');
  await expect(page.getByLabel('Your name')).toHaveValue('Dr. Pim');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('form').getByRole('alert')).toHaveText('Enter your hospital or clinic name');
  await page.getByLabel('Hospital or clinic').fill('Riverside Bone Clinic');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL('/portal');
  await expect(page.getByTestId('portal-customer')).toHaveText('Riverside Bone Clinic');
  await expect(page.getByTestId('signed-in-user')).toContainText('Dr. Pim');
  await expect(page.getByTestId('google-linked')).toBeVisible();

  await signOut(page);
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseGoogleAccount(page, 'pim@riverside.example');
  await expect(page).toHaveURL('/portal');
  await expect(page.getByTestId('portal-customer')).toHaveText('Riverside Bone Clinic');
});

test('an existing customer connects Google, then signs in with it and sees their own orders', async ({ page }) => {
  await signInAs(page, 'Customer');
  await page.getByTestId('connect-google').click();
  await chooseGoogleAccount(page, 'mali@lakeside.example');
  await expect(page.getByText('Google connected: you can now sign in with Google.')).toBeVisible();
  await expect(page.getByTestId('google-linked')).toBeVisible();
  await expect(page.getByTestId('connect-google')).toHaveCount(0);

  await signOut(page);
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseGoogleAccount(page, 'mali@lakeside.example');
  await expect(page).toHaveURL('/portal');
  await expect(page.getByTestId('portal-customer')).toHaveText('Lakeside Medical Centre');
  await expect(page.getByTestId('signed-in-user')).toContainText('Dr. Mali');
});

test('a cancelled or unverified Google sign-in goes back to sign-in and says why', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await page.getByRole('link', { name: 'Cancel' }).click();
  await expect(page).toHaveURL('/login?error=google-cancelled');
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveText('Google sign-in was cancelled.');

  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await page.getByRole('textbox', { name: 'Email' }).fill('new@unverified.example');
  await page.getByLabel('Email not verified').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toContainText('has not verified');
});

test('the sign-up page without a Google sign-in, or a forged callback, gets nowhere', async ({ page }) => {
  await page.goto('/signup/google');
  await expect(page).toHaveURL('/login?error=google-expired');
  await page.goto('/auth/google/callback?code=x&state=y');
  await expect(page).toHaveURL('/login?error=google-failed');
});

test('a forged callback is logged, and an edited state cookie cannot redirect off-site', async ({ page, browser }) => {
  await page.goto('/auth/google/callback?code=x&state=y');
  await expect(page).toHaveURL('/login?error=google-failed');

  // A Google account with an account here, so the callback uses the cookie's "next".
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseGoogleAccount(page, 'pim@riverside.example', 'Dr. Pim');
  await page.getByLabel('Hospital or clinic').fill('Riverside Bone Clinic');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/portal');
  await signOut(page);

  // Start again, then point the cookie's "next" off-site before coming back.
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  const c = (await page.context().cookies()).find((x) => x.name === 'g_oauth')!;
  const v = JSON.parse(decodeURIComponent(c.value));
  await page.context().addCookies([{ ...c, value: encodeURIComponent(JSON.stringify({ ...v, next: '//evil.example/x' })) }]);
  await chooseGoogleAccount(page, 'pim@riverside.example');
  await expect(page).toHaveURL('http://localhost:3000/portal');

  const admin = await (await browser.newContext({ storageState: 'playwright/.auth/admin.json' })).newPage();
  await admin.goto('/users');
  await expect(admin.getByRole('table', { name: 'Security log' })).toContainText('Google: no sign-in in progress');
});
