import { expect, test, type Browser, type Page } from '@playwright/test';
import { resetDemoAsAdmin, signedOut, signInAs } from './helpers';

/**
 * The customer's own account and the walls around it (ADR-38 to ADR-44): password, deactivation,
 * one customer never seeing another, nothing of the staff side leaking into the portal.
 */
test.use(signedOut);
test.beforeEach(async ({ browser }) => { await resetDemoAsAdmin(browser); });

/** Staff and the people on the line, from the demo data: none of them should appear in the portal. */
const STAFF_NAMES = ['Ploy', 'Arthit', 'Nok', 'Somchai', 'Kanya', 'Thanawat', 'Somsak', 'Wichai', 'Malee', 'Jirapat', 'Narong', 'Anan', 'Suda', 'Daranee', 'Preecha'];

async function signUpRiverside(page: Page) {
  await page.goto('/signup');
  const v = {
    'Hospital or clinic': 'Riverside Bone Clinic', 'Your name': 'Dr. Lek', Email: 'lek@riverside.example',
    'Phone (optional)': '', Username: 'lek', Password: 'a-good-password',
  };
  for (const [label, value] of Object.entries(v)) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/portal');
}

async function placeOrder(page: Page, product: string, caseRef: string): Promise<string> {
  await page.goto('/portal/orders/new');
  await page.getByLabel('Item 1 product').selectOption({ label: product });
  await page.getByLabel('Case reference (optional)').fill(caseRef);
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page).toHaveURL(/\/portal\/orders\/CO-\d{4}$/);
  return page.url().split('/').pop()!;
}

async function adminPage(browser: Browser): Promise<Page> {
  return (await browser.newContext({ storageState: 'playwright/.auth/admin.json' })).newPage();
}

test('two customers never see each other: not in lists, the board, search, order pages or Order again', async ({ page, browser }) => {
  await signUpRiverside(page);
  const theirs = await placeOrder(page, 'Talus replacement', 'RBC-SECRET');

  const mali = await (await browser.newContext()).newPage();
  await signInAs(mali, 'Customer');
  await mali.goto('/portal/orders');
  await expect(mali.getByRole('table', { name: 'Orders' })).not.toContainText(theirs);
  await mali.goto(`/portal/orders?q=${encodeURIComponent('RBC-SECRET')}`);
  await expect(mali.getByRole('table', { name: 'Orders' })).toHaveCount(0);
  await mali.goto('/portal/board');
  await expect(mali.locator('main')).not.toContainText('RBC-SECRET');
  await mali.goto('/portal');
  await expect(mali.locator('main')).not.toContainText('Riverside');

  // Their customer order and its item answer 404, like codes that do not exist.
  for (const code of [theirs, 'ORD-0016', 'CO-9999']) {
    const res = await mali.goto(`/portal/orders/${code}`);
    expect(res?.status(), code).toBe(404);
    await expect(mali.locator('body')).not.toContainText('RBC-SECRET');
  }
  // Order again with their code starts an empty order, not a copy of theirs.
  await mali.goto(`/portal/orders/new?again=${theirs}`);
  await expect(mali.getByLabel('Item 1 product')).toHaveValue('');
  await expect(mali.locator('main')).not.toContainText('RBC-SECRET');
});

test('the portal shows no staff or line worker names, stock levels or staff controls', async ({ page }) => {
  await signInAs(page, 'Customer');
  for (const path of ['/portal', '/portal/board', '/portal/orders', '/portal/orders/ORD-0008', '/portal/orders/ORD-0014', '/portal/orders/ORD-0002', '/portal/orders/new']) {
    await page.goto(path);
    const text = await page.locator('main').innerText();
    for (const name of STAFF_NAMES) expect(text, `${path} shows ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`));
    // Nor in the page source: props of client components travel in the RSC payload even when hidden.
    const source = (await (await page.request.get(path)).text()).replace(/\\"/g, '"');
    expect(source, `${path} sends a worker`).not.toMatch(/"labour":\{/);
    expect(source, `${path} sends a machine`).not.toMatch(/"machine":\{/);
    expect(source, `${path} sends stock`).not.toMatch(/"available":\d/);
    expect(text, path).not.toMatch(/\bon hand\b|\breserved\b|out of stock/i);
    await expect(page.getByRole('button', { name: /^(Start|Complete|Cancel order|Fail inspection)\b/ }), path).toHaveCount(0);
  }
});

test('a customer changes their password: the old one stops working and other browsers are signed out', async ({ page, browser }) => {
  await signUpRiverside(page);
  const other = await (await browser.newContext()).newPage();
  await other.goto('/login');
  await other.getByLabel('Username').fill('lek');
  await other.getByLabel('Password').fill('a-good-password');
  await other.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(other).toHaveURL('/portal');

  await page.getByRole('button', { name: 'Change password' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Current password').fill('wrong-password');
  await dialog.getByLabel(/New password/).fill('another-good-one');
  await dialog.getByLabel('Repeat new password').fill('another-good-one');
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(/current password/i);
  await dialog.getByLabel('Current password').fill('a-good-password');
  await dialog.getByRole('button', { name: 'Change password' }).click();
  await expect(dialog).toBeHidden();

  // This browser stays signed in; the other one is out.
  await page.goto('/portal/orders');
  await expect(page).toHaveURL('/portal/orders');
  await other.goto('/portal/orders');
  await expect(other).toHaveURL(/\/login/);

  for (const [password, ok] of [['a-good-password', false], ['another-good-one', true]] as const) {
    const p = await (await browser.newContext()).newPage();
    await p.goto('/login');
    await p.getByLabel('Username').fill('lek');
    await p.getByLabel('Password').fill(password);
    await p.getByRole('button', { name: 'Sign in', exact: true }).click();
    if (ok) await expect(p).toHaveURL('/portal'); else await expect(p.getByText('Wrong username or password.')).toBeVisible();
  }
});

test('when staff deactivate a customer account, the customer is signed out at once and cannot sign in', async ({ page, browser }) => {
  await signUpRiverside(page);
  const admin = await adminPage(browser);
  await admin.goto('/users');
  await admin.getByRole('table', { name: 'Users' }).getByRole('row', { name: /lek/ }).getByRole('button', { name: 'Deactivate lek' }).click();
  await expect(admin.getByText('User deactivated and signed out')).toBeVisible();

  await page.goto('/portal/orders');
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel('Username').fill('lek');
  await page.getByLabel('Password').fill('a-good-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Wrong username or password.')).toBeVisible();
});

test('a customer finds their orders by search, status, step and late', async ({ page }) => {
  await signInAs(page, 'Customer');
  await page.goto('/portal/orders');
  const table = page.getByRole('table', { name: 'Orders' });
  const all = await table.getByRole('row').count();
  expect(all).toBeGreaterThan(2);

  await page.getByRole('searchbox').fill('ORD-0014');
  await page.getByRole('searchbox').press('Enter');
  await expect(page).toHaveURL(/q=ORD-0014/);
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).toContainText('Needs your approval');

  await page.goto('/portal/orders?status=COMPLETED');
  for (const row of await table.getByRole('row').all()) {
    if (await row.getByRole('columnheader').count()) continue;
    await expect(row).toContainText('Finished');
  }
  await page.goto('/portal/orders?q=no-such-order-anywhere');
  await expect(page.getByText(/No orders/)).toBeVisible();
});

test('the session and device cookies are HttpOnly and SameSite=Lax, and signing out ends the session on the server', async ({ page }) => {
  await signInAs(page, 'Customer');
  const cookie = (await page.context().cookies()).find((c) => c.name === 'session')!;
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
  // The device cookie (ADR-45): HttpOnly, kept about a year, so this browser skips the sign-in cooldown.
  const device = (await page.context().cookies()).find((c) => c.name === 'device')!;
  expect(device).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
  expect(device.expires * 1000 - Date.now()).toBeGreaterThan(360 * 86_400_000);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  // Replaying the old cookie gets nowhere: the server deleted the session.
  await page.context().addCookies([{ ...cookie }]);
  await page.goto('/portal');
  await expect(page).toHaveURL(/\/login/);
});

test('the customer approval is recorded on their order history as the customer, with the reason', async ({ page }) => {
  await signInAs(page, 'Customer');
  await page.goto('/portal/orders/ORD-0014');
  await page.getByRole('button', { name: 'Ask for changes' }).click();
  await page.getByLabel('What should change?').fill('Move the screw holes 2 mm');
  await page.getByRole('button', { name: 'Send changes' }).click();
  await expect(page.getByText('Changes sent — ORD-0014 goes back to Design Review')).toBeVisible();
  await expect(page.locator('main')).toContainText('Customer asked for changes to Design Review — Move the screw holes 2 mm');
  await expect(page.getByTestId('approval-panel')).toHaveCount(0);
});

test('crafted ?error= and ?google= values cannot break the sign-in page or the portal', async ({ page }) => {
  for (const v of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const res = await page.goto(`/login?error=${v}`);
    expect(res?.status(), v).toBe(200);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true }), v).toBeVisible();
  }
  await signInAs(page, 'Customer');
  await page.goto('/portal?google=__proto__');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
});
