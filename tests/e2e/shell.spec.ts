import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

test('every nav link loads its page and marks itself current', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  const pages = [
    ['Production board', '/board'],
    ['Orders', '/orders'],
    ['Receipts', '/receipts'],
    ['Stock', '/resources'],
    ['Trace', '/trace'],
    ['Products', '/setup/products'],
    ['Customers', '/setup/customers'],
    ['Materials', '/setup/materials'],
    ['Machines', '/setup/machines'],
    ['Labour', '/setup/labour'],
    ['Stations', '/setup/stations'],
    ['Units', '/setup/units'],
    ['Dashboard', '/'],
  ] as const;
  for (const [name, path] of pages) {
    await nav.getByRole('link', { name }).click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
  }
});

test('the nav has Operations and Setup groups, and /workflow redirects to Stations', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('list', { name: 'Operations' }).getByRole('link')).toHaveText(['Dashboard', 'Production board', 'Orders', 'Receipts', 'Stock', 'Lots', 'Trace']);
  await expect(nav.getByRole('list', { name: 'Setup' }).getByRole('link')).toHaveText(['Products', 'Customers', 'Materials', 'Machines', 'Labour', 'Stations', 'Units']);
  await page.goto('/workflow');
  await expect(page).toHaveURL('/setup/stations');
});

test('New order shows inline errors, then creates an order', async ({ page }) => {
  await page.getByRole('button', { name: 'New order' }).click();
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await expect(dialog.getByLabel('Quantity')).toHaveValue('1');
  await expect(dialog.getByLabel('Due date')).not.toHaveValue('');

  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(dialog.getByText('Choose a product')).toBeVisible();
  await expect(dialog.getByLabel('Product')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);

  // The picker lists the 8 orderable products (plus its placeholder).
  await expect(dialog.getByLabel('Product', { exact: true }).locator('option')).toHaveCount(12);
  await dialog.getByLabel('Product').selectOption({ label: 'Mandible reconstruction plate' });
  await dialog.getByLabel('Customer').selectOption({ index: 1 });
  await dialog.getByLabel('Case reference').fill('CASE-2291');
  await dialog.getByLabel('Quantity').fill('2');
  await dialog.getByLabel('Urgent').check();
  await dialog.getByRole('button', { name: 'Create order' }).click();

  await expect(page.getByText('ORD-0016 created')).toBeVisible();
  await expect(dialog).toBeHidden();

  // Reopening shows a fresh form.
  await page.getByRole('button', { name: 'New order' }).click();
  await expect(page.getByRole('dialog', { name: 'New order' }).getByLabel('Product')).toHaveValue('');
});

test('an order without a case reference shows no empty "Case" label', async ({ page }) => {
  await page.getByRole('button', { name: 'New order' }).click();
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await dialog.getByLabel('Product').selectOption({ label: 'Talus replacement' });
  await dialog.getByLabel('Customer').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByText('ORD-0016 created')).toBeVisible();
  await page.goto('/orders/ORD-0016');
  await expect(page.getByText('Talus replacement').first()).toBeVisible();
  await expect(page.getByTestId('product-revision')).toHaveText('Product rev 1');
  await expect(page.getByText(/^Case\b/)).toHaveCount(0);
  // A seeded order with a case reference still shows it.
  await page.goto('/orders/ORD-0001');
  await expect(page.getByText('Case CASE-2611-01')).toBeVisible();
});

test('the rail shows who is signed in, with their role', async ({ page }) => {
  await expect(page.getByTestId('signed-in-user')).toContainText('Ploy');
  await expect(page.getByTestId('signed-in-user')).toContainText('Admin · admin');
});

test('change demo data asks for confirmation and restamps the seed time', async ({ page }) => {
  const since = page.getByTestId('seeded-at');
  const before = await since.getAttribute('datetime');
  expect(before).toBeTruthy();

  await page.getByRole('button', { name: 'Change demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Change demo data');
  await dialog.getByRole('button', { name: 'Reload' }).click();

  await expect(page.getByText('Demo data loaded')).toBeVisible();
  await expect(since).not.toHaveAttribute('datetime', before!);
  await expect(since).toContainText(/\d{1,2} \w{3,4} \d{4}, \d{2}:\d{2}/);
});

test('unknown routes show the not-found page with a way home', async ({ page }) => {
  const res = await page.goto('/nope');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to dashboard' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
});

test('no page is wider than a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/board', '/orders', '/orders/ORD-0003', '/receipts', '/receipts/PR-0001', '/receipts/PR-0003', '/receipts/new', '/resources', '/resources/ARGON',
    '/setup/products', '/setup/products/CRANIAL', '/setup/products/CRANIAL/edit', '/setup/materials', '/setup/machines', '/setup/labour', '/setup/stations', '/setup/units']) {
    await page.goto(path);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, `${path} scrolls sideways`).toBeLessThanOrEqual(390);
  }
});
