import { expect, test, type Locator, type Page } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

/** Machines as units at a station, capacity modes, and Start naming the machine (ADR-34). */
const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name: new RegExp(`^${name.replace(/[()&]/g, '\\$&')} \\d+(/\\d+| · no limit)$`) });
const section = (col: Locator, name: 'In progress' | 'Waiting'): Locator => col.getByRole('list', { name });
const card = (list: Locator, code: string): Locator => list.getByRole('listitem').filter({ hasText: code });
const codes = async (list: Locator) => (await list.getByRole('listitem').getByRole('link').allInnerTexts()).map((t) => t.trim());
const startDialog = (page: Page) => page.getByRole('dialog', { name: /^Start / });

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
});

async function editStation(page: Page, name: string) {
  await page.goto('/setup/stations');
  await page.getByRole('button', { name: `Edit ${name}` }).click();
  return page.getByRole('dialog', { name: `Edit ${name}` });
}

test('Start at a machine step offers the free machines at that station, first one preselected', async ({ page }) => {
  await page.goto('/board');
  const cnc = column(page, 'CNC Finishing');
  const [code] = await codes(section(cnc, 'Waiting'));
  await section(cnc, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  const dialog = startDialog(page);
  await expect(dialog).toContainText('Choose who does this step and which machine runs it.');
  const machine = dialog.getByLabel('Machine');
  const offered = await machine.locator('option').allInnerTexts();
  // Only CNC machines standing at CNC Finishing: the spare CNC-03 has no station.
  for (const o of offered) expect(o).toMatch(/^CNC-0[12] — /);
  expect(await machine.locator('option:checked').innerText()).toBe(offered[0]);
  const running = await dialog.getByText(/^Running: /).count();
  expect(offered.length + running).toBeGreaterThan(0);

  const pick = offered.at(-1)!.split(' — ')[0];
  await machine.selectOption({ label: offered.at(-1)! });
  await confirmStart(page);
  await expect(page.getByText(new RegExp(`^${code} started — .+ on ${pick}$`))).toBeVisible();
  await expect(card(section(cnc, 'In progress'), code).getByTestId('labour')).toContainText(`on ${pick}`);

  await page.goto('/setup/machines');
  await expect(page.getByRole('table', { name: 'Machines' }).getByRole('row', { name: new RegExp(`^${pick}\\b`) }))
    .toContainText(`Running ${code}`);
});

test('a step that books no machine asks only who does it', async ({ page }) => {
  await page.goto('/board');
  const design = column(page, 'Design Review');
  const [code] = await codes(section(design, 'Waiting'));
  await section(design, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  await expect(startDialog(page).getByLabel('Who does it')).toBeVisible();
  await expect(startDialog(page).getByLabel('Machine')).toHaveCount(0);
});

test('ticking a spare machine in the station dialog adds it, and capacity counts it', async ({ page }) => {
  const dialog = await editStation(page, 'CNC Finishing');
  await expect(dialog.getByLabel('Capacity')).toHaveValue('MACHINES');
  await expect(dialog.getByLabel('Orders at a time')).toHaveCount(0);
  await expect(dialog.getByRole('checkbox', { name: /^Use CNC-01 at this station/ })).toBeChecked();
  const spare = dialog.getByRole('checkbox', { name: /^Use CNC-03 at this station/ });
  await expect(spare).not.toBeChecked();
  await expect(dialog.getByText('(Spare mill, no station)')).toBeVisible();
  await spare.check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole('table', { name: 'Stations' }).getByRole('row', { name: /CNC Finishing/ });
  await expect(row).toContainText('3 (machines)');
  await expect(row).toContainText('CNC-01, CNC-02, CNC-03');
  await page.goto('/board');
  await expect(page.getByRole('region', { name: /^CNC Finishing \d+\/3$/ })).toBeVisible();
});

test('capacity as a typed number, or no limit', async ({ page }) => {
  let dialog = await editStation(page, 'Packaging & Release');
  await expect(dialog.getByLabel('Capacity')).toHaveValue('FIXED');
  await expect(dialog.getByLabel('Orders at a time')).toHaveValue('3');
  await dialog.getByLabel('Orders at a time').fill('25');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Capacity must be from 1 to 20')).toBeVisible();
  await dialog.getByLabel('Capacity').selectOption('UNLIMITED');
  await expect(dialog.getByLabel('Orders at a time')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table', { name: 'Stations' }).getByRole('row', { name: /Packaging & Release/ })).toContainText('No limit');
  await page.goto('/board');
  await expect(page.getByRole('region', { name: /^Packaging & Release \d+ · no limit$/ })).toBeVisible();

  dialog = await editStation(page, 'Design Review');
  await expect(dialog.getByLabel('Capacity')).toHaveValue('LABOUR');
  await expect(dialog.getByLabel('Capacity').locator('option:checked')).toHaveText('Number of labour (3 now)');
});

test('Setup → Machines: add a machine at a station, then it can be picked at Start', async ({ page }) => {
  await page.goto('/setup/machines');
  await expect(page.getByRole('table', { name: 'Machine types' })).toContainText('CNC machine');
  await page.getByRole('button', { name: 'New machine', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New machine' });
  await dialog.getByLabel('Machine ID').fill('cnc-07');
  await dialog.getByRole('textbox', { name: /^Name/ }).fill('Swiss lathe');
  await dialog.getByLabel('Type').selectOption({ label: 'CNC machine' });
  await dialog.getByLabel('Station').selectOption({ label: 'CNC Finishing' });
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('table', { name: 'Machines' }).getByRole('row', { name: /^CNC-07\b/ })).toContainText('CNC Finishing');

  await page.goto('/board');
  const cnc = column(page, 'CNC Finishing');
  const [code] = await codes(section(cnc, 'Waiting'));
  await section(cnc, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  await expect(startDialog(page).getByLabel('Machine').locator('option', { hasText: 'CNC-07 — Swiss lathe' })).toHaveCount(1);
});

test('two users pick the same machine: the second is told and offered another', async ({ page, context }) => {
  // Make room at CNC so both can start: three machines, so capacity is not what refuses.
  const dialog = await editStation(page, 'CNC Finishing');
  await dialog.getByRole('checkbox', { name: /^Use CNC-03 at this station/ }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  // Finish the order in Post-processing so a second order waits at CNC.
  await page.goto('/board');
  const post = section(column(page, 'Post-processing'), 'In progress');
  const [moving] = await codes(post);
  await post.getByRole('button', { name: `Complete ${moving}` }).click();
  await page.getByRole('dialog', { name: 'Complete Post-processing' }).getByRole('button', { name: 'Complete step' }).click();
  await expect(card(section(column(page, 'CNC Finishing'), 'Waiting'), moving)).toBeVisible();

  const pageB = await context.newPage();
  await pageB.goto('/board');
  const waiting = await codes(section(column(page, 'CNC Finishing'), 'Waiting'));
  expect(waiting.length).toBeGreaterThanOrEqual(2);
  const [a, b] = waiting;

  await section(column(page, 'CNC Finishing'), 'Waiting').getByRole('button', { name: `Start ${a}` }).click();
  await section(column(pageB, 'CNC Finishing'), 'Waiting').getByRole('button', { name: `Start ${b}` }).click();
  // A different person in B, so the machine is the only thing the two collide on.
  const whoB = startDialog(pageB).getByLabel('Who does it');
  await whoB.selectOption({ label: (await whoB.locator('option').allInnerTexts())[1] });
  const machineB = startDialog(pageB).getByLabel('Machine');
  const first = await startDialog(page).getByLabel('Machine').locator('option:checked').innerText();
  await machineB.selectOption({ label: first });
  await confirmStart(page);
  await expect(page.getByText(new RegExp(`^${a} started`))).toBeVisible();

  await startDialog(pageB).getByRole('button', { name: 'Start', exact: true }).click();
  await expect(startDialog(pageB).getByRole('alert')).toHaveText(new RegExp(`^${first.split(' — ')[0]} is already running ${a} — choose another machine\\.$`));
  await expect(machineB.locator('option', { hasText: first })).toHaveCount(0);
  await startDialog(pageB).getByRole('button', { name: 'Start', exact: true }).click();
  await expect(pageB.getByText(new RegExp(`^${b} started`))).toBeVisible();
  await pageB.close();
});
