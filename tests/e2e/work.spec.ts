import { expect, test } from '@playwright/test';
import { confirmStart, resetDemo, resetDemoAsAdmin, signedOut, signInAs } from './helpers';

/** The simple user app at /work: the brief's four tasks, on the same rules as the full app. */

test.describe('who lands where', () => {
  test.use(signedOut);
  test.beforeEach(async ({ browser }) => { await resetDemoAsAdmin(browser); });

  test('operators and QA open the simple app; planners the full app', async ({ page }) => {
    await signInAs(page, 'Operator');
    await expect(page).toHaveURL('/work');
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    // An operator cannot create orders, so there is no New order button.
    await expect(page.getByRole('button', { name: 'New order' })).toHaveCount(0);
    // ORD-0007 waits at inspection: the operator sees who runs it, not a Start button.
    await page.goto('/work/orders/ORD-0007');
    const now = page.getByRole('region', { name: 'Waiting: Quality Inspection' });
    await expect(now).toContainText('QA runs this step.');
    await expect(now.getByRole('button')).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign out' }).click();

    await signInAs(page, 'Planner');
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  });

  test('a ?next= page still wins over the role home', async ({ page }) => {
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/login\?next=%2Forders$/);
    await page.getByRole('button', { name: /^Sign in as Operator\b/ }).click();
    await expect(page).toHaveURL('/orders');
  });

  test('an operator starts and completes a step from Steps, and sees it used against plan', async ({ page }) => {
    await signInAs(page, 'Operator');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Steps' }).click();
    await page.getByRole('navigation', { name: 'Choose a step' }).getByRole('link', { name: /^CNC Finishing/ }).click();
    await expect(page).toHaveURL('/work/steps?step=CNC');
    await expect(page.getByRole('heading', { level: 1, name: 'CNC Finishing' })).toBeVisible();

    const start = page.getByRole('list', { name: 'CNC Finishing waiting' }).getByRole('button', { name: /^Start ORD-/ }).first();
    const code = (await start.getAttribute('aria-label'))!.replace('Start ', '');
    await start.click();
    const who = await confirmStart(page);
    await expect(page.getByText(`${code} started — ${who}`)).toBeVisible();

    await page.getByRole('list', { name: 'CNC Finishing in progress' }).getByRole('button', { name: `Complete ${code}` }).click();
    await page.getByRole('dialog', { name: 'Complete CNC Finishing' }).getByRole('button', { name: 'Complete step' }).click();
    await expect(page.getByText(`${code} step completed`)).toBeVisible();

    await page.goto(`/work/orders/${code}`);
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(code) })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Used vs plan' }).getByRole('listitem').filter({ hasText: 'CNC machine' })).toContainText('planned');
    await expect(page.getByRole('list', { name: 'History' })).toContainText(`Started CNC Finishing — ${who}`);
  });

  test('QA sees inspection buttons on an order but not an operator step', async ({ page }) => {
    await signInAs(page, 'QA');
    await page.goto('/work/steps?step=QC');
    await expect(page.getByRole('list', { name: /^Quality Inspection / }).getByRole('button', { name: /^(Start|Pass) ORD-/ }).first()).toBeVisible();
    await page.goto('/work/steps?step=CNC');
    await expect(page.getByRole('region', { name: 'CNC Finishing' }).getByRole('button')).toHaveCount(0);
  });
});

test.describe('as admin', () => {
  test.beforeEach(async ({ page }) => { await resetDemo(page); });

  test('the full app links to the simple app and back', async ({ page }) => {
    await page.getByRole('link', { name: 'Simple view' }).click();
    await expect(page).toHaveURL('/work');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    await page.getByRole('link', { name: 'Full view' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  });

  test('the overview shows order counts, every step, materials, machines and people', async ({ page }) => {
    await page.goto('/work');
    const counts = page.getByRole('list', { name: 'Order status' });
    await expect(counts.getByRole('link', { name: /^Active \d+$/ })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveCount(8);
    await expect(page.getByRole('list', { name: 'Materials' })).toContainText('Ti-6Al-4V powder');
    await expect(page.getByRole('list', { name: 'Materials' })).toContainText('Used today');
    await expect(page.getByRole('list', { name: 'Machines' })).toContainText(/CNC machine\s*\d+\/\d+ running/);
    await expect(page.getByRole('region', { name: 'People' })).toContainText(/\d+ of \d+ working/);

    // A step row opens that step's orders.
    await page.getByRole('list', { name: 'Steps' }).getByRole('link', { name: /^Packaging & Release/ }).click();
    await expect(page).toHaveURL('/work/steps?step=PACK');
  });

  test('New order from the simple app, then find it under Orders', async ({ page }) => {
    await page.goto('/work');
    await page.getByRole('button', { name: 'New order' }).click();
    const dialog = page.getByRole('dialog', { name: 'New order' });
    await dialog.getByLabel('Product').selectOption({ label: 'Talus replacement' });
    await dialog.getByLabel('Customer').selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Create order' }).click();
    await expect(page.getByText('ORD-0016 created')).toBeVisible();

    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Orders' }).click();
    await page.getByRole('searchbox', { name: 'Search' }).fill('ORD-0016');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const rows = page.getByRole('list', { name: 'Orders' }).getByRole('listitem');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Waiting for Design Review');
    await rows.first().getByRole('link').click();
    await expect(page).toHaveURL('/work/orders/ORD-0016');
    await expect(page.getByRole('region', { name: /^Waiting: Design Review$/ })).toBeVisible();
  });

  test('the status tabs filter orders', async ({ page }) => {
    await page.goto('/work/orders');
    const tabs = page.getByRole('navigation', { name: 'Order status' });
    await expect(tabs.getByRole('link', { name: 'Active' })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'Completed' }).click();
    await expect(page).toHaveURL('/work/orders?status=COMPLETED');
    const rows = page.getByRole('list', { name: 'Orders' }).getByRole('listitem');
    await expect(rows.first()).toContainText('Completed');
    for (const text of await rows.allInnerTexts()) expect(text).not.toContain('Active');
  });

  test('no simple-app page is wider than a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/work', '/work/steps', '/work/steps?step=CNC', '/work/orders', '/work/orders/ORD-0003', '/work/orders/ORD-0001']) {
      await page.goto(path);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width, `${path} scrolls sideways`).toBeLessThanOrEqual(390);
    }
  });
});
