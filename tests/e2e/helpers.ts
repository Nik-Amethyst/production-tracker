import { expect, type Browser, type Page } from '@playwright/test';

/** Reset demo data through the UI (footer button + confirm), so each spec starts from the seed. */
export async function resetDemo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Reset demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByText('Demo data reset')).toBeVisible();
  await expect(dialog).toBeHidden();
}

/** Sign in through the login page's demo account button (password demo). */
export async function signInAs(page: Page, role: 'Admin' | 'Planner' | 'Operator' | 'QA' | 'Customer'): Promise<void> {
  await page.goto('/login');
  await page.getByRole('button', { name: new RegExp(`^Sign in as ${role}\\b`) }).click();
  await expect(page.getByTestId('signed-in-user')).toBeVisible();
}

/** A browser context with no session, for specs that sign in as someone else. */
export const signedOut = { storageState: { cookies: [], origins: [] } };

/** Reset demo data as the admin in a context of its own, for specs whose page is signed out. */
export async function resetDemoAsAdmin(browser: Browser): Promise<void> {
  const ctx = await browser.newContext({ storageState: 'playwright/.auth/admin.json' });
  await resetDemo(await ctx.newPage());
  await ctx.close();
}

/**
 * Confirm the Start dialog that the card's Start button opened (ADR-32): optionally pick who
 * does the step (otherwise the preselected first free person), then press the dialog's Start.
 * Returns the name of the person it started with.
 */
export async function confirmStart(page: Page, person?: string): Promise<string> {
  const dialog = page.getByRole('dialog', { name: /^Start / });
  const who = dialog.getByLabel('Who does it');
  if (person) await who.selectOption((await who.locator('option', { hasText: new RegExp(`^${person} — `) }).getAttribute('value'))!);
  const chosen = (await who.locator('option:checked').innerText()).split(' — ')[0];
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  return chosen;
}
