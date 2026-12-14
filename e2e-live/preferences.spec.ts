import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { pageScrollsSideways, signUp, uniqueEmail } from './helpers.ts';

async function noThemeControls(page: Page) {
  await expect(page.getByRole('button', { name: 'Appearance and language' })).toHaveCount(0);
  await expect(page.locator('.swatches, .colours')).toHaveCount(0);
}

for (const width of [360, 768, 1440]) {
  test('themes live in Settings and persist across sign-out at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signUp(page, uniqueEmail('appearance'));
    await noThemeControls(page);
    await page.getByRole('link', { name: 'Settings' }).click();

    const html = page.locator('html');
    const panel = page.locator('.appearance');
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    await expect(panel).toHaveAccessibleName('Appearance');
    await button('Graphite').click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(17, 18, 20)');
    await button('OLED').click();
    await button('Mint').click();
    await panel.getByLabel('Compact layout').check();
    await panel.getByLabel('Reduce motion').check();
    await panel.getByRole('combobox', { name: 'Language' }).selectOption('af');
    await expect(html).toHaveAttribute('lang', 'af');
    const audit = await new AxeBuilder({ page }).include('.appearance').withTags(['wcag2aa','wcag2a','wcag21aa']).analyze();
    expect(audit.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
    expect(await pageScrollsSideways(page)).toBe(false);
    await page.reload();
    await expect(page.locator('h1')).toHaveText('Instellings');
    for (const [key, value] of Object.entries({ accent: 'Mint', compact: 'true', reduce: 'true', theme: 'OLED' })) {
      await expect(html).toHaveAttribute('data-' + key, value);
    }

    await panel.getByRole('combobox').selectOption('en');
    await button('System').click();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(247, 246, 242)');
    await button('Restore defaults').click();
    await expect(html).toHaveAttribute('data-theme', 'Midnight');
    await expect(html).toHaveAttribute('data-accent', 'Orange');

    await button('OLED').click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/sign-in/);
    await page.getByLabel('Email address').waitFor();
    await noThemeControls(page);
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('es');
    await expect(html).toHaveAttribute('lang', 'es');
    await expect(html).toHaveAttribute('data-theme', 'OLED');
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText(/Qué cambió/);
    await expect(html).toHaveAttribute('data-theme', 'OLED');
    await noThemeControls(page);
  });
}
