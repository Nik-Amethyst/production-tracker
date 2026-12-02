import { expect, type Browser, type Page } from '@playwright/test';

/** Load the classic demo data through the UI (Change demo data), so each spec starts from the seed. */
export async function resetDemo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Change demo data' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('radio', { name: /^Orthopaedic & cranio-maxillofacial/ }).check();
  await dialog.getByRole('button', { name: /^(Load|Reload)$/ }).click();
  await expect(page.getByText('Demo data loaded')).toBeVisible();
  await expect(dialog).toBeHidden();
}

/** Sign in through the login page's demo account button (password demo). */
export async function signInAs(page: Page, role: 'Admin' | 'Planner' | 'Operator' | 'QA' | 'Customer'): Promise<void> {
  await page.goto('/login');
  await signInWithForm(page, role.toLowerCase());
  await expect(page.getByTestId('signed-in-user')).toBeVisible();
}

/** Type a demo account into the sign-in form (only Admin has a one-click button). */
export async function signInWithForm(page: Page, username: string): Promise<void> {
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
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

/**
 * Turn on "Customer approves after this step" for a station (ADR-43): off in the demo data, it
 * applies to orders created from now on (each order copies its route when created).
 */
export async function turnOnApproval(admin: Page, station = 'Design Review'): Promise<void> {
  await admin.goto('/setup/stations');
  await admin.getByRole('button', { name: `Edit ${station}` }).click();
  const dialog = admin.getByRole('dialog', { name: `Edit ${station}` });
  await dialog.getByLabel('Customer approves after this step').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

/** Start then complete an order's Design Review on the board; with approval on, it is held for the customer. */
export async function runDesignReview(admin: Page, code: string): Promise<void> {
  await admin.goto('/board');
  const design = admin.getByRole('region', { name: /^Design Review/ });
  await design.getByRole('list', { name: 'Waiting' }).getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(admin);
  await design.getByRole('list', { name: 'In progress' }).getByRole('button', { name: `Complete ${code}` }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Complete step' }).click();
}
