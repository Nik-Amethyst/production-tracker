import { expect, test, type Page } from '@playwright/test';
import { confirmStart, resetDemoAsAdmin, signedOut, signInAs, signInWithForm } from './helpers';

test.beforeEach(async ({ browser }) => {
  await resetDemoAsAdmin(browser);
});

test.describe('signed out', () => {
  test.use(signedOut);

  test('the sign-in page has only the form: no demo accounts, sign-up link or Google button', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /^Sign in as / })).toHaveCount(0);
    await expect(page.getByText('Demo account')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Create a customer account' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveCount(0);
    // Sign-up itself still works at its own address.
    await expect((await page.goto('/signup'))!.status()).toBe(200);
    await page.goto('/login');
    // The other accounts still sign in by typing them.
    await signInWithForm(page, 'planner');
    await expect(page.getByTestId('signed-in-user')).toContainText('Arthit');
  });

  test('any page sends you to sign in, then back where you were', async ({ page }) => {
    await page.goto('/board');
    await expect(page).toHaveURL(/\/login\?next=%2Fboard$/);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('wrong');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Wrong username or password.')).toBeVisible();
    await page.getByLabel('Password').fill('demo');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/board$/);
    await expect(page.getByTestId('signed-in-user')).toContainText('Ploy');
  });

  for (const next of ['//evil.example', '/%09/evil.example']) {
    test(`a ?next= pointing at another site is ignored: ${next}`, async ({ page }) => {
      await page.goto(`/login?next=${next}`);
      await signInWithForm(page, 'planner');
      await expect(page).toHaveURL('http://localhost:3000/');
    });
  }

  test('signing out ends the session', async ({ page }) => {
    await signInAs(page, 'Planner');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/login/);
  });

  test('a click after the session cookie is gone says so instead of failing', async ({ page, context }) => {
    await signInAs(page, 'QA');
    await page.goto('/lots?lot=TI64-2611-A');
    await context.clearCookies();
    await page.getByRole('button', { name: /Put on hold/ }).first().click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('textbox').fill('Suspect powder');
    await dialog.getByRole('button', { name: 'Put on hold' }).click();
    await expect(page.getByText('Your session has ended. Sign in again.')).toBeVisible();
  });

  test('the CSV export needs a session', async ({ request }) => {
    const res = await request.get('/lots/export?lot=AR-2611-A', { maxRedirects: 0 });
    expect(res.status()).toBe(307);
  });
});

const qcColumn = (page: Page) => page.getByRole('region', { name: /^Quality Inspection \d+\/\d+$/ });
const cncColumn = (page: Page) => page.getByRole('region', { name: /^CNC Finishing \d+\/\d+$/ });

test.describe('roles', () => {
  test.use(signedOut);

  test('an operator runs ordinary steps but not inspection, orders, setup or users', async ({ page }) => {
    await signInAs(page, 'Operator');
    await expect(page.getByTestId('signed-in-user')).toContainText('Nok');
    await expect(page.getByRole('button', { name: 'New order' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Change demo data' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Users' })).toHaveCount(0);

    await page.goto('/board');
    await expect(cncColumn(page).getByRole('button', { name: /^Start ORD-/ }).first()).toBeVisible();
    await expect(qcColumn(page).getByRole('button')).toHaveCount(0);

    await page.goto('/orders/ORD-0008');
    await expect(page.getByRole('button', { name: /Cancel order/ })).toHaveCount(0);
    await page.goto('/setup/stations');
    await expect(page.getByRole('button', { name: 'New station' })).toHaveCount(0);
    await page.goto('/users');
    await expect(page.getByText('Your role (Operator) cannot manage users.')).toBeVisible();
  });

  test('the step an operator starts is recorded under their name', async ({ page }) => {
    await signInAs(page, 'Operator');
    await page.goto('/board');
    const start = cncColumn(page).getByRole('list', { name: 'Waiting' }).getByRole('button', { name: /^Start ORD-/ }).first();
    const code = (await start.getAttribute('aria-label'))!.replace('Start ', '');
    await start.click();
    const who = await confirmStart(page);
    await expect(page.getByText(`${code} started — ${who}`)).toBeVisible();
    await page.goto(`/orders/${code}`);
    // Nok (the signed-in operator) recorded it; the person chosen is who does the step (ADR-32).
    const timeline = page.getByRole('region', { name: 'Timeline' });
    await expect(timeline.getByText('Nok').first()).toBeVisible();
    await expect(timeline.getByText(`Started CNC Finishing — ${who}`)).toBeVisible();
  });

  test('QA runs inspection and holds lots, but cannot create orders', async ({ page }) => {
    await signInAs(page, 'QA');
    await page.goto('/board');
    await expect(qcColumn(page).getByRole('button', { name: /^(Start|Pass) ORD-/ }).first()).toBeVisible();
    await expect(cncColumn(page).getByRole('button')).toHaveCount(0);
    await page.goto('/lots?lot=TI64-2611-A');
    await expect(page.getByRole('button', { name: /Put on hold/ }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'New order' })).toHaveCount(0);
  });

  test('a planner sees receipts and setup controls but not the board buttons', async ({ page }) => {
    await signInAs(page, 'Planner');
    await expect(page.getByRole('button', { name: 'New order' })).toBeVisible();
    await page.goto('/receipts');
    await expect(page.getByRole('link', { name: 'New receipt' })).toBeVisible();
    await page.goto('/board');
    await expect(cncColumn(page).getByRole('button')).toHaveCount(0);
  });

  test('the server refuses a change once the role is gone, even with the button still on screen', async ({ page, browser }) => {
    await signInAs(page, 'QA');
    await page.goto('/lots?lot=TI64-2611-A');
    const hold = page.getByRole('button', { name: /Put on hold/ }).first();
    await expect(hold).toBeVisible();

    // Meanwhile an admin makes the QA user an operator, which ends their session.
    const admin = await browser.newContext({ storageState: 'playwright/.auth/admin.json' });
    const a = await admin.newPage();
    const setQaRole = async (role: string) => {
      await a.goto('/users');
      await a.getByRole('button', { name: 'Edit qa' }).click();
      await a.getByRole('dialog').getByLabel('Role').selectOption(role);
      await a.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
      await expect(a.getByText('qa saved')).toBeVisible();
    };
    await setQaRole('OPERATOR');

    await hold.click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByRole('textbox').fill('Suspect powder');
    await dialog.getByRole('button', { name: 'Put on hold' }).click();
    await expect(page.getByText('Your session has ended. Sign in again.')).toBeVisible();

    // Users survive Reset demo: put the demo account back for the other specs.
    await setQaRole('QA');
    await admin.close();
  });
});
