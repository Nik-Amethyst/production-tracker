import { expect, test, type Page } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

/** Open the reworked seeded order via its "Rework ×1" mark in the list. */
async function openReworked(page: Page): Promise<string> {
  await page.goto('/orders');
  const row = page.getByRole('row').filter({ hasText: 'Rework ×1' }).first();
  const code = (await row.getByRole('link').first().innerText()).trim();
  await row.getByRole('link').first().click();
  await expect(page.getByRole('heading', { level: 1, name: code })).toBeVisible();
  return code;
}

test('lists the 15 seeded orders and opens a detail page', async ({ page }) => {
  await page.goto('/orders');
  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(16); // header + 15
  await expect(page.getByRole('columnheader', { name: 'Due date' })).toBeVisible();
  const link = rows.nth(1).getByRole('link').first();
  const code = (await link.innerText()).trim();
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/orders/${code}$`));
  await expect(page.getByRole('heading', { level: 1, name: code })).toBeVisible();
});

test('reworked order shows ×2 on the stepper and the failed inspection with its reason', async ({ page }) => {
  await openReworked(page);
  const stepper = page.getByRole('list', { name: 'Progress' });
  await expect(stepper.getByRole('listitem')).toHaveCount(7);
  // The rework target and the steps redone after it were all visited twice.
  await expect(stepper.getByRole('listitem').filter({ hasText: '3D Printing (SLM)' }).getByText('×2')).toBeVisible();
  await expect(stepper.getByRole('listitem').filter({ hasText: 'Design Review' }).getByText('×2')).toHaveCount(0);

  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByText(/Failed inspection — Porosity found in CT scan → sent back to 3D Printing \(SLM\)/)).toBeVisible();
  await expect(timeline.getByText('Created')).toBeVisible();
});

test('consumption table groups visits and totals per resource', async ({ page }) => {
  await openReworked(page);
  const table = page.getByRole('table', { name: 'Consumption' });
  await expect(table.getByRole('row').filter({ hasText: 'visit 2' }).first()).toBeVisible();
  const totals = page.getByRole('table', { name: 'Totals per resource' });
  const row = totals.getByRole('row').filter({ hasText: 'Ti-6Al-4V powder' });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/[+−]?\d/);
});

test('cancelling an order marks it cancelled and removes the actions', async ({ page }) => {
  await page.goto('/orders');
  const row = page.getByRole('row').filter({ hasText: 'Active' }).first();
  const code = (await row.getByRole('link').first().innerText()).trim();
  await row.getByRole('link').first().click();
  await page.getByRole('button', { name: `Cancel order ${code}` }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabel(/Reason/).fill('Surgery postponed');
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText(`${code} cancelled`)).toBeVisible();
  await expect(page.getByTestId('order-status')).toHaveText('Cancelled');
  await expect(page.getByRole('button', { name: `Cancel order ${code}` })).toHaveCount(0);
  await expect(page.getByRole('button', { name: new RegExp(`^(Start|Complete|Pass|Fail) ${code}`) })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Timeline' }).getByText(/Cancelled — Surgery postponed/)).toBeVisible();
});

test('unknown order code shows the not-found page with a way back', async ({ page }) => {
  const res = await page.goto('/orders/ORD-9999');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Order not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to orders' }).click();
  await expect(page).toHaveURL(/\/orders$/);
});

test('a dialog left open across a refresh still submits what it showed and is refused', async ({ page, context }) => {
  // ORD-0009 is seeded in progress at Post-processing; CNC Finishing (next) has a free slot.
  const code = 'ORD-0009';
  await page.goto(`/orders/${code}`);
  const pageB = await context.newPage();
  await pageB.goto(`/orders/${code}`);

  await page.getByRole('button', { name: `Complete ${code}` }).click();
  const dialogA = page.getByRole('dialog', { name: 'Complete Post-processing' });
  await expect(dialogA).toBeVisible();

  // Someone else completes the step and starts the next one.
  await pageB.getByRole('button', { name: `Complete ${code}` }).click();
  await pageB.getByRole('dialog').getByRole('button', { name: 'Complete step' }).click();
  await expect(pageB.getByText(`${code} step completed`)).toBeVisible();
  await pageB.getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(pageB);
  await expect(pageB.getByText(`${code} started`)).toBeVisible();
  await pageB.close();

  // Page A's background refresh brings the new state in under the open dialog…
  await expect(page.locator('ol[aria-label="Timeline"]').getByText('Started CNC Finishing'))
    .toBeVisible({ timeout: 15_000 });
  // …but the dialog keeps the step and version the operator opened it on.
  await expect(dialogA).toBeVisible();
  await dialogA.getByRole('button', { name: 'Complete step' }).click();
  await expect(page.getByText('This order changed — refreshed.')).toBeVisible();
  await expect(dialogA).toBeHidden();
  await expect(page.getByRole('list', { name: 'Timeline' }).getByText('Completed CNC Finishing')).toHaveCount(0);
});

test('the cancel dialog confirms against the version it opened on', async ({ page, context }) => {
  const code = 'ORD-0009';
  await page.goto(`/orders/${code}`);
  const pageB = await context.newPage();
  await pageB.goto(`/orders/${code}`);

  await page.getByRole('button', { name: `Cancel order ${code}` }).click();
  const dialogA = page.getByRole('alertdialog');
  await expect(dialogA).toBeVisible();

  await pageB.getByRole('button', { name: `Complete ${code}` }).click();
  await pageB.getByRole('dialog').getByRole('button', { name: 'Complete step' }).click();
  await expect(pageB.getByText(`${code} step completed`)).toBeVisible();
  await pageB.close();

  await expect(page.locator('ol[aria-label="Timeline"]').getByText('Completed Post-processing'))
    .toBeVisible({ timeout: 15_000 });
  await dialogA.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText('This order changed — refreshed.')).toBeVisible();
  await expect(dialogA).toBeHidden();
  await expect(page.getByTestId('order-status')).not.toHaveText('Cancelled');
});

test('an order prints a device history record: route, history, lots with receipts, sign-off', async ({ page }) => {
  await page.goto('/orders/ORD-0008');
  await page.getByRole('link', { name: 'History record' }).click();
  await expect(page.getByRole('heading', { name: 'Device history record · ORD-0008', level: 1 })).toBeVisible();
  await expect(page.getByText('Talus replacement · revision 1')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Production history' })).toContainText('Started 3D Printing (SLM)');
  const lots = page.getByRole('table', { name: 'Material lots' });
  await expect(lots.getByRole('row').filter({ hasText: 'AR-2611-B' })).toContainText(/PR-\d{4}/);
  await expect(page.getByRole('region', { name: 'Sign-off' })).toContainText('Released by (quality)');
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden();
});
