import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createWorkspace, signUp, uniqueEmail, seedRepository, userId, pageScrollsSideways } from './helpers.ts';
import { packages } from '../src/server/diagrams.ts';
import { SECTIONS } from '../src/live/nav.ts';

for (const [theme, width] of [['Light', 1360], ['OLED', 360]] as const) {
  test('every workspace section has a heading and fits the page in ' + theme, async ({ page, request }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.name));
    const email = uniqueEmail('navigation');
    await signUp(page, email);
    const ws = await createWorkspace(page, 'Project Engineering', 'Owner');
    await seedRepository(request, ws, await userId(request, email), 'tools/orders');
    const head = 'a'.repeat(40);
    const files = ['src/lib/a.ts', 'src/jobs/b.ts', 'README.md', 'tests/api.ts'].map(path => ({ path, sha: head, size: 45 }));
    const diagram = packages({ head, files, limited: false }, '');
    await page.route('**/api/providers/github', route => route.fulfill({
      json: {
        items: [], more: false,
        ...(route.request().postDataJSON().section === 'packages' ? { diagram, head, folders: ['src'] } : {}),
      },
    }));
    await page.setViewportSize({ width, height: 858 });
    await page.evaluate(theme => localStorage.setItem('relay.appearance.v1', JSON.stringify({ theme })), theme);
    const path = '/app/' + ws + '?check=' + theme;
    await page.goto(path + '#overview');
    await page.getByTestId('freshness').waitFor();
    for (const { id, label } of SECTIONS) {
      await page.goto(path + '#' + id);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#section-heading')).toContainText(label);
      if (id === 'diagrams') await page.locator('.diagram-scroll svg').waitFor();
      expect(await pageScrollsSideways(page), label).toBe(false);
      const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(audit.violations.map(v => [v.id, v.nodes.map(n => n.target)]), label).toEqual([]);
    }
    expect(errors).toEqual([]);
  });
}
