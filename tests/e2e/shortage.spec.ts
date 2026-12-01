import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

/** Cranial plate needs 0.6 kg of Ti-6Al-4V per unit; 50 units need 30 kg, far above the seeded stock. */
async function openShortOrder(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New order' }).click();
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await dialog.getByLabel('Product').selectOption({ label: 'Cranial plate' });
  await dialog.getByLabel('Customer').selectOption({ index: 1 });
  await dialog.getByLabel('Quantity').fill('50');
  await dialog.getByRole('button', { name: 'Create order' }).click();
  return dialog;
}

test('an order short of material asks first; Go back creates nothing', async ({ page }) => {
  const dialog = await openShortOrder(page);
  const prompt = page.getByRole('region', { name: 'Not enough material' });
  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole('list', { name: 'Short materials' })).toContainText(/Ti-6Al-4V powder: needs 30 kg, [\d.]+ kg available · used at 3D Printing \(SLM\)/);
  await prompt.getByRole('button', { name: 'Go back' }).click();
  await expect(prompt).toBeHidden();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Quantity')).toHaveValue('50');
  await expect(dialog.getByRole('button', { name: 'Create order' })).toBeVisible();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('Create anyway creates it as Material out of stock, shown on the order, board, list and dashboard', async ({ page }) => {
  await openShortOrder(page);
  const prompt = page.getByRole('region', { name: 'Not enough material' });
  await prompt.getByRole('button', { name: 'Create anyway' }).click();
  await expect(page.getByText('ORD-0016 created')).toBeVisible();

  await page.goto('/orders/ORD-0016');
  await expect(page.getByRole('heading', { name: 'Material out of stock' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Short materials' })).toContainText('Ti-6Al-4V powder: needs 30 kg');
  await expect(page.getByRole('list', { name: 'Short materials' })).toContainText('needed at 3D Printing (SLM)');
  await expect(page.getByText('Created while short of material')).toBeVisible();

  await page.goto('/board');
  const card = page.getByRole('article').filter({ hasText: 'ORD-0016' });
  await expect(card.getByText('Material out of stock')).toBeVisible();

  await page.goto('/orders?short=1');
  await expect(page.getByRole('link', { name: 'ORD-0016' })).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('list', { name: 'Needs attention' }).getByRole('link', { name: /ORD-0016 material out of stock/ })).toBeVisible();
});

test('an order with enough material is created without asking', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New order' }).click();
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await dialog.getByLabel('Product').selectOption({ label: 'Cranial plate' });
  await dialog.getByLabel('Customer').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByText('ORD-0016 created')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Not enough material' })).toHaveCount(0);
});

test('a product definition without BOM materials is refused', async ({ page }) => {
  await page.goto('/setup/products/KNEE-GUIDE/edit');
  while (await page.getByRole('button', { name: /^Remove BOM line \d+$/ }).count() > 0) {
    await page.getByRole('button', { name: /^Remove BOM line \d+$/ }).first().click();
  }
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'BOM' })).toHaveText('Add at least one material to the BOM');
});
