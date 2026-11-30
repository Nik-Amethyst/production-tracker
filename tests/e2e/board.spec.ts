import { expect, test, type Locator, type Page } from '@playwright/test';
import { confirmStart, resetDemo } from './helpers';

const STATIONS = [
  'Design Review',
  '3D Printing (SLM)',
  '3D Printing (SLS polymer)',
  'Post-processing',
  'CNC Finishing',
  'Quality Inspection',
  'Cleaning & Sterilisation',
  'Packaging & Release',
];

const column = (page: Page, name: string): Locator =>
  page.getByRole('region', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')} \\d+/\\d+$`) });
const section = (col: Locator, name: 'In progress' | 'Waiting'): Locator => col.getByRole('list', { name });
const card = (list: Locator, code: string): Locator => list.getByRole('listitem').filter({ hasText: code });

/** Order code of the first card in a section (read from the page, never assumed). */
async function firstCode(list: Locator): Promise<string> {
  const text = await list.getByRole('listitem').first().getByRole('link').first().innerText();
  return text.trim();
}

test.beforeEach(async ({ page }) => {
  await resetDemo(page);
  await page.goto('/board');
});

test('shows the eight stations in order with in-progress/capacity counts', async ({ page }) => {
  const headings = page.getByRole('region').getByRole('heading', { level: 2 });
  await expect(headings).toHaveCount(8);
  const texts = (await headings.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  expect(texts.map((t) => t.replace(/ \d+\/\d+$/, ''))).toEqual(STATIONS);
  await expect(page.getByTestId('archived-station')).toHaveCount(0);
  for (const t of texts) expect(t).toMatch(/ \d+\/\d+$/);
  await expect(column(page, '3D Printing (SLM)').getByRole('heading', { level: 2 })).toHaveText(/2\/2$/);
});

test('Start is disabled at capacity and explains why', async ({ page }) => {
  const waiting = section(column(page, '3D Printing (SLM)'), 'Waiting');
  const code = await firstCode(waiting);
  const start = waiting.getByRole('button', { name: `Start ${code}` });
  await expect(start).toBeDisabled();
  const tooltip = page.locator('[data-slot="tooltip-content"]');
  const reason = card(waiting, code).getByTestId('start-disabled-reason');
  // Keyboard users reach the explanation by focusing the wrapper…
  await reason.focus();
  await expect(tooltip).toHaveText('3D Printing (SLM) is at capacity (2/2)');
  await reason.blur();
  await expect(tooltip).toBeHidden();
  // …pointer users by hovering it.
  await reason.hover();
  await expect(tooltip).toHaveText('3D Printing (SLM) is at capacity (2/2)');
});

test('start then complete a Design Review order sends it to the customer for approval (ADR-43)', async ({ page }) => {
  const design = column(page, 'Design Review');
  const code = await firstCode(section(design, 'Waiting'));

  await section(design, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  const who = await confirmStart(page);
  await expect(page.getByText(`${code} started — ${who}`)).toBeVisible();
  await expect(card(section(design, 'In progress'), code)).toBeVisible();
  await expect(card(section(design, 'In progress'), code).getByTestId('labour')).toHaveText(`Worked on by ${who}`);
  await expect(card(section(design, 'Waiting'), code)).toHaveCount(0);

  await section(design, 'In progress').getByRole('button', { name: `Complete ${code}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Complete Design Review' });
  await expect(dialog.getByText('Nothing to record: this step uses no materials or machines.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Complete step' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`${code} sent to the customer for approval`)).toBeVisible();
  const held = card(design.getByRole('list', { name: 'Awaiting approval' }), code);
  await expect(held.getByTestId('awaiting-approval')).toHaveText('Waiting for customer approval');
  await expect(held.getByRole('button')).toHaveCount(0);
  await expect(card(section(column(page, '3D Printing (SLM)'), 'Waiting'), code)).toHaveCount(0);
});

test('archiving a recipe resource mid-flight keeps its name and unit in the Complete dialog', async ({ page }) => {
  const post = column(page, 'Post-processing');
  const code = await firstCode(section(post, 'Waiting'));
  await section(post, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(page);
  await expect(card(section(post, 'In progress'), code)).toBeVisible();

  await page.goto('/setup/machines');
  await page.getByRole('button', { name: 'Archive Heat-treatment furnace' }).click();
  await expect(page.getByRole('button', { name: 'Archive Heat-treatment furnace' })).toBeHidden();

  for (const url of ['/board', `/orders/${code}`]) {
    await page.goto(url);
    await page.getByRole('button', { name: `Complete ${code}` }).click();
    const dialog = page.getByRole('dialog', { name: 'Complete Post-processing' });
    await expect(dialog.getByLabel('Actual Heat-treatment furnace')).toHaveValue(/^\d+(\.\d+)?$/);
    await expect(dialog).not.toContainText(/Resource \d/);
    await expect(dialog.getByText('h', { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('fail a QC order back to an earlier operation on its own route', async ({ page }) => {
  const qc = column(page, 'Quality Inspection');
  if ((await section(qc, 'In progress').getByRole('listitem').count()) === 0) {
    const waitingCode = await firstCode(section(qc, 'Waiting'));
    await section(qc, 'Waiting').getByRole('button', { name: `Start ${waitingCode}` }).click();
    await confirmStart(page);
    await expect(card(section(qc, 'In progress'), waitingCode)).toBeVisible();
  }
  const code = await firstCode(section(qc, 'In progress'));
  const before = await card(section(qc, 'In progress'), code).getByText(/Rework ×\d+/).allInnerTexts();
  const reworks = before.length ? Number(before[0].match(/\d+/)![0]) : 0;

  await section(qc, 'In progress').getByRole('button', { name: `Pass ${code}` }).waitFor();
  await section(qc, 'In progress').getByRole('button', { name: `Fail ${code}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Fail Quality Inspection' });
  // The seeded order at QC is an orbital floor implant, whose route skips CNC Finishing:
  // the default target is the operation just before QC on its own route.
  await expect(dialog.getByRole('combobox', { name: 'Send back to' })).toHaveText(/Post-processing/);

  // Reason is required: the service names the field, so the error shows inline.
  await dialog.getByRole('button', { name: 'Fail inspection' }).click();
  await expect(dialog.getByText('Enter a reason for the failed inspection')).toBeVisible();

  await dialog.getByLabel('Reason').fill('Porosity');
  await dialog.getByRole('combobox', { name: 'Send back to' }).click();
  await expect(page.getByRole('option')).toHaveText(['Design Review', '3D Printing (SLM)', 'Post-processing']);
  await page.getByRole('option', { name: '3D Printing (SLM)' }).click();
  await dialog.getByRole('button', { name: 'Fail inspection' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText(`${code} sent to rework`)).toBeVisible();
  const reworked = card(section(column(page, '3D Printing (SLM)'), 'Waiting'), code);
  await expect(reworked).toBeVisible();
  await expect(reworked).toContainText(`Rework ×${reworks + 1}`);
});

test('a stale card shows the refresh message and updates', async ({ page, context }) => {
  const pageB = await context.newPage();
  await pageB.goto('/board');

  const designA = column(page, 'Design Review');
  const code = await firstCode(section(designA, 'Waiting'));
  const designB = column(pageB, 'Design Review');
  await expect(section(designB, 'Waiting').getByRole('button', { name: `Start ${code}` })).toBeEnabled();

  await section(designA, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(page);
  await expect(card(section(designA, 'In progress'), code)).toBeVisible();

  await section(designB, 'Waiting').getByRole('button', { name: `Start ${code}` }).click();
  await confirmStart(pageB);
  await expect(pageB.getByText('This order changed — refreshed.')).toBeVisible();
  await expect(card(section(designB, 'In progress'), code)).toBeVisible();
  await pageB.close();
});

test('a negative actual quantity is refused and the order stays in progress', async ({ page }) => {
  const design = column(page, '3D Printing (SLM)');
  const code = await firstCode(section(design, 'In progress'));
  await section(design, 'In progress').getByRole('button', { name: `Complete ${code}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Complete 3D Printing (SLM)' });
  await dialog.getByLabel('Actual SLM printer').fill('-1');
  await dialog.getByRole('button', { name: 'Complete step' }).click();
  await expect(dialog.getByText(/0 or more/)).toBeVisible();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(section(design, 'In progress'), code)).toBeVisible();
});
