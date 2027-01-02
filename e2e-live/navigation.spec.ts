import { expect, test } from '@playwright/test';
import {
  createWorkspace,
  open,
  signUp,
  uniqueEmail,
  seedRepository,
  userId,
  pageScrollsSideways,
} from './helpers.ts';

test('pin, reorder, hide and choose the first page, then navigate on a phone', async ({ page }) => {
  await signUp(page, uniqueEmail('sidebar'));
  const ws = await createWorkspace(page, 'Payments', 'Owner');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Customize sidebar').click();
  await button('Pin Issues').click();
  await expect(button('Move Issues up')).toBeDisabled();
  await button('Pin Reviews').click();
  await expect(button('Move Reviews up')).toBeEnabled();
  await button('Move Reviews up').click();
  await button('Unpin Issues').click();
  await button('Hide Issues').click();
  await page.getByLabel('Start on').selectOption('workboard');
  await button('Done').click();
  await page.goto('/app/' + ws);
  await expect(page).toHaveURL(/#workboard$/);
  await expect(button('Unpin Reviews')).toHaveCount(1);
  await expect(button('Issues')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: 'Find a command' });
  await input.fill('Issues');
  await input.press('Enter');
  await expect(page).toHaveURL(/#issues$/);
  await page.goBack();
  await expect(page).toHaveURL(/#workboard$/);
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(button('All sections')).toHaveAttribute('aria-expanded', 'false');
  await open(page, 'Overview');
  expect(await pageScrollsSideways(page)).toBe(false);
});

test('the selected branch follows repository pages', async ({ page, request }) => {
  const email = uniqueEmail('branches');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Payments', 'Owner');
  await seedRepository(request, ws, await userId(request, email));
  await page.route('**/api/providers/github', (route) => {
    const b = route.request().postDataJSON();
    return route.fulfill({
      json: {
        items: [
          {
            title: b.section === 'branches' ? 'feature/webhook' : b.section + ' on ' + b.branch,
            detail: '',
            path: '',
          },
        ],
        more: false,
      },
    });
  });
  await page.reload();
  await page.getByRole('button', { name: /Switch branch/ }).click();
  await page.getByRole('button', { name: 'feature/webhook', exact: true }).click();
  await expect(page.locator('.branch-item')).toContainText('commits on feature/webhook');
  await open(page, 'Pipelines');
  await expect(page.locator('.branch-item')).toContainText('pipelines on feature/webhook');
  expect(await pageScrollsSideways(page)).toBe(false);
});
