import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createWorkspace, pageScrollsSideways, signUp, uniqueEmail } from './helpers.ts';

test('revealing a password is temporary and mobile setup opens the manifest directly', async ({ page }) => {
  await page.goto('/sign-in');
  const password = page.getByLabel('Password', { exact: true });
  await password.fill('temporary');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(password).toHaveValue('');
  await expect(password).toHaveAttribute('type', 'password');
  await signUp(page, uniqueEmail('setup'));
  await createWorkspace(page, 'Mobile setup', 'Operator');
  await page.setViewportSize({ width: 360, height: 780 });
  const sections = page.getByRole('button', { name: 'All sections' });
  await sections.click();
  await expect(sections).toHaveAttribute('aria-expanded', 'true');
  const members = page.getByRole('navigation', { name: 'Sections' }).getByText('Members');
  await members.scrollIntoViewIfNeeded();
  await expect(members).toBeInViewport();
  expect(await pageScrollsSideways(page)).toBe(false);
  await sections.click();
  await page.getByRole('button', { name: 'Import manifest' }).click();
  await expect(page.getByLabel('Manifest (JSON)')).toBeVisible();
  await expect(page.locator('#import-summary')).toBeFocused();
});

test('the first response does not extend the API key lifetime', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/assistant', async (route) => {
    await route.fulfill({ json: { answer: 'Review the branch.' } });
  });
  await signUp(page, uniqueEmail('expiry'));
  await createWorkspace(page, 'Session', 'Operator');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog', { name: 'AI assistant' });
  await button('AI assistant').click();
  await dialog.getByLabel('Model ID').fill('example-model');
  await dialog.getByLabel('API key', { exact: true }).fill('sk-' + 'example'.repeat(4));
  await page.clock.fastForward(5 * 60_000);
  await dialog.getByLabel('Question', { exact: true }).fill('Ready?');
  await button('Ask').click();
  await expect(dialog.locator('.agent-answer p')).toHaveText('Review the branch.');
  await page.clock.fastForward(11 * 60_000);
  await expect(dialog).toBeHidden();
  await button('AI assistant').click();
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveValue('');
  await expect(dialog.locator('.agent-answer')).toHaveCount(0);
});

test('review sharing, switch providers and disconnect without retaining keys or rendering raw markup', async ({
  page,
}) => {
  const sent: Record<string, unknown>[] = [];
  const key = 'sk-ant-' + 'example'.repeat(4);
  const response = '<b>Check the review queue.</b>';
  await page.route('**/api/assistant', async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ json: { answer: response } });
  });
  await signUp(page, uniqueEmail('assistant'));
  await createWorkspace(page, 'Warehouse', 'Private name');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('AI assistant').click();
  const dialog = page.getByRole('dialog', { name: 'AI assistant' });
  await dialog.getByText('Preview shared data').click();
  const preview = dialog.locator('.agent-context pre');
  await expect(preview).toContainText('Warehouse');
  await expect(preview).not.toContainText('Private name');
  await expect(preview).not.toContainText('"tasks"');
  await dialog.getByRole('checkbox').check();
  await expect(preview).toContainText('"tasks"');
  await dialog.getByText('Preview shared data').click();
  const field = dialog.getByLabel('API key', { exact: true });
  await field.fill('temporary');
  await dialog.getByLabel('Provider').selectOption('anthropic');
  await expect(field).toHaveValue('');
  await dialog.getByLabel('Model ID').fill('example-model');
  await field.fill(key);
  await dialog.getByLabel('Question', { exact: true }).fill('What needs attention?');
  expect(sent).toHaveLength(0);
  await button('Ask').click();
  await expect(dialog.locator('.agent-answer p')).toHaveText(response);
  await expect(dialog.locator('.agent-answer b')).toHaveCount(0);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    provider: 'anthropic',
    model: 'example-model',
    key,
    brief: { workspace: 'Warehouse', work: { tasks: [] } },
  });
  expect(JSON.stringify(sent[0]?.brief)).not.toMatch(/Private name|userId|example|joinLinks/);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href]))).not.toContain(key);
  await page.keyboard.press('Escape');
  await expect(button('AI assistant')).toBeFocused();
  await button('AI assistant').click();
  await button('Disconnect').click();
  await expect(field).toHaveValue('');
  await expect(dialog.getByLabel('Question', { exact: true })).toHaveValue('');
  await expect(dialog.locator('.agent-answer')).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  await button('Connect agent').click();
  await dialog.getByText('Set up Codex or Claude Code').click();
  const command = dialog.locator('.agent-install pre');
  await expect(command).toContainText('codex mcp add relay');
  await dialog.getByLabel('Client').selectOption('claude');
  await expect(command).toContainText('claude mcp add --transport stdio relay');
  await expect(dialog.getByLabel('Pairing code')).toHaveValue('');
  await expect(button('Allow agent')).toBeDisabled();
  const audit = await new AxeBuilder({ page })
    .include('.tool-dialog')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
  expect(await pageScrollsSideways(page)).toBe(false);
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});
