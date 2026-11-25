import { expect, test } from '@playwright/test';

test('lists the seven steps with recipes and the rules panel', async ({ page }) => {
  await page.goto('/workflow');
    const steps = page.getByRole('list', { name: 'Steps' }).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3 }) });
  await expect(steps).toHaveCount(7);
  const print = steps.filter({ hasText: '3D Printing (SLM)' });
  await expect(print).toContainText('0.6 kg');
  await expect(print).toContainText('Ti-6Al-4V powder');
  await expect(steps.filter({ hasText: 'Quality Inspection' })).toContainText('Inspection');
  await expect(page.getByRole('heading', { name: 'How the rules work' })).toBeVisible();
});
