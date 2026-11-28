import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

test('the list filters by status and links to a receipt', async ({ page }) => {
  await page.goto('/receipts');
  await expect(page.getByRole('heading', { level: 1, name: 'Receipts' })).toBeVisible();
  const rows = page.getByRole('table', { name: 'Receipts' }).locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await page.getByRole('link', { name: 'Draft', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('PR-0003');
  await page.getByRole('link', { name: 'Posted', exact: true }).click();
  await expect(rows).toHaveCount(2);
  await page.getByRole('link', { name: 'Cancelled', exact: true }).click();
  await expect(page.getByText('No receipts here yet.')).toBeVisible();
});

test('posting the seeded draft adds 20 packaging kits and shows the receipt in the ledger', async ({ page }) => {
  await page.goto('/resources/PACK');
  const before = Number((await page.getByText('On hand').locator('xpath=following-sibling::dd').textContent())!.replace(/[^\d.]/g, ''));

  await page.goto('/receipts/PR-0003');
  await expect(page.getByTestId('receipt-status')).toHaveText('Draft');
  await expect(page.getByTestId('stock-preview')).toHaveText('20 kit');
  await page.getByRole('button', { name: 'Post receipt PR-0003' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('list', { name: 'Stock changes' })).toContainText('+20 kit');
  await dialog.getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Receipt posted')).toBeVisible();
  await expect(page.getByTestId('receipt-status')).toHaveText('Posted');
  await expect(page.getByText('Posted by')).toBeVisible();

  await page.goto('/resources/PACK');
  const after = Number((await page.getByText('On hand').locator('xpath=following-sibling::dd').textContent())!.replace(/[^\d.]/g, ''));
  expect(after).toBe(before + 20);
  const row = page.getByRole('table', { name: 'Ledger' }).getByRole('row', { name: /PR-0003/ });
  await expect(row).toContainText('+20 kit');
  await row.getByRole('link', { name: 'PR-0003' }).click();
  await expect(page).toHaveURL('/receipts/PR-0003');
});

test('a new argon receipt previews 30 m³ and clears the low-argon alert when posted', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Argon gas low')).toBeVisible();

  // The stock page's Receive stock link opens the form with the material preselected; nothing is created yet.
  await page.goto('/resources');
  await page.getByRole('link', { name: 'Receive stock: Argon gas' }).click();
  await expect(page).toHaveURL(/\/receipts\/new\?material=ARGON/);
  await expect(page.getByLabel('Material')).toHaveText(/Argon gas/);
  await page.goto('/receipts');
  await expect(page.getByRole('table', { name: 'Receipts' }).locator('tbody tr')).toHaveCount(3);

  await page.goto('/receipts/new?material=ARGON');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByText('Enter a supplier')).toBeVisible();
  await page.getByLabel('Supplier').fill('Siam Gas');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL('/receipts/PR-0004');

  await page.getByLabel('Line 1 quantity').fill('3');
  await page.getByLabel('Line 1 unit').selectOption({ label: 'cyl' });
  await page.getByLabel('Line 1 lot').fill('AR-7781');
  await expect(page.getByTestId('stock-preview')).toHaveText('30 m³');
  await page.getByRole('button', { name: 'Post receipt PR-0004' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Receipt posted')).toBeVisible();
  await expect(page.getByTestId('receipt-status')).toHaveText('Posted');

  await page.goto('/');
  await expect(page.getByText('Argon gas low')).toHaveCount(0);
  await page.goto('/resources/ARGON');
  await expect(page.getByRole('table', { name: 'Ledger' }).getByRole('row', { name: /PR-0004/ })).toContainText('AR-7781');
});

test('a stale draft refreshes with a message, and a cancelled draft cannot be edited', async ({ page, browser }) => {
  await page.goto('/receipts/PR-0003');
  await expect(page.getByTestId('stock-preview')).toHaveText('20 kit');

  // Someone else saves first.
  const other = await (await browser.newContext()).newPage();
  await other.goto('/receipts/PR-0003');
  await other.getByLabel('Supplier', { exact: true }).fill('Other Supplier');
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(other.getByText('Receipt saved')).toBeVisible();
  await other.context().close();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('This receipt changed — refreshed.')).toBeVisible();
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveValue('Other Supplier');

  await page.getByRole('button', { name: 'Cancel receipt PR-0003' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel receipt' }).click();
  await expect(page.getByText('Receipt cancelled')).toBeVisible();
  await expect(page.getByTestId('receipt-status')).toHaveText('Cancelled');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Line 1 quantity')).toHaveCount(0);
});

test('a posted receipt is read-only', async ({ page }) => {
  await page.goto('/receipts/PR-0002');
  await expect(page.getByTestId('receipt-status')).toHaveText('Posted');
  await expect(page.getByText('Posted by')).toBeVisible();
  await expect(page.getByRole('button', { name: /Post|Save/ })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Receipt lines' })).toContainText('30 m³');
});

test('a failed post keeps the saved edits and the right version, so Save works afterwards', async ({ page }) => {
  await page.goto('/receipts/PR-0003');
  await page.getByLabel('Supplier reference').fill('DN-9');
  await page.getByRole('button', { name: 'Remove line 1' }).click();
  await page.getByRole('button', { name: 'Post receipt PR-0003' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Add at least one line before posting')).toBeVisible();

  await page.getByRole('button', { name: 'Add line' }).click();
  await page.getByLabel('Line 1 material').selectOption({ label: 'Sterile packaging kit' });
  await page.getByLabel('Line 1 unit').selectOption({ label: 'box' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Receipt saved')).toBeVisible();
  await expect(page.getByText('This receipt changed — refreshed.')).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Supplier reference')).toHaveValue('DN-9');
  await expect(page.getByLabel('Line 1 quantity')).toHaveValue('1');
});

test('on a phone, receipt lines stack as cards with visible labels', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/receipts/PR-0003');
  const line = page.getByRole('row', { name: 'Line 1' });
  await expect(line.getByText('Quantity', { exact: true })).toBeVisible();
  await expect(line.getByText('Lot', { exact: true })).toBeVisible();
  await expect(page.getByTestId('stock-preview')).toHaveText('20 kit');
  const box = await page.getByLabel('Line 1 lot').boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
});

test('a draft line whose unit was archived is caught on the page before Save', async ({ page }) => {
  await page.goto('/setup/units');
  await page.getByRole('button', { name: 'Archive unit box' }).click();
  await expect(page.getByRole('button', { name: 'Archive unit box' })).toHaveCount(0);

  await page.goto('/receipts/PR-0003');
  const unit = page.getByLabel('Line 1 unit');
  await expect(unit.locator('option:checked')).toHaveText('(unavailable)');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Choose a unit' }))
    .toHaveText('Choose a unit for Sterile packaging kit on line 1');
  await expect(unit).toHaveAttribute('aria-invalid', 'true');

  await unit.selectOption({ label: 'kit' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Receipt saved')).toBeVisible();
});

test('a receipt line with quantity 0 is refused on Save, and the draft keeps its saved quantity', async ({ page }) => {
  await page.goto('/receipts/PR-0003');
  await page.getByLabel('Line 1 quantity').fill('0');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Quantity' })).toHaveText('Quantity must be greater than 0');
  await page.goto('/receipts/PR-0003');
  await expect(page.getByLabel('Line 1 quantity')).toHaveValue('2');
});

test('posting with "hold for incoming inspection" books the stock but holds the lot until released', async ({ page }) => {
  await page.goto('/receipts/PR-0003');
  // The seeded draft has a lot (its kits expire, ADR-35); clear it to see the refusal.
  await page.getByLabel('Line 1 lot').fill('');
  await page.getByRole('button', { name: 'Post receipt PR-0003' }).click();
  let dialog = page.getByRole('alertdialog');
  await dialog.getByLabel('Hold these lots until incoming inspection').check();
  await dialog.getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Line 1 has no lot: give it one to hold it for inspection')).toBeVisible();
  await expect(page.getByTestId('receipt-status')).toHaveText('Draft');

  await page.getByLabel('Line 1 lot').fill('PK-2611-B');
  await page.getByRole('button', { name: 'Post receipt PR-0003' }).click();
  dialog = page.getByRole('alertdialog');
  await dialog.getByLabel('Hold these lots until incoming inspection').check();
  await dialog.getByRole('button', { name: 'Post receipt' }).click();
  await expect(page.getByText('Receipt posted, lots on hold for inspection')).toBeVisible();

  await page.getByRole('link', { name: 'PK-2611-B' }).click();
  await expect(page.getByRole('region', { name: 'Hold on Sterile packaging kit lot PK-2611-B' }))
    .toContainText('Incoming inspection (PR-0003)');
});
