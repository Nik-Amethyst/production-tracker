import { expect, test } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

/** Customers on orders, serial or lot on every finished device, and Trace (ADR-36). */
test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

test('Setup → Customers: create, edit, and a customer with orders is archived, not deleted', async ({ page }) => {
  await page.goto('/setup/customers');
  const table = page.getByRole('table', { name: 'Customers' });
  await expect(table.getByRole('row', { name: /Northgate General Hospital/ })).toContainText(/\d+ orders?/);

  await page.getByRole('button', { name: 'New customer' }).click();
  const create = page.getByRole('dialog', { name: 'New customer' });
  await create.getByLabel('Code').fill('rvh');
  await create.getByRole('textbox', { name: /^Name/ }).fill('Riverside Hospital');
  await create.getByRole('textbox', { name: /^Email/ }).fill('not-an-email');
  await create.getByRole('button', { name: 'Create' }).click();
  await expect(create.getByText('Enter a valid email address')).toBeVisible();
  await create.getByRole('textbox', { name: /^Email/ }).fill('or@riverside.example');
  await create.getByRole('button', { name: 'Create' }).click();
  await expect(create).toBeHidden();
  await expect(table.getByRole('row', { name: /Riverside Hospital/ })).toContainText('RVH');

  await page.getByRole('button', { name: 'Delete Northgate General Hospital' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Northgate General Hospital has orders — archive them instead.')).toBeVisible();
});

test('a new order needs a customer, and shows it on the order', async ({ page }) => {
  await page.goto('/board');
  await page.getByRole('button', { name: 'New order' }).click();
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await dialog.getByLabel('Product').selectOption({ label: 'Talus replacement' });
  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(dialog.getByText('Choose a customer')).toBeVisible();
  await dialog.getByLabel('Customer').selectOption({ label: 'Seabreeze Hospital' });
  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByText('ORD-0016 created')).toBeVisible();
  await page.goto('/orders/ORD-0016');
  await expect(page.getByTestId('order-customer')).toHaveText('Seabreeze Hospital');
  await page.goto('/orders?q=seabreeze');
  await expect(page.getByRole('row', { name: /ORD-0016/ })).toContainText('Seabreeze Hospital');
});

test('a finished order gets its serials or lot, and Trace leads back to it', async ({ page }) => {
  await page.goto('/board');
  const pack = page.getByRole('region', { name: /^Packaging & Release / });
  const code = (await pack.getByRole('list', { name: 'Waiting' }).getByRole('link').first().innerText()).trim();
  await page.goto(`/orders/${code}`);
  await page.getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(page);
  await page.getByRole('button', { name: `Complete ${code}` }).click();
  await page.getByRole('dialog', { name: 'Complete Packaging & Release' }).getByRole('button', { name: 'Complete step' }).click();
  await expect(page.getByText(`${code} finished`)).toBeVisible();

  const ids = page.getByTestId('device-ids');
  await expect(ids).toHaveText(/^(Serials? SN-|Lot LOT-)[A-Z0-9-]+-\d{6}-\d{2}/);
  const first = (await ids.locator('span').last().innerText()).split(', ')[0];
  const customer = (await page.getByTestId('order-customer').innerText()).trim();

  await page.goto('/trace');
  await page.getByLabel('Serial, lot, order or customer order').fill(first.toLowerCase());
  await page.getByRole('button', { name: 'Trace' }).click();
  const result = page.getByRole('region', { name: `Trace of ${code}` });
  await expect(result).toContainText(customer);
  await expect(result.locator('mark')).toHaveText(first);
  await expect(result.getByRole('table', { name: `Who made ${code}` }).locator('tbody tr')).not.toHaveCount(0);
  await expect(result.getByRole('table', { name: `Material lots in ${code}` })).toContainText('Sterile packaging kit');
  await result.getByRole('link', { name: 'Device history record' }).click();
  await expect(page.getByText(first)).toBeVisible();

  await page.goto('/trace?q=SN-NOPE-000000-01');
  await expect(page.getByRole('status')).toContainText('Nothing found for SN-NOPE-000000-01');
});

test('the product definition says how devices are tracked', async ({ page }) => {
  await page.goto('/setup/products/CRANIAL');
  await expect(page.getByTestId('tracking')).toHaveText('Tracked by serial number');
  await page.goto('/setup/products/KNEE-GUIDE');
  await expect(page.getByTestId('tracking')).toHaveText('Tracked by lot number');
  await page.goto('/setup/products/KNEE-GUIDE/edit');
  await expect(page.getByLabel('Has lot number')).toBeChecked();
  await expect(page.getByLabel('Has serial number')).not.toBeChecked();
});
