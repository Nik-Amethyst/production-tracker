import { expect, test, type Page } from '@playwright/test';
import { resetDemo } from './helpers';

// ADR-53: three workspaces that start empty and keep their data between switches.
test.afterEach(async ({ page }) => {
  // Back to the classic demo data for the specs that follow.
  await resetDemo(page);
});

async function openWorkspace(page: Page, n: 1 | 2 | 3, opts: { empty?: boolean } = {}) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Change demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('radio', { name: new RegExp(`^Workspace ${n}`) }).check();
  if (opts.empty) await dialog.getByRole('checkbox', { name: new RegExp(`Empty Workspace ${n} first`) }).check();
  await dialog.getByRole('button', { name: opts.empty ? 'Empty and open' : 'Open' }).click();
  await expect(page.getByText(`${opts.empty ? 'Emptied and opened' : 'Opened'} Workspace ${n}`)).toBeVisible();
  await expect(dialog).toBeHidden();
}

test('a workspace starts empty, keeps what you add, and can be emptied again', async ({ page }) => {
  await openWorkspace(page, 1);
  // Still signed in, now in the workspace.
  await expect(page.getByTestId('signed-in-user')).toContainText('Ploy');
  await expect(page.getByTestId('open-data')).toHaveText('Workspace 1 (your workspace)');

  // Every main page works on an empty factory.
  for (const path of ['/', '/board', '/orders', '/resources', '/lots', '/receipts', '/setup/products', '/setup/stations', '/work']) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
  }
  await page.goto('/orders');
  await expect(page.getByText('0 orders')).toBeVisible();

  // Standard units are there; add one of our own.
  await page.goto('/setup/units');
  await expect(page.getByRole('cell', { name: 'Kilogram' })).toBeVisible();
  await page.getByRole('button', { name: 'New unit' }).click();
  const dialog = page.getByRole('dialog', { name: 'New unit' });
  await dialog.getByLabel('Code').fill('tray');
  await dialog.getByLabel('Name').fill('Sterile tray');
  await dialog.getByLabel('Measures').selectOption('COUNT');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();

  // Away to the demo data and back: the unit is still there.
  await resetDemo(page);
  await expect(page.getByTestId('open-data')).toContainText('Demo data since');
  await page.goto('/setup/units');
  await expect(page.getByRole('cell', { name: 'Sterile tray' })).toHaveCount(0);
  await openWorkspace(page, 1);
  await page.goto('/setup/units');
  await expect(page.getByRole('cell', { name: 'Sterile tray' })).toBeVisible();

  // The other workspaces are separate.
  await openWorkspace(page, 2);
  await page.goto('/setup/units');
  await expect(page.getByRole('cell', { name: 'Sterile tray' })).toHaveCount(0);
});

test('a workspace with data offers to empty it first', async ({ page }) => {
  await openWorkspace(page, 3);
  await page.goto('/setup/customers');
  await page.getByRole('button', { name: 'New customer' }).click();
  const dialog = page.getByRole('dialog', { name: 'New customer' });
  await dialog.getByLabel('Code').fill('RIVER');
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Riverside Clinic');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('cell', { name: 'Riverside Clinic' })).toBeVisible();

  await openWorkspace(page, 3, { empty: true });
  await page.goto('/setup/customers');
  await expect(page.getByRole('cell', { name: 'Riverside Clinic' })).toHaveCount(0);
});
