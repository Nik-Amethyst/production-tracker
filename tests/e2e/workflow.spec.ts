import { expect, test } from '@playwright/test';

test('stations page lists the eight stations with the products routed through each, and the rules panel', async ({ page }) => {
  await page.goto('/setup/stations');
  const rows = page.getByRole('table', { name: 'Stations' }).locator('tbody tr');
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(2)).toContainText('3D Printing (SLS polymer)');
  await expect(rows.filter({ hasText: '3D Printing (SLS polymer)' })).toContainText('Knee cutting guide');
  const cnc = rows.filter({ hasText: 'CNC Finishing' });
  await expect(cnc).toContainText('Cranial plate');
  await expect(cnc).not.toContainText('Orbital floor implant');
  await expect(rows.filter({ hasText: 'Quality Inspection' })).toContainText('Inspection');
  await expect(page.getByRole('heading', { name: 'How the rules work' })).toBeVisible();
});
