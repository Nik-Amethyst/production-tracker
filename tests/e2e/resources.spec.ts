import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

test('lists materials with Argon flagged Low, and machines and labour with consumption', async ({ page }) => {
  await page.goto('/resources');
  const materials = page.getByRole('table', { name: 'Materials' });
  await expect(materials.getByRole('row')).toHaveCount(5); // header + 4
  const argon = materials.getByRole('row').filter({ hasText: 'Argon gas' });
  await expect(argon.getByText('Low', { exact: true })).toBeVisible();
  await expect(materials.getByRole('row').filter({ hasText: 'Ti-6Al-4V' }).getByText('OK', { exact: true })).toBeVisible();
  const other = page.getByRole('table', { name: 'Machines and labour' });
  await expect(other.getByRole('row')).toHaveCount(10); // header + 6 machines + 3 labour
  await expect(other.getByRole('columnheader', { name: 'Last 14 days' })).toBeVisible();
});

test('a material detail page shows its ledger with the opening stock and the argon receipt as Restock rows', async ({ page }) => {
  await page.goto('/resources');
  await page.getByRole('table', { name: 'Materials' }).getByRole('link', { name: 'Argon gas', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Argon gas' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Restock/ })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Ledger' }).getByRole('row').filter({ hasText: 'Restock' })).toHaveCount(2); // PR-0001 and PR-0002
});

test('a machine detail page shows totals and its ledger', async ({ page }) => {
  await page.goto('/resources');
  await page.getByRole('table', { name: 'Machines and labour' }).getByRole('link', { name: /SLM|Selective/ }).first().click();
  await expect(page.getByText('Total consumed')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Ledger' })).toBeVisible();
});

test('unknown resource codes show the not-found page', async ({ page }) => {
  for (const path of ['/resources/NOPE', '/resources/no%20such']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Resource not found' })).toBeVisible();
    await page.getByRole('link', { name: 'Back to resources' }).click();
    await expect(page).toHaveURL(/\/resources$/);
  }
});

test('resource detail charts the last 14 days above the ledger, for materials and machines', async ({ page }) => {
  await page.goto('/resources/TI64');
  const chart = page.getByRole('region', { name: 'Consumption last 14 days' });
  await expect(chart.locator('svg.recharts-surface')).toBeVisible();
  await expect(chart.getByRole('table').getByRole('row')).toHaveCount(15);
  const y = async (l: string) => (await page.getByRole('heading', { name: l }).boundingBox())!.y;
  expect(await y('Consumption last 14 days')).toBeLessThan(await y('Ledger'));

  await page.goto('/resources');
  await page.getByRole('table', { name: 'Machines and labour' }).getByRole('link', { name: /SLM|Selective/ }).first().click();
  await expect(page.getByRole('region', { name: 'Consumption last 14 days' })).toBeVisible();
});
