import { expect, test, type Page } from '@playwright/test';
import { resetDemoAsAdmin, signedOut, signInAs } from './helpers';

/** Customer sign-up, sign-in and the portal (ADR-38). */
test.use(signedOut);
test.beforeEach(async ({ browser }) => { await resetDemoAsAdmin(browser); });

async function signUp(page: Page, over: Partial<Record<string, string>> = {}) {
  const v = {
    'Hospital or clinic': 'Riverside Bone Clinic', 'Your name': 'Dr. Pim', Email: 'pim@riverside.example',
    'Phone (optional)': '02 555 0199', Username: 'pim', Password: 'a-good-password', ...over,
  };
  await page.goto('/login');
  await page.getByRole('link', { name: 'Create a customer account' }).click();
  await expect(page).toHaveURL('/signup');
  for (const [label, value] of Object.entries(v)) await page.getByLabel(label, { exact: true }).fill(value!);
  await page.getByRole('button', { name: 'Create account' }).click();
}

test('a customer signs up, lands on their dashboard and places an order', async ({ page }) => {
  await signUp(page);
  await expect(page).toHaveURL('/portal');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await expect(page.getByTestId('portal-customer')).toHaveText('Riverside Bone Clinic');
  await expect(page.getByTestId('signed-in-user')).toContainText('Dr. Pim');
  await expect(page.getByText('No orders in production.')).toBeVisible();
  // The first app's sidebar, with only the customer's pages.
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText(['Dashboard', 'Production board', 'Orders']);
  await expect(nav.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');

  await page.getByRole('link', { name: 'New order' }).click();
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.locator('form').getByRole('alert')).toHaveText('Choose a product');
  await page.getByLabel('Item 1 product').selectOption({ label: 'Cranial plate' });
  await page.getByLabel('Item 1 quantity').fill('2');
  await page.getByLabel('Case reference (optional)').fill('RBC-001');
  await page.getByRole('button', { name: 'Place order' }).click();

  await expect(page).toHaveURL('/portal/orders/CO-0001');
  await page.getByRole('list', { name: 'Items' }).getByRole('link', { name: /Cranial plate/ }).click();
  await expect(page).toHaveURL('/portal/orders/ORD-0016');
  await expect(page.getByTestId('portal-where')).toHaveText('Waiting for Design Review');
  // Resource consumption: nothing used yet, against the plan for the whole order.
  await expect(page.getByRole('list', { name: 'Resources' }).getByRole('listitem').filter({ hasText: 'Ti-6Al-4V powder' })).toContainText(/0 kg of \d/);
  await expect(page.getByRole('list', { name: 'History' })).toContainText('Created');

  await nav.getByRole('link', { name: 'Production board' }).click();
  await expect(nav.getByRole('link', { name: 'Production board' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: /^Design Review/ }).getByRole('list', { name: 'Waiting' })).toContainText('ORD-0016');

  await nav.getByRole('link', { name: 'Orders' }).click();
  await expect(page.getByRole('table', { name: 'Orders' }).locator('tbody tr')).toHaveCount(1);
  await page.goto('/portal');
  await expect(page.getByRole('list', { name: 'Recent activity' })).toContainText('ORD-0016 · Created');
});

test('one order with several items: each is made on its own, and the order tracks them all', async ({ page, browser }) => {
  await signInAs(page, 'Customer');
  await page.goto('/portal/orders/new');
  await page.getByLabel('Item 1 product').selectOption({ label: 'Cranial plate' });
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('Item 2 product').selectOption({ label: 'Cranial plate' });
  await page.getByRole('button', { name: 'Place order (2 items)' }).click();
  await expect(page.getByText('This product is already in the order — change its quantity instead')).toBeVisible();
  await expect(page.getByLabel('Item 2 product')).toHaveAttribute('aria-invalid', 'true');

  await page.getByLabel('Item 2 product').selectOption({ label: 'Knee cutting guide' });
  await page.getByLabel('Item 2 quantity').fill('3');
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByRole('button', { name: 'Remove item 3' }).click();
  await page.getByRole('button', { name: 'Place order (2 items)' }).click();

  await expect(page).toHaveURL('/portal/orders/CO-0001');
  const items = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('1. Cranial plate × 1');
  await expect(items.nth(0)).toContainText('Waiting for Design Review · step 1 of 7');
  await expect(items.nth(1)).toContainText('2. Knee cutting guide × 3');
  await expect(page.getByRole('list', { name: 'Resources' })).toContainText('PA12 nylon powder');
  await expect(page.getByRole('list', { name: 'Resources' })).toContainText('Ti-6Al-4V powder');

  await items.nth(1).getByRole('link').click();
  await expect(page.getByTestId('part-of')).toHaveText('Item 2 of 2 in order CO-0001');

  await page.goto('/portal/orders');
  const row = page.getByRole('table', { name: 'Orders' }).getByRole('row', { name: /CO-0001/ });
  await expect(row.getByRole('list', { name: 'Items of CO-0001' }).getByRole('listitem')).toHaveCount(2);
  await expect(row).toContainText('0 of 2 items finished');

  // Staff see two ordinary production orders, each marked with its customer order.
  const admin = await (await browser.newContext({ storageState: 'playwright/.auth/admin.json' })).newPage();
  await admin.goto('/orders?q=CO-0001');
  await expect(admin.locator('tbody tr')).toHaveCount(2);
  await admin.goto('/orders/ORD-0017');
  await expect(admin.getByTestId('customer-order')).toHaveText('Item 2 of 2 in CO-0001');
});

test('the customer sees each order as on track, late or at risk, and can order it again', async ({ page }) => {
  await signInAs(page, 'Customer');
  await page.goto('/portal/orders/new');
  await page.getByLabel('Item 1 product').selectOption({ label: 'Cranial plate' });
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('Item 2 product').selectOption({ label: 'Knee cutting guide' });
  await page.getByLabel('Item 2 quantity').fill('3');
  await page.getByLabel('Case reference (optional)').fill('LSMC-77');
  await page.getByRole('button', { name: 'Place order (2 items)' }).click();
  await expect(page).toHaveURL('/portal/orders/CO-0001');
  await expect(page.getByRole('heading', { level: 1 }).getByTestId('order-health')).toHaveText('On track');

  // The dashboard leads with the order as the clinic knows it: its case, on-time status and where each item is.
  await page.goto('/portal');
  const tile = page.getByRole('list', { name: 'Your active orders' }).getByRole('listitem').filter({ hasText: 'Case LSMC-77' });
  await expect(tile.getByTestId('order-health')).toHaveText('On track');
  await expect(tile).toContainText('Waiting for Design Review · step 1 of 7');
  await expect(tile).toContainText('Knee cutting guide × 3');
  await expect(page.getByRole('list', { name: 'Recent activity' })).toContainText('Case LSMC-77');

  await page.goto('/portal/orders');
  const row = page.getByRole('table', { name: 'Orders' }).getByRole('row', { name: /CO-0001/ });
  await expect(row.getByTestId('order-health')).toHaveText('On track');

  // Order again: the same items, ready to check; a new date and case.
  await page.goto('/portal/orders/CO-0001');
  await page.getByRole('link', { name: 'Order again' }).click();
  await expect(page).toHaveURL('/portal/orders/new?again=CO-0001');
  await expect(page.getByTestId('order-again')).toContainText('Same items as CO-0001');
  await expect(page.getByLabel('Item 1 product')).toHaveValue(/\d+/);
  await expect(page.getByLabel('Item 2 quantity')).toHaveValue('3');
  await expect(page.getByLabel('Case reference (optional)')).toHaveValue('');
  await page.getByRole('button', { name: 'Place order (2 items)' }).click();
  await expect(page).toHaveURL('/portal/orders/CO-0002');
  await expect(page.getByRole('list', { name: 'Items' }).getByRole('listitem')).toHaveCount(2);

  // Someone else's order cannot be copied: the form starts empty.
  await page.goto('/portal/orders/new?again=ORD-0001');
  await expect(page.getByTestId('order-again')).toHaveCount(0);
  await expect(page.getByLabel('Item 1 product')).toHaveValue('');
});

test('sign-up errors point at the field, and a taken username creates nothing', async ({ page }) => {
  await signUp(page, { Username: 'admin' });
  await expect(page.getByLabel('Username', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Username admin is taken')).toBeVisible();
  await expect(page).toHaveURL('/signup');
});

test('a past due date is refused', async ({ page }) => {
  await signInAs(page, 'Customer');
  await page.goto('/portal/orders/new');
  await page.getByLabel('Item 1 product').selectOption({ label: 'Cranial plate' });
  await page.getByLabel('Needed by').fill('2020-01-01');
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByText('Choose a due date from today on')).toBeVisible();
});

test('the demo customer sees only their own orders and none of the staff app', async ({ page }) => {
  await signInAs(page, 'Customer');
  await expect(page).toHaveURL('/portal');
  await expect(page.getByTestId('portal-customer')).toHaveText('Lakeside Medical Centre');
  await page.goto('/portal/orders');
  const all = page.getByRole('table', { name: 'Orders' });
  await expect(all).toContainText('ORD-0008');
  await expect(all).not.toContainText('ORD-0001');

  // The board shows their in-progress order with no staff name, machine or buttons.
  await page.goto('/portal/board');
  const card = page.getByRole('region', { name: /^CNC Finishing/ }).getByRole('listitem').filter({ hasText: 'ORD-0008' });
  await expect(card).toBeVisible();
  await expect(card.getByTestId('labour')).toHaveCount(0);
  await expect(page.locator('main').getByRole('button')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('ORD-0001');

  // Another customer's order looks like one that does not exist.
  const res = await page.goto('/portal/orders/ORD-0001');
  expect(res?.status()).toBe(404);

  // Staff pages send a customer back to the portal; the recall CSV refuses them.
  for (const path of ['/', '/board', '/work', '/orders/ORD-0001', '/setup/customers', '/users']) {
    await page.goto(path);
    await expect(page, path).toHaveURL('/portal');
  }
  const csv = await page.request.get('/lots/export?lot=TI64-2611-A');
  expect(csv.status()).toBe(403);
});

test('staff see the customer order on the line and the account on Users', async ({ page, browser }) => {
  await signUp(page);
  await page.goto('/portal/orders/new');
  await page.getByLabel('Item 1 product').selectOption({ label: 'Talus replacement' });
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page).toHaveURL('/portal/orders/CO-0001');
  const code = 'ORD-0016';

  const admin = await (await browser.newContext({ storageState: 'playwright/.auth/admin.json' })).newPage();
  await admin.goto(`/orders/${code}`);
  await expect(admin.getByTestId('order-customer')).toHaveText('Riverside Bone Clinic');
  await expect(admin.getByRole('region', { name: 'Timeline' })).toContainText('Dr. Pim');
  await admin.goto('/users');
  const row = admin.getByRole('table', { name: 'Users' }).getByRole('row', { name: /pim/ });
  await expect(row).toContainText('Customer · Riverside Bone Clinic');
  await expect(row.getByRole('button', { name: 'Edit pim' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: /Deactivate/ })).toBeVisible();
});

test('no portal page is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/signup', '/login']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
  await signInAs(page, 'Customer');
  for (const path of ['/portal', '/portal/board', '/portal/orders', '/portal/orders/new', '/portal/orders/ORD-0008', '/portal/orders/ORD-0002']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
});
