import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { resetDemoAsAdmin, signedOut, signInAs } from './helpers';

const axePath = path.join(process.cwd(), 'node_modules/axe-core/axe.min.js');

const PAGES = [
  '/', '/board', '/orders', '/orders/ORD-0007', '/orders/ORD-0014', '/resources', '/resources/ARGON', '/lots', '/lots?lot=AR-2611-A', '/orders/ORD-0008/record',
  '/receipts', '/receipts/new', '/receipts/PR-0003', '/receipts/PR-0001',
  '/setup/units', '/setup/materials', '/setup/machines', '/setup/labour', '/setup/stations', '/setup/customers', '/trace',
  '/setup/products', '/setup/products/CRANIAL', '/setup/products/CRANIAL/edit', '/users',
  '/work', '/work/steps', '/work/orders', '/work/orders/ORD-0007', '/work/orders/ORD-0001', '/work/orders/ORD-0014',
];

/** Serious and critical axe violations on the current page, one line each. */
async function violations(page: Page): Promise<string[]> {
  // Colours are only final once open/fade animations end; axe would measure mid-transition.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (c: Document) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[] }[] }[] }> } }).axe;
    const { violations: v } = await axe.run(document);
    return v.filter((x) => x.impact === 'serious' || x.impact === 'critical')
      .map((x) => `${x.id}: ${x.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  });
}

test.beforeEach(async ({ browser }) => {
  await resetDemoAsAdmin(browser);
});

for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`no serious accessibility violations on any page (${label})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    for (const path of PAGES) {
      await page.goto(path, { waitUntil: 'networkidle' });
      expect(await violations(page), path).toEqual([]);
    }
  });
}

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('no serious accessibility violations on the login page, including its error', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });
    expect(await violations(page), '/login').toEqual([]);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password').fill('nope');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Wrong username or password.')).toBeVisible();
    expect(await violations(page), '/login error').toEqual([]);
  });
});

test('no serious accessibility violations in the main dialogs', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New order' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await violations(page), 'new order').toEqual([]);
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await dialog.getByLabel('Product').selectOption({ label: 'Cranial plate' });
  await dialog.getByLabel('Customer').selectOption({ index: 1 });
  await dialog.getByLabel('Quantity').fill('50');
  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByRole('region', { name: 'Not enough material' })).toBeVisible();
  expect(await violations(page), 'not enough material').toEqual([]);

  // ORD-0007 waits at Quality Inspection: the Start dialog asks who does it (ADR-32).
  await page.goto('/orders/ORD-0007');
  await page.getByRole('button', { name: 'Start ORD-0007' }).click();
  await expect(page.getByRole('dialog', { name: 'Start Quality Inspection' })).toBeVisible();
  expect(await violations(page), 'start step').toEqual([]);

  await page.goto('/receipts/PR-0003');
  await page.getByRole('button', { name: 'Post receipt PR-0003' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  expect(await violations(page), 'post receipt').toEqual([]);

  await page.goto('/orders/ORD-0007');
  await page.getByRole('button', { name: /^Cancel order/ }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  expect(await violations(page), 'cancel order').toEqual([]);

  await page.goto('/lots?lot=AR-2611-B');
  await page.getByRole('button', { name: /^Put on hold/ }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Put on hold' }).click();
  await expect(page.getByText('Give a reason for the hold')).toBeVisible();
  expect(await violations(page), 'hold lot, with its error').toEqual([]);
});

test.describe('signed out and customer pages', () => {
  test.use(signedOut);
  for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
    test(`no serious accessibility violations on sign-up and the portal (${label})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      for (const path of ['/login', '/signup']) {
        await page.goto(path, { waitUntil: 'networkidle' });
        expect(await violations(page), path).toEqual([]);
      }
      await signInAs(page, 'Customer');
      for (const path of ['/portal', '/portal/board', '/portal/orders', '/portal/orders/new', '/portal/orders/new?again=ORD-0008', '/portal/orders/ORD-0008', '/portal/orders/ORD-0014']) {
        await page.goto(path, { waitUntil: 'networkidle' });
        expect(await violations(page), path).toEqual([]);
      }
    });
  }
});
