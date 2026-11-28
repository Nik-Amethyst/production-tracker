import { expect, test, type Page } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

const row = (page: Page, table: string, text: string | RegExp) =>
  page.getByRole('table', { name: table }).getByRole('row').filter({ hasText: text });

test('units: create a unit, then a conversion for PACK', async ({ page }) => {
  await page.goto('/setup/units');
  await page.getByRole('button', { name: 'New unit' }).click();
  let dialog = page.getByRole('dialog', { name: 'New unit' });
  await dialog.getByLabel('Code').fill('pkt');
  await dialog.getByLabel('Name').fill('Packet');
  await dialog.getByLabel('Measures').selectOption('COUNT');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, 'Units', 'Packet')).toBeVisible();

  await page.getByRole('button', { name: 'New conversion' }).click();
  dialog = page.getByRole('dialog', { name: 'New conversion' });
  await dialog.getByLabel('From', { exact: true }).selectOption({ label: 'pkt — Packet' });
  await dialog.getByLabel('To', { exact: true }).selectOption({ label: 'kit — Kit' });
  await dialog.getByLabel('Factor').fill('5');
  await dialog.getByLabel('Material').selectOption({ label: 'Sterile packaging kit' });
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  const conv = row(page, 'Conversions', 'pkt');
  await expect(conv).toContainText('kit');
  await expect(conv).toContainText('5');
  await expect(conv).toContainText('Sterile packaging kit');
});

test('materials: create one, see it in Stock with 0 on hand, delete it', async ({ page }) => {
  await page.goto('/setup/materials');
  await page.getByRole('button', { name: 'New material' }).click();
  const dialog = page.getByRole('dialog', { name: 'New material' });
  await dialog.getByLabel('Code').fill('cocr');
  await dialog.getByLabel('Name').fill('CoCr powder');
  await dialog.getByLabel('Unit').selectOption({ label: 'kg — Kilogram' });
  await dialog.getByLabel('Low-stock threshold').fill('2');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, 'Materials', 'CoCr powder')).toContainText('COCR');

  await page.goto('/resources');
  await expect(row(page, 'Materials', 'CoCr powder')).toContainText('0 kg');

  await page.goto('/setup/materials');
  await page.getByRole('button', { name: 'Delete CoCr powder' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(row(page, 'Materials', 'CoCr powder')).toHaveCount(0);
});

test('machine types have no low-stock threshold', async ({ page }) => {
  for (const [path, button] of [['/setup/machines', 'New machine type']] as const) {
    await page.goto(path);
    await page.getByRole('button', { name: button }).click();
    const dialog = page.getByRole('dialog', { name: button });
    await expect(dialog.getByLabel('Name')).toBeVisible();
    await expect(dialog.getByLabel('Low-stock threshold')).toHaveCount(0);
  }
});

test('archiving hides a material until Show archived is on; restore brings it back', async ({ page }) => {
  await page.goto('/setup/materials');
  await expect(row(page, 'Materials', 'PA12 nylon powder')).toBeVisible();
  await page.getByRole('button', { name: 'Archive PA12 nylon powder' }).click();
  await expect(row(page, 'Materials', 'PA12 nylon powder')).toHaveCount(0);

  await page.getByLabel('Show archived').check();
  const archived = row(page, 'Materials', 'PA12 nylon powder');
  await expect(archived).toContainText('Archived');
  await page.getByRole('button', { name: 'Restore PA12 nylon powder' }).click();
  await expect(archived).not.toContainText('Archived');
  await expect(page.getByRole('button', { name: 'Archive PA12 nylon powder' })).toBeVisible();
});

test('deleting a material that is in use is refused with the archive hint', async ({ page }) => {
  await page.goto('/setup/materials');
  await page.getByRole('button', { name: 'Delete Ti-6Al-4V powder' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog.getByText('Ti-6Al-4V powder is in use — archive it instead.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(row(page, 'Materials', 'Ti-6Al-4V powder')).toBeVisible();
});

test('search narrows the list', async ({ page }) => {
  await page.goto('/setup/materials');
  await page.getByLabel('Search Materials').fill('argon');
  await expect(page.getByRole('table', { name: 'Materials' }).locator('tbody tr')).toHaveCount(1);
});

test('stations: edit capacity, reorder, and the board shows the new capacity', async ({ page }) => {
  await page.goto('/setup/stations');
  await page.getByRole('button', { name: 'Edit 3D Printing (SLS polymer)' }).click();
  const dialog = page.getByRole('dialog', { name: /Edit 3D Printing/ });
  // It counts its one machine; switch to a typed number (ADR-34).
  await dialog.getByLabel('Capacity').selectOption('FIXED');
  await dialog.getByLabel('Orders at a time').fill('2');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/board');
  await expect(page.getByRole('heading', { name: /3D Printing \(SLS polymer\)/ })).toContainText('/2');

  await page.goto('/setup/stations');
  const names = () => page.getByRole('table', { name: 'Stations' }).locator('tbody tr th').allInnerTexts();
  const before = await names();
  await page.getByRole('button', { name: 'Move 3D Printing (SLS polymer) up' }).click();
  await expect.poll(async () => (await names())[1]).toBe(before[2]);
});

test('station capacity must be 1 to 20', async ({ page }) => {
  await page.goto('/setup/stations');
  await page.getByRole('button', { name: 'Edit 3D Printing (SLS polymer)' }).click();
  const dialog = page.getByRole('dialog', { name: /Edit 3D Printing/ });
  await dialog.getByLabel('Capacity').selectOption('FIXED');
  await dialog.getByLabel('Orders at a time').fill('21');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Capacity must be from 1 to 20')).toBeVisible();
});
