import { expect, test, type Locator, type Page } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name: new RegExp(`^${name.replace(/[()&]/g, '\\$&')} \\d+/\\d+$`) });
const section = (col: Locator, name: 'In progress' | 'Waiting'): Locator => col.getByRole('list', { name });
const card = (list: Locator, code: string): Locator => list.getByRole('listitem').filter({ hasText: code });
const codes = async (list: Locator) => (await list.getByRole('listitem').getByRole('link').allInnerTexts()).map((t) => t.trim());
const startDialog = (page: Page) => page.getByRole('dialog', { name: /^Start / });
const options = async (dialog: Locator) => dialog.getByLabel('Who does it').locator('option').allInnerTexts();

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
  await page.goto('/board');
});

test('Start offers the free people whose role works at the station, first one preselected', async ({ page }) => {
  const cnc = column(page, 'CNC Finishing');
  const [code] = await codes(section(cnc, 'Waiting'));
  await section(cnc, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  const dialog = startDialog(page);
  await expect(dialog).toHaveAccessibleName('Start CNC Finishing');
  await expect(dialog.getByRole('list', { name: 'This step uses' })).toContainText('CNC machine');
  // CNC takes Technicians and Machinists (ADR-32); QA inspectors and design engineers are not offered.
  const offered = await options(dialog);
  expect(offered.length).toBeGreaterThan(1);
  for (const o of offered) expect(o).toMatch(/ — (Technician|Machinist)$/);
  expect(offered.some((o) => o.endsWith('Machinist'))).toBe(true);
  expect(offered.some((o) => o.endsWith('Technician'))).toBe(true);
  // Whoever is already on a step is listed as busy, never as a choice.
  await expect(dialog.getByText(/^Busy: /)).toBeVisible();
  const busy = (await dialog.getByText(/^Busy: /).innerText()).replace('Busy: ', '').split(', ').map((b) => b.split(' (')[0]);
  for (const b of busy) expect(offered.some((o) => o.startsWith(`${b} — `))).toBe(false);
  await expect(dialog.getByLabel('Who does it')).toHaveValue(/\d+/);
  expect(await dialog.getByLabel('Who does it').locator('option:checked').innerText()).toBe(offered[0]);

  // Change the choice, then confirm with a second Start.
  const pick = offered[1].split(' — ')[0];
  expect(await confirmStart(page, pick)).toBe(pick);
  await expect(page.getByText(`${code} started — ${pick}`)).toBeVisible();
  await expect(card(section(cnc, 'In progress'), code).getByTestId('labour')).toHaveText(new RegExp(`^Worked on by ${pick} on CNC-0\\d$`));

  await page.goto('/setup/labour');
  await expect(page.getByRole('table', { name: 'People' }).getByRole('row', { name: new RegExp(`^${pick}\\b`) })).toContainText(`On ${code}`);

  // The history credits the person picked, not the account that pressed Start.
  await page.goto(`/orders/${code}`);
  const started = page.getByRole('list', { name: 'Timeline' }).getByRole('listitem').filter({ hasText: 'Started CNC Finishing' }).last();
  await expect(started).toContainText(new RegExp(`Started CNC Finishing — ${pick} on CNC-0\\d`));
  await expect(started).toContainText(/recorded by \S+/);
  await page.goto(`/orders/${code}/record`);
  const row = page.getByRole('table', { name: 'Production history' }).getByRole('row').filter({ hasText: 'Started CNC Finishing' }).last();
  await expect(row.getByRole('cell').nth(2)).toHaveText(pick);
  await expect(row.getByRole('cell').nth(3)).toHaveText(/^CNC-0\d$/);
  await expect(row.getByRole('cell').nth(4)).not.toHaveText(pick);
});

test('Cancel in the Start dialog starts nothing', async ({ page }) => {
  const design = column(page, 'Design Review');
  const [code] = await codes(section(design, 'Waiting'));
  await section(design, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  await startDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(startDialog(page)).toBeHidden();
  await expect(card(section(design, 'Waiting'), code)).toBeVisible();
});

test('two users pick the same person: the second is told and offered someone else', async ({ page, context }) => {
  const pageB = await context.newPage();
  await pageB.goto('/board');
  // Post-processing has two waiting-capable slots once one order is started; use two different orders.
  const design = column(page, 'Design Review');
  const [first] = await codes(section(design, 'Waiting'));
  // Make a second waiting Design Review order through the New order dialog.
  await page.getByRole('button', { name: 'New order' }).click();
  const create = page.getByRole('dialog', { name: 'New order' });
  await create.getByLabel('Product').selectOption({ label: 'Cranial plate' });
  await create.getByLabel('Customer').selectOption({ index: 1 });
  await create.getByRole('button', { name: 'Create order' }).click();
  await expect(create).toBeHidden();
  await page.goto('/board');
  await pageB.goto('/board');
  const waiting = await codes(section(column(page, 'Design Review'), 'Waiting'));
  const second = waiting.find((c) => c !== first)!;

  // Both open Start with the same preselected person.
  await section(column(page, 'Design Review'), 'Waiting').getByRole('button', { name: `Start ${first}` }).click();
  await section(column(pageB, 'Design Review'), 'Waiting').getByRole('button', { name: `Start ${second}` }).click();
  const a = startDialog(page);
  const b = startDialog(pageB);
  const person = (await a.getByLabel('Who does it').locator('option:checked').innerText()).split(' — ')[0];
  expect((await b.getByLabel('Who does it').locator('option:checked').innerText()).split(' — ')[0]).toBe(person);

  await a.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByText(`${first} started — ${person}`)).toBeVisible();

  await b.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(b.getByRole('alert')).toHaveText(`${person} is already working on ${first} — choose someone else.`);
  // The refreshed list no longer offers them; someone else is preselected and Start works.
  await expect(b.getByLabel('Who does it').locator('option', { hasText: new RegExp(`^${person} — `) })).toHaveCount(0);
  const other = (await b.getByLabel('Who does it').locator('option:checked').innerText()).split(' — ')[0];
  await b.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(pageB.getByText(`${second} started — ${other}`)).toBeVisible();
  await pageB.close();
});

test('Setup → Labour: a new role at a station and a new person show up in Start', async ({ page }) => {
  await page.goto('/setup/labour');
  await page.getByRole('button', { name: 'New role' }).click();
  const role = page.getByRole('dialog', { name: 'New role' });
  await role.getByLabel('Code').fill('REVIEW');
  await role.getByRole('textbox', { name: /^Name/ }).fill('Design reviewer');
  await role.getByLabel('Works at Design Review').check();
  await role.getByRole('button', { name: 'Create' }).click();
  await expect(role).toBeHidden();
  await expect(page.getByRole('table', { name: 'Roles' }).getByRole('row', { name: /^Design reviewer/ })).toContainText('Design Review');

  await page.getByRole('button', { name: 'New person' }).click();
  const person = page.getByRole('dialog', { name: 'New person' });
  await person.getByRole('textbox', { name: /^Name/ }).fill('Zed');
  await person.getByLabel('Role').selectOption({ label: 'Design reviewer' });
  await person.getByRole('button', { name: 'Add' }).click();
  await expect(person).toBeHidden();
  await expect(page.getByRole('table', { name: 'People' }).getByRole('row', { name: /^Zed\b/ })).toContainText('Free');

  await page.goto('/board');
  const design = column(page, 'Design Review');
  const [code] = await codes(section(design, 'Waiting'));
  await section(design, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  expect(await options(startDialog(page))).toContain('Zed — Design reviewer');
  await confirmStart(page, 'Zed');
  await expect(card(section(design, 'In progress'), code).getByTestId('labour')).toHaveText('Worked on by Zed');

  // Busy people cannot be archived.
  await page.goto('/setup/labour');
  await page.getByRole('button', { name: 'Archive Zed' }).click();
  await expect(page.getByText(`Zed is working on ${code} — complete that step first.`)).toBeVisible();
});
