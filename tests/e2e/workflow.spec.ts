import { expect, test } from '@playwright/test';

test('lists the eight stations with the products routed through each, and the rules panel', async ({ page }) => {
  await page.goto('/workflow');
  const stations = page.getByRole('list', { name: 'Stations' }).getByRole('listitem');
  await expect(stations).toHaveCount(8);
  await expect(stations.nth(2)).toContainText('3D Printing (SLS polymer)');
  await expect(stations.filter({ hasText: '3D Printing (SLS polymer)' })).toContainText('Knee cutting guide');
  const cnc = stations.filter({ hasText: 'CNC Finishing' });
  await expect(cnc).toContainText('Cranial plate');
  await expect(cnc).not.toContainText('Orbital floor implant');
  await expect(stations.filter({ hasText: 'Quality Inspection' })).toContainText('Inspection');
  await expect(page.getByRole('heading', { name: 'How the rules work' })).toBeVisible();
});
