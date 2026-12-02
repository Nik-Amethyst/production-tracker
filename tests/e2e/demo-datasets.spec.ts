import { expect, test } from '@playwright/test';
import { resetDemo } from './helpers';

// ADR-51: Change demo data asks which demo data set to load.
test.afterEach(async ({ page }) => {
  // Leave the classic data for the specs that follow.
  await resetDemo(page);
});

test('the dialog lists the data sets, the loaded one chosen, and loads the dental one', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Change demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  const classic = dialog.getByRole('radio', { name: /Orthopaedic & cranio-maxillofacial/ });
  const dental = dialog.getByRole('radio', { name: /Dental implants & restorations/ });
  await expect(classic).toBeChecked();
  await expect(dental).not.toBeChecked();
  await expect(dental).toHaveAccessibleDescription(/zirconia crowns/);

  await dental.check();
  await dialog.getByRole('button', { name: 'Load' }).click();
  await expect(page.getByText('Demo data loaded: Dental implants & restorations')).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.goto('/board');
  await expect(page.getByRole('region', { name: /^Swiss Turning/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Zirconia Sintering/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Design Review/ })).toHaveCount(0);

  await page.goto('/orders/CO-0001');
  await expect(page.getByText('Kerry Express KEX-2611-0418')).toBeVisible();

  // Opening the dialog again starts from what is loaded now.
  await page.goto('/');
  await page.getByRole('button', { name: 'Change demo data' }).click();
  await expect(page.getByRole('alertdialog').getByRole('radio', { name: /Dental implants/ })).toBeChecked();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Back' }).click();
});

test('a kit lists its BOM one line per part, like the SOP', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Change demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('radio', { name: /Dental implants & restorations/ }).check();
  await dialog.getByRole('button', { name: 'Load' }).click();
  await expect(page.getByText('Demo data loaded: Dental')).toBeVisible();

  await page.goto('/setup/products/KIT');
  const bom = page.getByRole('list', { name: 'Bill of materials' });
  await expect(bom.getByRole('listitem').filter({ hasText: 'Implant fixture' })).toContainText('4 pcs');
  await expect(bom.getByRole('listitem').filter({ hasText: 'Cover screw' })).toContainText('4 pcs');
  await expect(bom.getByRole('listitem').filter({ hasText: 'Healing abutment' })).toContainText('4 pcs');
  await expect(bom.getByRole('listitem').filter({ hasText: 'Implant fixture' })).toContainText('Made in-house');
  await expect(bom.getByRole('listitem').filter({ hasText: 'Implant kit tray' })).toContainText(/Used at \d+\./);
});
