import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

test('the Lots page lists every lot, and search narrows it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Lots' }).click();
  await expect(page.getByRole('heading', { name: 'Lots', level: 1 })).toBeVisible();
  const table = page.getByRole('table', { name: 'Lots' });
  await expect(table.getByRole('row').filter({ hasText: 'AR-2611-A' })).toContainText('Used up');
  await expect(table.getByRole('row').filter({ hasText: 'PA12-2611-A' })).toContainText('0 orders');

  await page.getByRole('searchbox', { name: 'Search' }).fill('nylon');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText('1 lot', { exact: true })).toBeVisible();
  await expect(table.getByRole('link', { name: 'PA12-2611-A' })).toBeVisible();
});

test('forward trace: a lot shows its receipt and every order that used it', async ({ page }) => {
  await page.goto('/lots');
  await page.getByRole('table', { name: 'Lots' }).getByRole('link', { name: 'AR-2611-B' }).click();
  await expect(page.getByRole('heading', { name: 'Lot AR-2611-B', level: 1 })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Received' })).toContainText('Argon gas');
  await expect(page.getByRole('table', { name: 'Received' }).getByRole('link', { name: /^PR-/ })).toBeVisible();
  const used = page.getByRole('table', { name: 'Used in orders' });
  await expect(used.getByRole('link', { name: 'ORD-0008' })).toBeVisible();
  await expect(used.getByRole('link', { name: 'ORD-0001' })).toHaveCount(0);
});

test('backward trace: an order lists the lots it used, split oldest first', async ({ page }) => {
  await page.goto('/orders/ORD-0008');
  const lots = page.getByRole('table', { name: 'Material lots' });
  const argon = lots.getByRole('row').filter({ hasText: 'Argon gas' });
  await expect(argon).toHaveCount(2);
  await expect(argon.getByRole('link', { name: 'AR-2611-A' })).toBeVisible();
  await lots.getByRole('link', { name: 'AR-2611-B' }).click();
  await expect(page).toHaveURL(/\/lots\?lot=AR-2611-B$/);
});

test('an unknown lot says nothing was received under it', async ({ page }) => {
  await page.goto('/lots?lot=NOPE-1');
  await expect(page.getByRole('heading', { name: 'Lot NOPE-1', level: 1 })).toBeVisible();
  await expect(page.getByText('No stock was received under this lot.')).toBeVisible();
});

test('a material shows its lots on hand and the lot on each consume row', async ({ page }) => {
  await page.goto('/resources/ARGON');
  const onHand = page.getByRole('table', { name: 'Lots on hand' });
  await expect(onHand.getByRole('link', { name: 'AR-2611-B' })).toBeVisible();
  await expect(onHand.getByRole('link', { name: 'AR-2611-A' })).toHaveCount(0);
  const consume = page.getByRole('table', { name: 'Ledger' }).getByRole('row').filter({ hasText: 'Consume' }).first();
  await expect(consume.getByRole('link', { name: /^AR-2611-/ })).toBeVisible();
});

test('holding a lot: reason required, shown everywhere, stock not available, release puts it back', async ({ page }) => {
  await page.goto('/lots?lot=TI64-2611-A');
  await page.getByRole('button', { name: 'Put on hold Ti-6Al-4V powder lot TI64-2611-A' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Put on hold' }).click();
  await expect(dialog.getByText('Give a reason for the hold')).toBeVisible();
  await dialog.getByLabel('Reason').fill('Supplier recall notice');
  await dialog.getByRole('button', { name: 'Put on hold' }).click();
  await expect(page.getByText('Lot TI64-2611-A is on hold', { exact: true })).toBeVisible();
  const hold = page.getByRole('region', { name: 'Hold on Ti-6Al-4V powder lot TI64-2611-A' });
  await expect(hold).toContainText('Supplier recall notice');
  await expect(page.getByRole('list', { name: 'Hold history' })).toContainText('still on hold');

  await page.goto('/');
  await expect(page.getByRole('list', { name: 'Needs attention' })
    .getByRole('link', { name: /^Ti-6Al-4V powder lot TI64-2611-A on hold: used by \d+ active orders$/ })).toBeVisible();

  await page.goto('/orders/ORD-0008');
  await expect(page.getByText('This order used a lot that is on hold.')).toBeVisible();

  await page.goto('/resources/TI64');
  await expect(page.getByText('On hold', { exact: true }).first()).toBeVisible();
  await expect(page.locator('dd').filter({ hasText: /^0 kg$/ })).toHaveCount(1); // available drops to 0

  await page.goto('/lots?lot=TI64-2611-A');
  await page.getByRole('button', { name: 'Release hold on Ti-6Al-4V powder lot TI64-2611-A' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Release hold' }).click();
  await expect(page.getByText('Lot TI64-2611-A released')).toBeVisible();
  await expect(hold).toBeHidden();
  await expect(page.getByRole('list', { name: 'Hold history' })).toContainText('released by');
});

test('a lot downloads its recall list as CSV', async ({ page }) => {
  await page.goto('/lots?lot=AR-2611-B');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('lot-AR-2611-B-orders.csv');
  const text = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  const lines = text.trim().split('\r\n');
  expect(lines[0]).toBe('Order,Product,Case,Status,Material,Lot,Quantity used,Unit,First used (UTC)');
  expect(lines.some((l) => l.startsWith('ORD-0008,Talus replacement,CASE-2611-08,ACTIVE,Argon gas,AR-2611-B,'))).toBe(true);
  expect((await page.request.get('/lots/export')).status()).toBe(400);
});

test('the Complete dialog shows which lot each material will come from', async ({ page }) => {
  await page.goto('/orders/ORD-0012');
  await page.getByRole('button', { name: 'Complete ORD-0012' }).click();
  const dialog = page.getByRole('dialog');
  const ti = dialog.getByLabel('Actual Ti-6Al-4V powder');
  await expect(ti).toHaveAccessibleDescription('From lot TI64-2611-A');
  const argon = dialog.getByLabel('Actual Argon gas');
  await argon.fill('30');
  await expect(argon).toHaveAccessibleDescription('Only 22.8 m³ in free lots');
  await argon.fill('0');
  await expect(argon).toHaveAccessibleDescription('No material taken');
});
