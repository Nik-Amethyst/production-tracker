import { expect, test as setup } from '@playwright/test';

/** Sign in as the demo admin once; the other specs reuse this session (playwright.config.ts). */
setup('sign in as admin', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('signed-in-user')).toContainText('Ploy');
  await page.context().storageState({ path: 'playwright/.auth/admin.json' });
});
