import { expect, test, type Locator, type Page } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

/**
 * The reviewer journey from the user manual, end to end:
 * create -> run to Quality Inspection -> fail once -> redo -> pass -> finish -> verify.
 */

const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')} \\d+/\\d+$`) });
const section = (col: Locator, name: 'In progress' | 'Waiting'): Locator => col.getByRole('list', { name });
const card = (list: Locator, code: string): Locator => list.getByRole('listitem').filter({ hasText: code });

async function completedCount(page: Page): Promise<number> {
  await page.goto('/');
  const tile = page.getByRole('list', { name: 'Key figures' }).getByRole('link', { name: /^Completed \d+ / });
  return Number((await tile.innerText()).match(/\d+/)![0]);
}

/** Complete (or pass) the first in-progress card of a column that is not `except`. */
async function completeOther(page: Page, stepName: string, except: string): Promise<void> {
  const inProgress = section(column(page, stepName), 'In progress');
  const other = inProgress.getByRole('listitem').filter({ hasNotText: except }).first();
  const code = (await other.getByRole('link').first().innerText()).trim();
  await inProgress.getByRole('button', { name: `Complete ${code}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Complete step' }).click();
  await expect(page.getByText(`${code} step completed`)).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
}

/**
 * Start then complete `code` at `stepName`. The seed fills 3D Printing (2/2), so when Start is
 * disabled we first make room by completing another in-progress order there. That is robust to
 * whichever seed orders are in progress, and is exactly what a reviewer would do.
 */
async function runStep(page: Page, stepName: string, code: string, inspection = false): Promise<void> {
  await page.goto('/board');
  const col = column(page, stepName);
  const start = section(col, 'Waiting').getByRole('button', { name: `Start ${code}` });
  await expect(start).toBeVisible();
  if (await start.isDisabled()) {
    await completeOther(page, stepName, code);
    await expect(start).toBeEnabled();
  }
  await start.click();
  await confirmStart(page);
  await expect(card(section(col, 'In progress'), code)).toBeVisible();

  if (inspection) return;
  await section(col, 'In progress').getByRole('button', { name: `Complete ${code}` }).click();
  const dialog = page.getByRole('dialog', { name: `Complete ${stepName}` });
  await dialog.getByRole('button', { name: 'Complete step' }).click();
  await expect(dialog).toBeHidden();
  await expect(card(section(col, 'In progress'), code)).toHaveCount(0);
}

test('reviewer journey: create, fail once at QC, redo, pass, finish', async ({ page }) => {
  test.setTimeout(120_000);
  await resetDemo(page);
  const before = await completedCount(page);

  // 1. Create an order; the code comes from the success toast.
  await page.getByRole('button', { name: 'New order' }).click();
  const newOrder = page.getByRole('dialog', { name: 'New order' });
  await newOrder.getByLabel('Product').selectOption({ label: 'Cranial plate' });
  await newOrder.getByLabel('Customer').selectOption({ index: 1 });
  await newOrder.getByLabel('Quantity').fill('1');
  await newOrder.getByRole('button', { name: 'Create order' }).click();
  const toast = page.getByText(/^ORD-\d{4} created$/);
  await expect(toast).toBeVisible();
  const code = (await toast.innerText()).split(' ')[0];
  await expect(newOrder).toBeHidden();

  // 2. Design Review, then the customer's approval (ADR-43): here it came by email, so a planner
  // records it on the order. Then run it up to Quality Inspection.
  await runStep(page, 'Design Review', code);
  await page.goto(`/orders/${code}`);
  const approval = page.getByTestId('approval-panel');
  await approval.getByRole('button', { name: 'Record approval' }).click();
  await approval.getByLabel('How did the customer approve?').fill('Email from the surgeon');
  await approval.getByRole('button', { name: 'Record approval' }).click();
  await expect(page.getByText(`Design Review approved for ${code}`)).toBeVisible();
  const upToQc = ['3D Printing (SLM)', 'Post-processing', 'CNC Finishing'];
  for (const step of upToQc) await runStep(page, step, code);
  await runStep(page, 'Quality Inspection', code, true);

  // 3. Fail it once back to 3D Printing with a reason, then redo the steps and pass.
  const qc = column(page, 'Quality Inspection');
  await section(qc, 'In progress').getByRole('button', { name: `Fail ${code}` }).click();
  const fail = page.getByRole('dialog', { name: 'Fail Quality Inspection' });
  await fail.getByLabel('Reason').fill('Porosity found in journey CT scan');
  await fail.getByRole('combobox', { name: 'Send back to' }).click();
  // Rework targets are the earlier operations on this order's own route (no SLS on a metal route).
  await expect(page.getByRole('option')).toHaveText(['Design Review', '3D Printing (SLM)', 'Post-processing', 'CNC Finishing']);
  await page.getByRole('option', { name: '3D Printing (SLM)' }).click();
  await fail.getByRole('button', { name: 'Fail inspection' }).click();
  await expect(fail).toBeHidden();
  await expect(page.getByText(`${code} sent to rework`)).toBeVisible();

  for (const step of ['3D Printing (SLM)', 'Post-processing', 'CNC Finishing']) await runStep(page, step, code);
  await runStep(page, 'Quality Inspection', code, true);
  await section(qc, 'In progress').getByRole('button', { name: `Pass ${code}` }).click();
  const pass = page.getByRole('dialog', { name: 'Pass Quality Inspection' });
  await pass.getByRole('button', { name: 'Pass inspection' }).click();
  await expect(pass).toBeHidden();

  // 4. Finish the last two steps.
  await runStep(page, 'Cleaning & Sterilisation', code);
  await runStep(page, 'Packaging & Release', code);

  // 5. Detail page: Completed, a x2 visit marker, the copied instructions and a consumption total.
  await page.goto(`/orders/${code}`);
  await expect(page.getByRole('heading', { level: 1, name: code })).toBeVisible();
  await expect(page.getByTestId('product-revision')).toHaveText('Product rev 1');
  await expect(page.getByRole('list', { name: 'Instructions' }).getByRole('listitem')).toHaveCount(7);
  await expect(page.getByTestId('order-status')).toHaveText('Completed');
  const stepper = page.getByRole('list', { name: 'Progress' });
  await expect(stepper.getByText('×2').first()).toBeVisible();
  const totals = page.getByRole('table', { name: 'Totals per resource' });
  await expect(totals.getByRole('row').nth(1)).toBeVisible();

  // 6. The dashboard Completed KPI went up by exactly one.
  expect(await completedCount(page)).toBe(before + 1);
});
