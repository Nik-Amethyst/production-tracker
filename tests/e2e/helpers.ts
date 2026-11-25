import { expect, type Page } from '@playwright/test';

/** Reset demo data through the UI (footer button + confirm), so each spec starts from the seed. */
export async function resetDemo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Reset demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByText('Demo data reset')).toBeVisible();
  await expect(dialog).toBeHidden();
}
