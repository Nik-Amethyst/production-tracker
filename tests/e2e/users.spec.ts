import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

const USERS = 'Users';

test('admin creates a user who can sign in, and deactivating them signs them out', async ({ page, browser }) => {
  const username = `jane${Date.now() % 100000}`;
  await page.goto('/');
  await page.getByRole('link', { name: 'Users' }).click();
  await expect(page.getByRole('heading', { name: USERS, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await dialog.getByRole('textbox', { name: /^Username/ }).fill(username);
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Jane');
  await dialog.getByLabel('Role').selectOption('QA');
  await dialog.getByLabel('Password').fill('abc1234');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog.getByText('Password must be at least 8 characters')).toBeVisible();
  await dialog.getByLabel('Password').fill('secret-pass');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByText(`User ${username} created`)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: username });
  await expect(row).toContainText('Never');
  await expect(row.getByRole('button', { name: `Delete ${username}` })).toBeVisible();

  // Jane signs in elsewhere.
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const jane = await ctx.newPage();
  await jane.goto('/login');
  await jane.getByLabel('Username').fill(username);
  await jane.getByLabel('Password').fill('secret-pass');
  await jane.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(jane.getByTestId('signed-in-user')).toContainText('Jane');

  // Having signed in, she can be deactivated but not deleted.
  await page.reload();
  await expect(row.getByRole('button', { name: `Delete ${username}` })).toHaveCount(0);
  await row.getByRole('button', { name: `Deactivate ${username}` }).click();
  await expect(page.getByText('User deactivated and signed out')).toBeVisible();

  await jane.goto('/orders');
  await expect(jane).toHaveURL(/\/login/);
  await jane.getByLabel('Username').fill(username);
  await jane.getByLabel('Password').fill('secret-pass');
  await jane.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(jane.getByText('Wrong username or password.')).toBeVisible();
  await ctx.close();

  // Deactivated users are hidden until asked for, and can come back.
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: username })).toHaveCount(0);
  await page.getByLabel(/Show deactivated/).check();
  await page.getByRole('row').filter({ hasText: username }).getByRole('button', { name: `Reactivate ${username}` }).click();
  await expect(page.getByText('User reactivated')).toBeVisible();
});

test('a user who never signed in can be deleted', async ({ page }) => {
  // Users survive Reset demo, so this test makes its own instead of deleting a demo account.
  const username = `temp${Date.now() % 100000}`;
  await page.goto('/users');
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await dialog.getByRole('textbox', { name: /^Username/ }).fill(username);
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Temp');
  await dialog.getByLabel('Role').selectOption('OPERATOR');
  await dialog.getByLabel('Password').fill('secret-pass');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('button', { name: `Delete ${username}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('User deleted')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: username })).toHaveCount(0);
});

test('an admin cannot change their own role, and has no deactivate button for themselves', async ({ page }) => {
  await page.goto('/users');
  const me = page.getByRole('row').filter({ hasText: 'You' });
  await expect(me).toContainText('admin');
  await expect(me.getByRole('button', { name: 'Deactivate admin' })).toHaveCount(0);
  await me.getByRole('button', { name: 'Edit admin' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit admin' });
  await dialog.getByLabel('Role').selectOption('PLANNER');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('You cannot change your own role or deactivate yourself. Ask another admin.')).toBeVisible();
});
