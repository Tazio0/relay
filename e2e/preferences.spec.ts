import { expect, test } from '@playwright/test';
import { pageScrollsSideways } from './helpers.ts';

test('visitors can change language without opening theme controls', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  const language = page.getByRole('combobox');
  await expect(html).toHaveAttribute('data-theme', 'Midnight');
  await expect(page.getByRole('button', { name: 'Appearance and language' })).toHaveCount(0);
  await expect(page.locator('.swatches')).toHaveCount(0);

  await language.selectOption('af');
  await expect(html).toHaveAttribute('lang', 'af');
  await page.reload();
  await expect(page.locator('h1')).toHaveText(/Wat het verander/);
  await expect(language).toHaveValue('af');
  expect(await pageScrollsSideways(page)).toBe(false);
  await language.selectOption('es');
  await expect(page.locator('h1')).toHaveText(/Qué cambió/);
  expect(await pageScrollsSideways(page)).toBe(false);
  await language.selectOption('en');
  await expect(html).toHaveAttribute('data-theme', 'Midnight');
});
