import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { applyMigration, approveMappingPlan, goTo, graphNode, nav, openDemo, pageScrollsSideways } from './helpers.ts';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function axeViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

const SECTIONS = ['Overview', 'Repositories', 'Dependency graph', 'Impact', 'Recovery', 'Workboard', 'Releases'];

test.describe('accessibility', () => {
  for (const path of ['/', '/import', '/connect', '/sign-in']) {
    test(`axe finds nothing on ${path}`, async ({ page }) => {
      await page.goto(path);
      expect(await axeViolations(page)).toEqual([]);
    });
  }

  test('axe finds nothing in any demo section, before and after the change', async ({ page }) => {
    await openDemo(page);
    for (const name of SECTIONS) {
      await goTo(page, name);
      expect(await axeViolations(page), `${name} (before)`).toEqual([]);
    }
    await applyMigration(page);
    for (const name of SECTIONS) {
      await goTo(page, name);
      expect(await axeViolations(page), `${name} (after)`).toEqual([]);
    }
  });

  test('axe finds nothing with an approved plan, tasks, a failing run and evidence', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await approveMappingPlan(page);
    expect(await axeViolations(page), 'Recovery with plan').toEqual([]);
    await goTo(page, 'Workboard');
    expect(await axeViolations(page), 'Workboard with plan').toEqual([]);
    await goTo(page, 'Recovery');
    await page.getByRole('button', { name: 'Load sample fix' }).first().click();
    await page.getByRole('button', { name: /Record failing run, .*[Cc]ontract/ }).click();
    expect(await axeViolations(page), 'Releases with failed run').toEqual([]);
    await page.getByRole('button', { name: /Re-run: new attempt passes, .*[Cc]ontract/ }).click();
    await page.getByRole('button', { name: /Record passing run, .*[Ss]moke/ }).click();
    await page.getByRole('button', { name: 'Sign off as Alice' }).first().click();
    expect(await axeViolations(page), 'Releases ready').toEqual([]);
    await goTo(page, 'Overview');
    expect(await axeViolations(page), 'Overview after').toEqual([]);
  });

  test('the page never scrolls sideways at this width', async ({ page }) => {
    for (const path of ['/', '/import', '/connect', '/sign-in']) {
      await page.goto(path);
      expect(await pageScrollsSideways(page), path).toBe(false);
    }
    await openDemo(page);
    await applyMigration(page);
    for (const name of SECTIONS) {
      await goTo(page, name);
      expect(await pageScrollsSideways(page), name).toBe(false);
    }
  });

  test('the layout holds at 200% zoom (a 640 px wide viewport)', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 450 });
    await openDemo(page);
    await applyMigration(page);
    for (const name of SECTIONS) {
      await goTo(page, name);
      expect(await pageScrollsSideways(page), name).toBe(false);
    }
  });

  test('keyboard: skip link, section buttons and focus after an action', async ({ page }) => {
    await openDemo(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: /skip to/i })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
    await page.getByRole('button', { name: 'Apply sample migration' }).first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('status-pill')).toContainText('Needs verification');
    await expect(page.locator('#overview-result')).toBeFocused();
    await nav(page, 'Impact').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#section-heading')).toBeFocused();
  });

  test('keyboard: arrow keys move between graph nodes and Enter selects', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await goTo(page, 'Dependency graph');
    await graphNode(page, 'Database schema').focus();
    await page.keyboard.press('ArrowRight');
    await expect(graphNode(page, 'Orders API')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toContainText('Orders API');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('main')).not.toContainText('It needs checking because of this path');
  });

  test('the list view carries the same information as the graph', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await goTo(page, 'Dependency graph');
    await page.getByRole('button', { name: 'List', exact: true }).click();
    const table = page.getByRole('table').first();
    await expect(table).toContainText('Orders API');
    await expect(table).toContainText('Release v1.0');
    await expect(table).toContainText('API documentation');
  });

  test('reduced motion removes animation and transitions', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openDemo(page);
    await applyMigration(page);
    const running = await page.evaluate(() => document.getAnimations().length);
    expect(running).toBe(0);
  });

  test('status is not carried by colour alone', async ({ page }) => {
    await openDemo(page);
    await expect(page.getByTestId('status-pill')).toContainText('Ready');
    await applyMigration(page);
    // The words and the shape glyph are in the text, so a screen reader and a greyscale screen both get them.
    await expect(page.getByTestId('status-pill')).toContainText('Needs verification');
    await expect(page.getByTestId('status-checks')).toContainText('0/3');
  });
});
