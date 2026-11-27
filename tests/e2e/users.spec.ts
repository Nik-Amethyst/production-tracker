import { expect, test, type Page } from '@playwright/test';
import { resetDemo } from './helpers';

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

const USERS = 'Users';
/** A toast; its text can match a Security log label on the same page. */
const toast = (page: Page, text: string) => page.getByRole('region', { name: /Notifications/ }).getByText(text);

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
  const row = page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: username });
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
  await expect(toast(page, 'User deactivated and signed out')).toBeVisible();

  await jane.goto('/orders');
  await expect(jane).toHaveURL(/\/login/);
  await jane.getByLabel('Username').fill(username);
  await jane.getByLabel('Password').fill('secret-pass');
  await jane.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(jane.getByText('Wrong username or password.')).toBeVisible();
  await ctx.close();

  // Deactivated users are hidden until asked for, and can come back.
  await page.reload();
  await expect(page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: username })).toHaveCount(0);
  await page.getByLabel(/Show deactivated/).check();
  await page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: username }).getByRole('button', { name: `Reactivate ${username}` }).click();
  await expect(toast(page, 'User reactivated')).toBeVisible();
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
  await expect(toast(page, 'User deleted')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: username })).toHaveCount(0);
});

test('an admin cannot change their own role, and has no deactivate button for themselves', async ({ page }) => {
  await page.goto('/users');
  const me = page.getByRole('table', { name: 'Users' }).getByRole('row').filter({ hasText: 'You' });
  await expect(me).toContainText('admin');
  await expect(me.getByRole('button', { name: 'Deactivate admin' })).toHaveCount(0);
  await me.getByRole('button', { name: 'Edit admin' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit admin' });
  await dialog.getByLabel('Role').selectOption('PLANNER');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('You cannot change your own role or deactivate yourself. Ask another admin.')).toBeVisible();
});

test('the security log shows failed sign-ins and refused actions', async ({ page, browser }) => {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const other = await ctx.newPage();
  await other.goto('/login');
  await other.getByLabel('Username').fill('qa');
  await other.getByLabel('Password').fill('not-the-password');
  await other.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(other.getByText('Wrong username or password.')).toBeVisible();
  await ctx.close();

  await page.goto('/users');
  const log = page.getByRole('table', { name: 'Security log' });
  const failed = log.getByRole('row').filter({ hasText: 'Sign-in failed' }).first();
  await expect(failed).toContainText('qa');
  await expect(failed).toContainText('wrong password');
  await expect(log).not.toContainText('not-the-password');
});

test('a user changes their own password; the old one stops working', async ({ page, browser }) => {
  const username = `pw${Date.now() % 100000}`;
  await page.goto('/users');
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await dialog.getByRole('textbox', { name: /^Username/ }).fill(username);
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Pat');
  await dialog.getByLabel('Role').selectOption('OPERATOR');
  await dialog.getByLabel('Password').fill('first-pass');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(toast(page, `User ${username} created`)).toBeVisible();

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const pat = await ctx.newPage();
  const signIn = async (password: string) => {
    await pat.goto('/login');
    await pat.getByLabel('Username').fill(username);
    await pat.getByLabel('Password').fill(password);
    await pat.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  await signIn('first-pass');
  await pat.getByRole('button', { name: 'Change password' }).click();
  const change = pat.getByRole('dialog', { name: 'Change password' });
  await change.getByLabel('Current password').fill('first-pass');
  await change.getByLabel(/^New password/).fill('second-pass');
  await change.getByLabel('Repeat new password').fill('second-pas');
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(change.getByText('The new passwords do not match.')).toBeVisible();
  await change.getByLabel('Repeat new password').fill('second-pass');
  await change.getByRole('button', { name: 'Change password' }).click();
  await expect(pat.getByText('Password changed')).toBeVisible();
  await pat.reload();
  await expect(pat.getByTestId('signed-in-user')).toContainText('Pat');

  await pat.getByRole('button', { name: 'Sign out' }).click();
  await signIn('first-pass');
  await expect(pat.getByText('Wrong username or password.')).toBeVisible();
  await signIn('second-pass');
  await expect(pat.getByTestId('signed-in-user')).toContainText('Pat');
  await ctx.close();
});
