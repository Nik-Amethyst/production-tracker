import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

const rows = (page: import('@playwright/test').Page) => page.locator('tbody tr');

test('/orders?late=1 lists only late orders', async ({ page }) => {
  await page.goto('/');
  const lateCount = Number(((await page.getByRole('list', { name: 'Key figures' }).getByRole('link', { name: /^Late \d+$/ }).innerText()).match(/\d+/) ?? ['0'])[0]);
  await page.goto('/orders?late=1');
  await expect(rows(page)).toHaveCount(lateCount);
  await expect(page.getByText(`${lateCount} ${lateCount === 1 ? 'order' : 'orders'}`, { exact: true })).toBeVisible();
  for (const r of await rows(page).all()) await expect(r).toContainText('Late');
  await expect(page.getByLabel('Late only')).toBeChecked();
});

test('searching a product word narrows the list; Clear resets', async ({ page }) => {
  await page.goto('/orders');
  const total = await rows(page).count();
  const first = (await rows(page).first().locator('td').nth(1).innerText()).trim().split(/\s+/)[0];
  await page.getByRole('searchbox', { name: 'Search' }).fill(first);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/q=/);
  const n = await rows(page).count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(total);
  for (const r of await rows(page).all()) await expect(r).toContainText(first, { ignoreCase: true });
  await page.getByRole('link', { name: 'Clear' }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(rows(page)).toHaveCount(total);
});

test('no matches shows an empty state; invalid params are ignored', async ({ page }) => {
  await page.goto('/orders?q=zzzzqqq');
  await expect(page.getByText('No orders match these filters')).toBeVisible();
  await page.goto('/orders?status=BOGUS&step=NOPE&priority=x');
  await expect(rows(page).first()).toBeVisible();
});

test('status, step and priority selects filter', async ({ page }) => {
  await page.goto('/orders');
  await page.getByLabel('Status').selectOption('COMPLETED');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.goto('/orders?step=PRINT');
  await expect(page.getByLabel('Step')).toHaveValue('PRINT');
  for (const r of await rows(page).all()) await expect(r).toContainText('3D Printing');
});

test('dashboard tiles land on the filtered list', async ({ page }) => {
  await page.goto('/');
  const kpis = page.getByRole('list', { name: 'Key figures' });
  await kpis.getByRole('link', { name: /^Late \d+$/ }).click();
  await expect(page).toHaveURL(/\/orders\?late=1$/);
  await page.goto('/');
  await kpis.getByRole('link', { name: /^Completed/ }).click();
  await expect(page).toHaveURL(/status=COMPLETED/);
  await expect(rows(page)).toHaveCount(2);
  await page.goto('/');
  await kpis.getByRole('link', { name: /^At risk/ }).click();
  await expect(page).toHaveURL(/status=ACTIVE&atRisk=1/);
  await expect(rows(page).first()).toContainText('At risk');
  await expect(page.getByLabel('At risk only')).toBeChecked();
});

test('"At risk only" is a visible filter that can be turned on and off', async ({ page }) => {
  await page.goto('/orders');
  const total = await rows(page).count();
  await page.getByLabel('At risk only').check();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/atRisk=1/);
  const n = await rows(page).count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThan(total);
  for (const r of await rows(page).all()) await expect(r).toContainText('At risk');
  await page.getByLabel('At risk only').uncheck();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).not.toHaveURL(/atRisk=1/);
  await expect(rows(page)).toHaveCount(total);
});
