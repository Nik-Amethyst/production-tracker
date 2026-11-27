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
