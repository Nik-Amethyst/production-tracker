import { expect, test, type Page } from '@playwright/test';
import { confirmStart, resetDemoAsAdmin, signedOut, signInAs } from './helpers';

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

test('the surgeon approves a finished design and manufacturing goes ahead (ADR-43)', async ({ page }) => {
  await signInAs(page, 'Customer');
  // The seeded ORD-0014 finished Design Review and waits for Dr. Mali: first thing on the dashboard.
  const ask = page.getByRole('list', { name: 'Needs your approval' });
  await expect(ask.getByRole('listitem')).toHaveCount(1);
  await expect(ask).toContainText('Design Review for Mandible reconstruction plate × 1');
  await ask.getByRole('link').click();
  await expect(page).toHaveURL('/portal/orders/ORD-0014');
  await expect(page.getByRole('heading', { level: 1 }).getByTestId('order-health')).toHaveText('Needs your approval');
  await expect(page.getByTestId('portal-where')).toHaveText('Waiting for your approval of Design Review');

  await page.getByRole('button', { name: 'Approve Design Review' }).click();
  await expect(page.getByText('Design Review approved — ORD-0014 moves on')).toBeVisible();
  await expect(page.getByTestId('portal-where')).toHaveText('Waiting for 3D Printing (SLM)');
  await expect(page.getByTestId('approval-panel')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'History' })).toContainText('Design Review approved by the customer');
  await page.goto('/portal');
  await expect(page.getByRole('list', { name: 'Needs your approval' })).toHaveCount(0);
});

test('changes go back to Design Review; staff see the hold and can record an answer by email', async ({ page, browser }) => {
  await signInAs(page, 'Customer');
  await page.goto('/portal/orders/new');
  await page.getByLabel('Item 1 product').selectOption({ label: 'Cranial plate' });
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page).toHaveURL('/portal/orders/CO-0001');

  // The factory does Design Review; completing it asks the customer instead of moving on.
  const admin = await (await browser.newContext({ storageState: 'playwright/.auth/admin.json' })).newPage();
  await admin.goto('/board');
  const design = admin.getByRole('region', { name: /^Design Review/ });
  await design.getByRole('list', { name: 'Waiting' }).getByRole('button', { name: 'Start ORD-0016' }).click();
  await confirmStart(admin);
  await design.getByRole('list', { name: 'In progress' }).getByRole('button', { name: 'Complete ORD-0016' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Complete step' }).click();
  await expect(admin.getByText('ORD-0016 sent to the customer for approval')).toBeVisible();
  const held = design.getByRole('list', { name: 'Awaiting approval' }).getByRole('listitem').filter({ hasText: 'ORD-0016' });
  await expect(held.getByTestId('awaiting-approval')).toHaveText('Waiting for customer approval');
  await expect(held.getByRole('button')).toHaveCount(0);

  // The surgeon asks for changes from the customer order's page; a reason is required.
  await page.reload();
  const panel = page.getByTestId('approval-panel');
  await expect(panel).toContainText('Item 1 · Cranial plate × 1');
  await panel.getByRole('button', { name: 'Ask for changes for ORD-0016' }).click();
  await panel.getByRole('button', { name: 'Send changes' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Say what should change');
  await panel.getByLabel('What should change?').fill('Thicken the rim to 2 mm');
  await panel.getByRole('button', { name: 'Send changes' }).click();
  await expect(page.getByText('Changes sent — ORD-0016 goes back to Design Review')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Items' })).toContainText('Waiting for Design Review · step 1 of 7');

  // Staff see why, and it is Design Review's work again.
  await admin.goto('/orders/ORD-0016');
  await expect(admin.getByRole('region', { name: 'Timeline' })).toContainText('Customer asked for changes to Design Review — Thicken the rim to 2 mm');

  // An answer by email: staff record it on the held order, with a note saying how.
  await admin.goto('/orders/ORD-0014');
  const staffPanel = admin.getByTestId('approval-panel');
  await expect(staffPanel).toContainText('Waiting for the customer to approve Design Review');
  await staffPanel.getByRole('button', { name: 'Record approval' }).click();
  await staffPanel.getByRole('button', { name: 'Record approval' }).click();
  await expect(staffPanel.getByRole('alert')).toContainText('Say how the customer approved');
  await staffPanel.getByLabel('How did the customer approve?').fill('Email from Dr. Mali, 30 Nov');
  await staffPanel.getByRole('button', { name: 'Record approval' }).click();
  await expect(admin.getByText('Design Review approved for ORD-0014')).toBeVisible();
  await expect(admin.getByRole('region', { name: 'Timeline' })).toContainText('Design Review approved by the customer (recorded by staff) — Email from Dr. Mali, 30 Nov');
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
