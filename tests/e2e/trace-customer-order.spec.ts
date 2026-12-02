import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

// ADR-54: Trace takes a customer order code and shows each item, and the sub-orders under an item.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Change demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('radio', { name: /Dental implants & restorations/ }).check();
  await dialog.getByRole('button', { name: /^(Load|Reload)$/ }).click();
  await expect(page.getByText('Demo data loaded: Dental')).toBeVisible();
});
test.afterEach(async ({ page }) => {
  await resetDemo(page);
});

test('tracing CO-0001 shows the customer order, then each of its two items in full', async ({ page }) => {
  await page.goto('/trace');
  await page.getByRole('searchbox', { name: 'Serial, lot, order or customer order' }).fill('CO-0001');
  await page.getByRole('button', { name: 'Trace' }).click();

  const co = page.getByTestId('trace-customer-order');
  await expect(co).toContainText('CO-0001 · customer order');
  await expect(co).toContainText('Bangna Dental Clinic');
  await expect(co).toContainText('2 items');
  await expect(co).toContainText('Kerry Express KEX-2611-0418');

  for (const code of ['ORD-0002', 'ORD-0003']) {
    const item = page.getByRole('region', { name: `Trace of ${code}` });
    await expect(item).toBeVisible();
    await expect(item.getByRole('table', { name: `Who made ${code}` })).toBeVisible();
    await expect(item).toContainText('Part of');
  }
  // The item link jumps to that item's trace.
  await co.getByRole('link', { name: 'ORD-0003' }).click();
  await expect(page).toHaveURL(/#trace-ORD-0003$/);
});

test('a kit order shows its sub-orders under it, and a sub-order links back up', async ({ page }) => {
  await page.goto('/trace?q=ORD-0014');
  await expect(page.getByText('Parts for ORD-0014, made by 2 sub-orders')).toBeVisible();
  const sub = page.getByRole('region', { name: 'Trace of SUB-0001' });
  await expect(sub).toContainText('Makes parts for');
  await sub.getByRole('link', { name: 'ORD-0014' }).first().click();
  await expect(page).toHaveURL('/trace?q=ORD-0014');
});
