import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

test('KPI tiles show the seeded counts and link to their pages', async ({ page }) => {
  await page.goto('/');
  const kpis = page.getByRole('list', { name: 'Key figures' });
  await expect(kpis.getByRole('link', { name: 'Active 12' })).toHaveAttribute('href', '/orders?status=ACTIVE');
  await expect(kpis.getByRole('link', { name: 'Completed 2' })).toHaveAttribute('href', '/orders?status=COMPLETED');
  await expect(kpis.getByRole('link', { name: /^Late [1-9]\d*$/ })).toBeVisible();
  await expect(kpis.getByRole('link', { name: /^At risk [1-9]\d*$/ })).toBeVisible();
  await expect(kpis.getByRole('link', { name: /^Low stock [1-9]\d*$/ })).toHaveAttribute('href', '/resources');
});

test('WIP chart marks exactly one bottleneck and has a text alternative', async ({ page }) => {
  await page.goto('/');
  const wip = page.getByRole('region', { name: 'Work in progress by step' });
  await expect(wip.locator('svg.recharts-surface')).toBeVisible();
  await expect(page.getByText('Bottleneck', { exact: true })).toHaveCount(1);
  // Screen-reader table: one row per station (8, SLS included) plus the header row.
  await expect(wip.getByRole('table')).toHaveCount(1);
  await expect(wip.getByRole('table').getByRole('row')).toHaveCount(9);
});

test('attention list names late orders and low stock, each linking to its page', async ({ page }) => {
  await page.goto('/');
  const attention = page.getByRole('list', { name: 'Needs attention' });
  const argon = attention.getByRole('link', { name: /^Argon gas low: 16\.8 m³ available \(min 20 m³\)$/ });
  await expect(argon).toBeVisible();
  await expect(argon).toHaveAttribute('href', /^\/resources\/.+/);
  const late = attention.getByRole('link', { name: /^ORD-\d{4} late \(due \d{1,2} [A-Z][a-z]{2,3}\)$/ }).first();
  await expect(late).toBeVisible();
  const code = (await late.innerText()).split(' ')[0];
  await expect(late).toHaveAttribute('href', `/orders/${code}`);
  await expect(attention.getByRole('link', { name: /^ORD-\d{4} at risk \(due \d{1,2} [A-Z][a-z]{2,3}\)$/ }).first()).toBeVisible();
});

test('recent activity shows the 10 newest events in timeline wording', async ({ page }) => {
  await page.goto('/');
  const activity = page.getByRole('list', { name: 'Recent activity' });
  await expect(activity.getByRole('listitem')).toHaveCount(10);
  const first = activity.getByRole('listitem').first();
  await expect(first.getByRole('link', { name: /^ORD-\d{4}$/ })).toBeVisible();
  await expect(first.locator('time')).toHaveCount(1);
});

test('consumption card shows one titled chart per material with a 14-day total and text alternative', async ({ page }) => {
  await page.goto('/');
  const card = page.getByRole('region', { name: 'Consumption last 14 days' });
  const items = card.getByRole('listitem');
  await expect(items).toHaveCount(4);
  for (const name of ['Argon gas', 'PA12 nylon powder', 'Sterile packaging kit', 'Ti-6Al-4V powder']) {
    const item = items.filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) });
    await expect(item.locator('svg.recharts-surface')).toBeVisible();
    await expect(item.getByText(/in 14 days$/)).toBeVisible();
    // 14 days + header row, zero-filled.
    await expect(item.getByRole('table').getByRole('row')).toHaveCount(15);
  }
});
