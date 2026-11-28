import { expect, test, type Page } from '@playwright/test';
import { resetDemo } from './helpers';

/**
 * Two people, two tabs, the same record (ADR-33). Both open the edit dialog; the first to save
 * wins; the second is told who-changed-what in plain words, the dialog closes, and the page shows
 * the saved values instead of silently overwriting them.
 */
test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

async function openEdit(page: Page, url: string, button: string) {
  await page.goto(url);
  await page.getByRole('button', { name: button }).click();
  return page.getByRole('dialog', { name: button });
}

test('two people edit the same station: the second save is refused, not lost', async ({ page, context }) => {
  const pageB = await context.newPage();
  // Packaging's capacity is a typed number (ADR-34), so both edit the same field.
  const a = await openEdit(page, '/setup/stations', 'Edit Packaging & Release');
  const b = await openEdit(pageB, '/setup/stations', 'Edit Packaging & Release');

  await a.getByLabel('Orders at a time').fill('4');
  await a.getByRole('button', { name: 'Save' }).click();
  await expect(a).toBeHidden();

  await b.getByLabel('Orders at a time').fill('1');
  await b.getByRole('button', { name: 'Save' }).click();
  await expect(pageB.getByText('Packaging & Release was changed by someone else since you opened it — refreshed. Open it again to see the latest.')).toBeVisible();
  await expect(b).toBeHidden();

  // B's page now shows A's value; reopening starts from it, and saving works.
  const row = pageB.getByRole('table', { name: 'Stations' }).getByRole('row', { name: /Packaging & Release/ });
  await expect(row).toContainText('4');
  const again = await openEdit(pageB, '/setup/stations', 'Edit Packaging & Release');
  await expect(again.getByLabel('Orders at a time')).toHaveValue('4');
  await again.getByLabel('Orders at a time').fill('3');
  await again.getByRole('button', { name: 'Save' }).click();
  await expect(again).toBeHidden();
  await expect(row).toContainText('3');
  await pageB.close();
});

test('two admins change the same person in Setup → Labour', async ({ page, context }) => {
  const pageB = await context.newPage();
  const a = await openEdit(page, '/setup/labour', 'Edit Suda');
  const b = await openEdit(pageB, '/setup/labour', 'Edit Suda');

  await a.getByLabel('Role').selectOption({ label: 'Technician' });
  await a.getByRole('button', { name: 'Save' }).click();
  await expect(a).toBeHidden();

  await b.getByRole('textbox', { name: /^Name/ }).fill('Suda P.');
  await b.getByRole('button', { name: 'Save' }).click();
  await expect(pageB.getByText(/^Suda was changed by someone else since you opened it/)).toBeVisible();
  const people = pageB.getByRole('table', { name: 'People' });
  await expect(people.getByRole('row', { name: /^Suda\b/ })).toContainText('Technician');
  await expect(people.getByRole('row', { name: /^Suda P\./ })).toHaveCount(0);
  await pageB.close();
});

test('a record deleted while someone edits it: their save says so and the row is gone', async ({ page, context }) => {
  // A fresh role nobody has, so it can be deleted.
  await page.goto('/setup/labour');
  await page.getByRole('button', { name: 'New role' }).click();
  const create = page.getByRole('dialog', { name: 'New role' });
  await create.getByLabel('Code').fill('TEMP');
  await create.getByRole('textbox', { name: /^Name/ }).fill('Temporary');
  await create.getByRole('button', { name: 'Create' }).click();
  await expect(create).toBeHidden();

  const pageB = await context.newPage();
  const b = await openEdit(pageB, '/setup/labour', 'Edit Temporary');

  await page.getByRole('button', { name: 'Delete Temporary' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('alertdialog')).toBeHidden();

  await b.getByRole('textbox', { name: /^Name/ }).fill('Temporary 2');
  await b.getByRole('button', { name: 'Save' }).click();
  await expect(pageB.getByText('Role not found — it may have been deleted.')).toBeVisible();
  await expect(b).toBeHidden();
  await expect(pageB.getByRole('table', { name: 'Roles' }).getByRole('row', { name: /^Temporary/ })).toHaveCount(0);
  await pageB.close();
});
