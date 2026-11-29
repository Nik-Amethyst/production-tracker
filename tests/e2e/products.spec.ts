import { expect, test, type Page } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

async function addOperation(page: Page, n: number, station: string) {
  await page.getByRole('button', { name: 'Add operation' }).click();
  await page.getByLabel(`Operation ${n} station`).selectOption({ label: station });
}

test('create RIB-PLATE with a route and BOM, order it, and see it at Design Review', async ({ page }) => {
  await page.goto('/setup/products');
  await page.getByRole('button', { name: 'New product' }).click();
  const dialog = page.getByRole('dialog', { name: 'New product' });
  await dialog.getByLabel('Code').fill('rib-plate');
  await dialog.getByLabel('Name').fill('Rib plate');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL('/setup/products/RIB-PLATE/edit');
  await expect(page.getByText('Rib plate · no definition yet.', { exact: false })).toBeVisible();

  await addOperation(page, 1, 'Design Review');
  await addOperation(page, 2, '3D Printing (SLM)');
  await addOperation(page, 3, 'Quality Inspection');
  await addOperation(page, 4, 'Packaging & Release');
  await page.getByLabel('Operation 2 instructions').fill('Print flat, 60 micron layers.');

  await page.getByRole('button', { name: 'Add material' }).click();
  await page.getByLabel('BOM line 1 material').selectOption({ label: 'Ti-6Al-4V powder' });
  await page.getByLabel('BOM line 1 quantity').fill('0.3');
  await page.getByLabel('BOM line 1 operation').selectOption({ label: '2 · 3D Printing (SLM)' });
  await page.getByRole('button', { name: 'Add material' }).click();
  await page.getByLabel('BOM line 2 material').selectOption({ label: 'Sterile packaging kit' });
  await page.getByLabel('BOM line 2 quantity').fill('1');
  await page.getByLabel('BOM line 2 operation').selectOption({ label: '4 · Packaging & Release' });

  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page).toHaveURL('/setup/products/RIB-PLATE');
  await expect(page.getByTestId('product-revision')).toHaveText('Revision 1');
  await expect(page.getByText('Orderable', { exact: true })).toBeVisible();
  const ops = page.getByRole('listitem', { name: /^Operation \d$/ });
  await expect(ops).toHaveCount(4);
  await expect(ops.nth(1)).toContainText('3D Printing (SLM)');
  await expect(ops.nth(1)).toContainText('Ti-6Al-4V powder 0.3 kg');
  await expect(ops.nth(1)).toContainText('Print flat, 60 micron layers.');

  await page.goto('/orders');
  await page.getByRole('button', { name: 'New order' }).click();
  const order = page.getByRole('dialog', { name: 'New order' });
  await order.getByLabel('Product').selectOption({ label: 'Rib plate' });
  await order.getByLabel('Customer').selectOption({ index: 1 });
  await order.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByText('ORD-0016 created')).toBeVisible();
  await page.goto('/board');
  await expect(page.getByRole('region', { name: /Design Review/ })).toContainText('ORD-0016');
});

test('editing CRANIAL bumps its revision and leaves an existing order on the old recipe', async ({ page }) => {
  await page.goto('/orders/ORD-0001');
  await expect(page.getByTestId('product-revision')).toHaveText('Product rev 1');

  await page.goto('/setup/products/CRANIAL');
  await expect(page.getByTestId('product-revision')).toHaveText('Revision 1');
  await page.getByRole('link', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Add material' }).click();
  await page.getByLabel('BOM line 4 material').selectOption({ label: 'Ti-6Al-4V powder' });
  await page.getByLabel('BOM line 4 quantity').fill('0.1');
  await page.getByLabel('BOM line 4 operation').selectOption({ label: '4 · CNC Finishing' });
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page).toHaveURL('/setup/products/CRANIAL');
  await expect(page.getByTestId('product-revision')).toHaveText('Revision 2');
  await expect(page.getByRole('listitem', { name: 'Operation 4' })).toContainText('Ti-6Al-4V powder 0.1 kg');

  await page.goto('/orders/ORD-0001');
  await expect(page.getByTestId('product-revision')).toHaveText('Product rev 1');
  const cnc = page.getByRole('table', { name: 'Consumption' }).locator('tbody').filter({ hasText: 'CNC Finishing' });
  await expect(cnc).toContainText('CNC machine');
  await expect(cnc).not.toContainText('Ti-6Al-4V powder');
});

test('a second tab saving a stale definition is told and refreshed', async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await a.goto('/setup/products/CRANIAL/edit');
  await b.goto('/setup/products/CRANIAL/edit');
  await a.getByLabel('Operation 1 instructions').fill('Edited in tab A');
  await a.getByRole('button', { name: 'Save definition' }).click();
  await expect(a).toHaveURL('/setup/products/CRANIAL');

  await b.getByLabel('Operation 1 instructions').fill('Edited in tab B');
  await b.getByRole('button', { name: 'Save definition' }).click();
  await expect(b.getByText('This product changed — refreshed.')).toBeVisible();
  await expect(b.getByLabel('Operation 1 instructions')).toHaveValue('Edited in tab A');
});

test('operations can be moved and removed, and an incomplete operation is refused', async ({ page }) => {
  await page.goto('/setup/products/CRANIAL/edit');
  await page.getByRole('button', { name: 'Move operation 1 down' }).click();
  await expect(page.getByLabel('Operation 2 station')).toHaveValue(/\d+/);
  await page.getByRole('button', { name: 'Remove operation 2', exact: true }).click();
  await expect(page.getByRole('listitem', { name: /^Operation \d$/ })).toHaveCount(6);
  await page.getByRole('button', { name: 'Add operation' }).click();
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page.getByText('Operation 7: choose a station')).toBeVisible();
});

test('removing an operation keeps its BOM lines unassigned until they are reassigned', async ({ page }) => {
  await page.goto('/setup/products/CRANIAL/edit');
  const bomOp = page.getByLabel('BOM line 1 operation');
  const before = await bomOp.inputValue();
  expect(before).not.toBe('');
  const lines = await page.getByLabel(/^BOM line \d+ operation$/).count();
  // Remove the operation that BOM line 1 is consumed at.
  const opText = await bomOp.locator('option:checked').innerText();
  const n = opText.split(' ')[0];
  await page.getByRole('button', { name: `Remove operation ${n}`, exact: true }).click();
  await expect(page.getByLabel(/^BOM line \d+ operation$/)).toHaveCount(lines);
  await expect(bomOp).toHaveValue('');
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Choose an operation for' })).toBeVisible();
  for (let k = 1; k <= lines; k++) {
    const sel = page.getByLabel(`BOM line ${k} operation`);
    if ((await sel.inputValue()) === '') await sel.selectOption({ index: 1 });
  }
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page).toHaveURL('/setup/products/CRANIAL');
});

test('a product page separates its details from its definition', async ({ page }) => {
  await page.goto('/setup/products/CRANIAL');
  await expect(page.getByRole('link', { name: 'Edit definition' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit details of Cranial plate' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit details of Cranial plate' });
  await dialog.getByLabel('Name').fill('Cranial plate, large');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cranial plate, large' })).toBeVisible();
  await expect(page.getByTestId('product-revision')).toHaveText('Revision 1');
});

test('messages name an archived material plainly, without the picker\'s "(archived)" marker', async ({ page }) => {
  await page.goto('/setup/materials');
  await page.getByRole('button', { name: 'Archive PA12 nylon powder' }).click();
  await expect(page.getByRole('button', { name: 'Archive PA12 nylon powder' })).toHaveCount(0);

  await page.goto('/setup/products/KNEE-GUIDE/edit');
  await page.getByRole('button', { name: 'Remove operation 2', exact: true }).click();
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Choose an operation for' }))
    .toHaveText('Choose an operation for PA12 nylon powder');
});

test('a BOM quantity of 0 is refused and the revision does not change', async ({ page }) => {
  await page.goto('/setup/products/CRANIAL/edit');
  await page.getByLabel('BOM line 1 quantity').fill('0');
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Quantity' })).toContainText('greater than 0');
  await page.goto('/setup/products/CRANIAL');
  await expect(page.getByTestId('product-revision')).toHaveText('Revision 1');
});
