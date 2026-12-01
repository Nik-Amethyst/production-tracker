import { expect, test } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

/** Expiry dates on material lots and finished devices (ADR-35). */
test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

test('materials with expiry: a receipt line asks for the date, and the lot shows it', async ({ page }) => {
  await page.goto('/setup/materials');
  await expect(page.getByRole('table', { name: 'Materials' }).getByRole('row', { name: /Sterile packaging kit/ })).toContainText('Has expiry date');
  await expect(page.getByRole('table', { name: 'Materials' }).getByRole('row', { name: /Argon gas/ })).not.toContainText('Has expiry date');

  await page.goto('/receipts/new?material=PACK');
  await page.getByLabel('Supplier', { exact: true }).fill('MedPack Ltd');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/receipts\/PR-\d{4}$/);
  // A draft may lack the date; posting needs it.
  await page.getByLabel('Line 1 lot').fill('PK-TEST-1');
  await page.getByRole('button', { name: /^Post receipt PR-/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Line 1: enter the expiry date of Sterile packaging kit')).toBeVisible();

  await page.getByLabel('Line 1 expiry date').fill(inDays(90));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Receipt saved')).toBeVisible();
  await page.getByRole('button', { name: /^Post receipt PR-/ }).click();
  await expect(page.getByRole('alertdialog').getByRole('list', { name: 'Stock changes' })).toContainText('· expires');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Receipt posted')).toBeVisible();

  await page.goto('/lots');
  const row = page.getByRole('table', { name: 'Lots' }).getByRole('row', { name: /PK-TEST-1/ });
  await expect(row.locator('time').first()).toHaveAttribute('dateTime', inDays(90));
});

test('an expired lot is flagged and not available; lots are listed soonest expiry first', async ({ page }) => {
  await page.goto('/lots');
  const rows = page.getByRole('table', { name: 'Lots' }).locator('tbody tr');
  // PK-2610-X expired 3 days ago: it sorts first and is flagged.
  await expect(rows.first()).toContainText('PK-2610-X');
  await expect(rows.first()).toContainText('Expired');
  const dates = await page.getByRole('table', { name: 'Lots' }).locator('tbody tr td:nth-child(3) time').evaluateAll(
    (els) => els.map((e) => e.getAttribute('datetime')),
  );
  expect(dates).toEqual([...dates].sort());

  await page.goto('/resources/PACK');
  await expect(page.getByText('Expired', { exact: true }).locator('xpath=following-sibling::dd')).toHaveText('10 kit');
  // The next lot to use is the earliest that has not expired; the expired one is listed last.
  const lots = page.getByRole('table', { name: 'Lots on hand' }).locator('tbody tr');
  await expect(lots.first()).toContainText('PK-2611-A');
  await expect(lots.last()).toContainText('PK-2610-X');
});

test('a product shelf life is part of its definition, and a finished order gets its expiry date', async ({ page }) => {
  await page.goto('/setup/products/KNEE-GUIDE');
  await expect(page.getByTestId('shelf-life')).toHaveText('Expires 6 months after finishing');
  await page.goto('/setup/products/KNEE-GUIDE/edit');
  await expect(page.getByRole('checkbox', { name: /Has expiry date/ })).toBeChecked();
  await expect(page.getByLabel('Shelf life', { exact: true })).toHaveValue('6');
  await expect(page.getByLabel('Shelf life unit')).toHaveValue('MONTH');

  // Finish the order waiting at Packaging & Release: start it, then complete the last step.
  await page.goto('/board');
  const pack = page.getByRole('region', { name: /^Packaging & Release / });
  const code = (await pack.getByRole('list', { name: 'Waiting' }).getByRole('link').first().innerText()).trim();
  await page.goto(`/orders/${code}`);
  const shelf = (await page.getByTestId('device-expiry').innerText()).match(/Expires (\d+) (months?|years?|days?) after finishing/);
  expect(shelf).not.toBeNull();
  await page.getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(page);
  await page.getByRole('button', { name: `Complete ${code}` }).click();
  await page.getByRole('dialog', { name: 'Complete Packaging & Release' }).getByRole('button', { name: 'Complete step' }).click();
  await expect(page.getByText(`${code} finished`)).toBeVisible();

  const n = Number(shelf![1]);
  const d = new Date();
  if (shelf![2].startsWith('year')) d.setFullYear(d.getFullYear() + n);
  else if (shelf![2].startsWith('month')) d.setMonth(d.getMonth() + n);
  else d.setDate(d.getDate() + n);
  await expect(page.getByTestId('device-expiry').locator('time')).toHaveAttribute('dateTime', ymd(d));
  await page.goto('/orders?status=COMPLETED');
  await expect(page.getByRole('row', { name: new RegExp(code) }).locator('time').last()).toHaveAttribute('dateTime', ymd(d));
});
