import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createWorkspace, pageScrollsSideways, seed, seedRepository, signUp, uniqueEmail, userId } from './helpers.ts';

async function checkDialog(page: Page) {
  const audit = await new AxeBuilder({ page }).include('.tool-dialog')
    .withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v => v.id)).toEqual([]);
  expect(await pageScrollsSideways(page)).toBe(false);
}

test('palette navigation, typing, keyboard help and focus at phone width', async ({ page }) => {
  await signUp(page, uniqueEmail('commands'));
  await createWorkspace(page, 'Tools', 'Owner');
  await page.setViewportSize({ width: 360, height: 780 });
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Find a command' });
  await expect(search).toBeFocused();
  await checkDialog(page);
  await search.press('ArrowDown');
  await expect(page.getByRole('option', { selected: true })).toContainText('Repositories');
  await search.fill('impact');
  await search.press('Enter');
  await expect(page).toHaveURL(/#impact$/);
  const field = page.getByLabel('What changed', { exact: true });
  await field.pressSequentially('gr?n');
  await expect(field).toHaveValue('gr?n');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const bell = page.locator('.bell-trigger');
  await bell.focus();
  await page.keyboard.press('Shift+Slash');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await page.keyboard.press('g');
  await page.keyboard.press('r');
  await expect(page).toHaveURL(/#repositories$/);
});

test('reading and muting a repository persist independently across reloads', async ({ page, request }) => {
  const email = uniqueEmail('notifications');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Alerts', 'Owner');
  const repo = await seedRepository(request, ws, await userId(request,email), 'team/app');
  await seed(request, "insert into public.change_events(workspace_id,repository_id,fact_key,kind,summary,occurred_at) values ($1,$2,'gh:one','push','Contract updated',now())", [ws,repo]);
  const dialog = page.getByRole('dialog');
  async function reloadInbox() {
    await page.reload();
    await page.getByTestId('freshness').waitFor();
    await page.keyboard.press('n');
    await expect(dialog).toBeVisible();
  }
  async function watch(enabled: boolean) {
    await dialog.getByRole('button',{name:'Notification settings'}).click();
    await dialog.getByRole('checkbox',{name:/team\/app/}).setChecked(enabled);
    await dialog.getByRole('button',{name:'Save preferences'}).click();
    await expect(dialog.getByRole('button',{name:/Unread/})).toBeVisible();
  }
  await reloadInbox();
  await expect(dialog).toContainText('Contract updated');
  await checkDialog(page);
  await dialog.getByRole('button',{name:'Mark all as read'}).click();
  await expect(dialog).toContainText('Unread · 0');
  await watch(false);
  await expect(dialog).toContainText('No notifications yet');
  await reloadInbox();
  await expect(dialog).toContainText('No notifications yet');
  await watch(true);
  await expect(dialog).toContainText('Unread · 0');
  await dialog.getByRole('button',{name:/Contract updated/}).click();
  await expect(page).toHaveURL(/#impact$/);
});
