import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { pageScrollsSideways } from './helpers.ts';

test('dark themes, density and locale persist, and reset to midnight', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'Midnight');
  await page.getByRole('button',{ name: 'Appearance and language' }).click();
  const dialog = page.getByRole('dialog');
  const button = (name: string) => dialog.getByRole('button',{name,exact:true});
  await button('Graphite').click();
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(17, 18, 20)');
  await button('OLED').click();
  await button('Mint').click();
  await dialog.getByLabel('Compact layout').check();
  await dialog.getByLabel('Reduce motion').check();
  await dialog.getByRole('combobox',{name:'Language'}).selectOption('af');
  await expect(html).toHaveAttribute('lang','af');
  const audit = await new AxeBuilder({ page }).include('#appearance-dialog').withTags(['wcag2aa','wcag2a','wcag21aa']).analyze();
  expect(audit.violations.map(v=>[v.id,v.nodes.map(n => n.target)])).toEqual([]);
  await button('Klaar').click();
  await page.reload();
  await expect(page.locator('h1')).toHaveText(/Wat het verander/);
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(0, 0, 0)');
  for (const [key,value] of Object.entries({accent:'Mint',compact:'true',reduce:'true',theme:'OLED'})) {
    await expect(html).toHaveAttribute('data-'+key,value);
  }
  expect(await pageScrollsSideways(page)).toBe(false);
  await page.locator('.quick-theme').click();
  await dialog.getByRole('combobox').selectOption('es');
  await expect(page.locator('h1')).toHaveText(/Qué cambió/);
  await dialog.getByRole('combobox').selectOption('en');
  await button('System').click();
  await page.emulateMedia({colorScheme:'light'});
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(247, 246, 242)');
  await button('Restore defaults').click();
  await expect(html).toHaveAttribute('data-theme','Midnight');
  await expect(html).toHaveAttribute('data-accent','Orange');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
