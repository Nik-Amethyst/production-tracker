import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

// ADR-51: Reset demo data asks which demo data set to load.
test.afterEach(async ({ page }) => {
  // Leave the classic data for the specs that follow.
  await resetDemo(page);
});

test('the reset dialog lists the data sets, classic chosen, and loads the dental one', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Reset demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  const classic = dialog.getByRole('radio', { name: /Orthopaedic & cranio-maxillofacial/ });
  const dental = dialog.getByRole('radio', { name: /Dental implants & restorations/ });
  await expect(classic).toBeChecked();
  await expect(dental).not.toBeChecked();
  await expect(dental).toHaveAccessibleDescription(/zirconia crowns/);

  await dental.check();
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByText('Demo data reset: Dental implants & restorations')).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.goto('/board');
  await expect(page.getByRole('region', { name: /^Swiss Turning/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Zirconia Sintering/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Design Review/ })).toHaveCount(0);

  await page.goto('/orders/CO-0001');
  await expect(page.getByText('Kerry Express KEX-2611-0418')).toBeVisible();

  // Opening the dialog again starts from the classic data.
  await page.goto('/');
  await page.getByRole('button', { name: 'Reset demo data' }).click();
  await expect(page.getByRole('alertdialog').getByRole('radio', { name: /Orthopaedic/ })).toBeChecked();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep current data' }).click();
});
