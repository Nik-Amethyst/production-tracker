import { expect, test } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

/**
 * Products made of products, sub-orders, locations and serial numbers (ADR-47), from the seeded
 * kit: ORD-0015 is 2 spinal fixation kits; 6 pedicle screws were in stock, so it made SUB-0001 (4
 * rods) and SUB-0002 (2 screws).
 */
test.beforeEach(async ({ page }) => { await resetDemo(page); });

test('the order list hides sub-orders until asked; a sub-order says which order it is for', async ({ page }) => {
  await page.goto('/orders');
  const table = page.getByRole('table');
  await expect(table).toContainText('ORD-0015');
  await expect(table).not.toContainText('SUB-0001');
  await page.getByLabel('Show sub-orders').check();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/sub=1/);
  const sub = table.getByRole('row').filter({ hasText: 'SUB-0001' });
  await expect(sub).toContainText('for ORD-0015');
  await expect(sub).toContainText('Spinal rod');
  await expect(sub.getByTestId('location')).toHaveText('Stock');
});

test('the kit shows its parts; its packing step waits for them', async ({ page }) => {
  await page.goto('/orders/ORD-0015');
  const parts = page.getByRole('list', { name: 'Sub-orders' });
  await expect(parts.getByRole('listitem')).toHaveCount(2);
  await expect(parts).toContainText('SUB-0001');
  await expect(parts).toContainText('Spinal rod × 4');
  await expect(parts).toContainText('Pedicle screw × 2');
  await expect(page.getByTestId('order-location')).toHaveText('Location: Stock');

  await page.getByRole('link', { name: 'SUB-0001' }).click();
  await expect(page.getByTestId('parent-order')).toHaveText('Makes parts for ORD-0015');
  // It goes with its order: no Cancel the server would refuse; the kit itself can be cancelled.
  await expect(page.getByRole('button', { name: 'Start SUB-0001' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel order SUB-0001' })).toHaveCount(0);
  await page.goto('/orders/ORD-0015');
  await expect(page.getByRole('button', { name: 'Cancel order ORD-0015' })).toBeVisible();
});

test('starting a step moves the order to its station and machine', async ({ page }) => {
  await page.goto('/board');
  const print = page.getByRole('region', { name: /^3D Printing \(SLM\)/ });
  // SUB-0001 waits at printing like any order; its card says what it is for.
  const card = print.getByRole('list', { name: 'Waiting' }).getByRole('listitem').filter({ hasText: 'SUB-0001' });
  await expect(card.getByTestId('card-parent')).toHaveText('Part for ORD-0015');
  // Make room at the printers, then start it.
  const busy = print.getByRole('list', { name: 'In progress' }).getByRole('listitem');
  while (await busy.count() >= 2) {
    const code = (await busy.first().getByRole('link').first().innerText()).trim();
    await print.getByRole('button', { name: `Complete ${code}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Complete step' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
  await card.getByRole('button', { name: 'Start SUB-0001' }).click();
  const dialog = page.getByRole('dialog', { name: /^Start / });
  const machine = (await dialog.getByLabel('Machine').locator('option:checked').innerText()).split(' — ')[0];
  await confirmStart(page);
  await page.goto('/orders/SUB-0001');
  await expect(page.getByTestId('order-location')).toHaveText(new RegExp(`^Location: 3D Printing \\(SLM\\) - .+`));
  expect(machine).toBeTruthy();
});

test('staff create one order with two products: a customer order with an order per product', async ({ page }) => {
  await page.goto('/board');
  await page.getByRole('button', { name: 'New order' }).click();
  const dialog = page.getByRole('dialog', { name: 'New order' });
  await dialog.getByLabel('Product', { exact: true }).selectOption({ label: 'Cranial plate' });
  await dialog.getByRole('button', { name: 'Add another product' }).click();
  await dialog.getByLabel('Product 2').selectOption({ label: 'Knee cutting guide' });
  await dialog.getByLabel('Quantity 2').fill('3');
  await dialog.getByLabel('Customer').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByText('CO-0001 created — ORD-0016, ORD-0017')).toBeVisible();
  await page.goto('/orders/ORD-0017');
  await expect(page.getByTestId('customer-order')).toHaveText('Item 2 of 2 in CO-0001');

  // The customer order is the order (ADR-49): one row, its items only with sub-orders.
  await page.goto('/orders');
  const table = page.getByRole('table');
  const co = table.getByTestId('customer-order-row').filter({ hasText: 'CO-0001' });
  await expect(co).toContainText('Cranial plate × 1, Knee cutting guide × 3');
  await expect(co).toContainText('0 of 2 items finished');
  await expect(table).not.toContainText('ORD-0017');
  await page.getByLabel('Show sub-orders').check();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(table.getByRole('row').filter({ hasText: 'ORD-0017' })).toContainText('for CO-0001');

  await co.getByRole('link', { name: 'CO-0001' }).click();
  await expect(page.getByTestId('ship-status')).toHaveText('0 of 2 items finished. It ships when all of them are.');
  await expect(page.getByRole('button', { name: 'Ship CO-0001' })).toHaveCount(0); // ADR-50: not until every item is finished
  await expect(page.getByRole('table', { name: 'Items' }).getByRole('row')).toHaveCount(3);
});

test('a product\'s lot and serial settings, and components in its BOM', async ({ page }) => {
  await page.goto('/setup/products/KIT');
  await expect(page.getByTestId('tracking')).toHaveText('Tracked by lot number');
  await expect(page.locator('main')).toContainText('Spinal rod');
  await page.goto('/resources/SCREW');
  await expect(page.getByRole('list', { name: 'Locations' })).toContainText('Stock: 6 pcs');
});
