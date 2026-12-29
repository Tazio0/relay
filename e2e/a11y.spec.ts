import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { pageScrollsSideways } from './helpers.ts';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function axeViolations(page: Page): Promise<string[]> {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  return results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

test.describe('accessibility', () => {
  for (const path of ['/', '/import', '/import?example=parcelroom', '/connect', '/sign-in']) {
    test(`axe finds nothing on ${path}`, async ({ page }) => {
      await page.goto(path);
      expect(await axeViolations(page)).toEqual([]);
    });
  }

  for (const url of ['/', '/connect', '/import', '/import?example=parcelroom', '/sign-in', '/app/settings']) {
    test('no sideways scroll on ' + url, async ({ page }) => {
      await page.goto(url);
      // Hosted settings redirects signed-out browsers. Measure the destination after that navigation.
      if (url === '/app/settings') await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await pageScrollsSideways(page)).toBe(false);
    });
  }
});
