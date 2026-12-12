import { expect, test } from '@playwright/test';
import { pageScrollsSideways } from './helpers.ts';

test.describe('public pages', () => {
  test('landing page explains Relay, previews the release and leads with the demo', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What changed after we marked it done?');
    await expect(page.getByText("Completion doesn't mean consistency.").first()).toBeVisible();
    await expect(page.getByText('Relay tells a software team which completed work needs checking again after a change')).toBeVisible();
    await expect(page.getByText('Sample workspace', { exact: false }).first()).toBeVisible();
    const main = page.getByRole('main');
    const demo = main.getByRole('link', { name: 'Try the demo' });
    await expect(demo).toBeVisible();
    await expect(demo).toHaveAttribute('href', '/demo');
    await expect(main.getByRole('link', { name: 'Connect repository' })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByText(/0 of 3/).first()).toBeVisible();
    expect(await pageScrollsSideways(page)).toBe(false);
  });

  test('landing and demo carry useful content in the first HTML, before any script runs', async ({ request }) => {
    const visible = (html: string) => html.replace(/<!--.*?-->/g, '');
    const landing = visible(await (await request.get('/')).text());
    expect(landing).toContain('What changed after we marked it done?');
    expect(landing).toContain('Try the demo');
    expect(landing).toContain('Needs verification');
    expect(landing).toContain('0 of 3');
    const demo = visible(await (await request.get('/demo')).text());
    expect(demo).toContain('Sample workspace');
    expect(demo).toContain('Parcelroom');
    expect(demo).toContain('Apply sample migration');
  });

  test('Try the demo opens the demo without any sign-up', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('main').getByRole('link', { name: 'Try the demo' }).click();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(page.getByTestId('status-pill')).toContainText('Ready');
  });

  test('connect and sign-in say plainly when this deployment has no backend', async ({ page }) => {
    for (const path of ['/connect', '/sign-in']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('main')).toContainText(/not (set up|configured)|isn.t set up|not available/i);
      await expect(page.getByRole('main').getByRole('link', { name: /demo/i }).first()).toBeVisible();
    }
  });

  test('an unknown address gives a normal not-found page', async ({ page }) => {
    const res = await page.goto('/no-such-page');
    expect(res?.status()).toBe(404);
  });
});

test.describe('manifest checker', () => {
  test('loads an example, validates it and traces changed paths', async ({ page }) => {
    await page.goto('/import');
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await page.getByRole('button', { name: /Load example: Parcelroom/ }).click();
    await expect(page.getByRole('main')).toContainText('Valid.');
    await expect(page.getByRole('main')).toContainText(/resources need checking|resources would need|need review|Needs review/i);
  });

  test('reports an invalid manifest with a line and column', async ({ page }) => {
    await page.goto('/import');
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await page.getByLabel('Manifest JSON').fill('{\n  "relay": 1,\n  "project": ,\n}');
    await page.getByRole('button', { name: 'Check the manifest' }).click();
    const alert = page.getByRole('main').getByRole('alert');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText(/line 3/i);
  });

  test('reads an uploaded file in the browser and makes no network request', async ({ page, baseURL }) => {
    const foreign: string[] = [];
    page.on('request', (r) => { if (!r.url().startsWith(baseURL ?? '') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) foreign.push(r.url()); });
    await page.goto('/import');
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    const manifest = {
      relay: 1,
      project: 'Upload test',
      resources: [
        { id: 'a', kind: 'file', label: 'Module A', paths: ['src/a.ts'] },
        { id: 'b', kind: 'test', label: 'Tests for B', paths: ['tests/b.test.ts'] },
      ],
      dependencies: [{ from: 'a', to: 'b', evidence: 'b.test.ts imports src/a.ts', kind: 'covers' }],
    };
    await page.locator('input[type="file"]').setInputFiles({ name: 'x.relay.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)) });
    await page.getByLabel(/Changed file paths/).fill('src/a.ts');
    await expect(page.getByRole('main')).toContainText('Valid.');
    await expect(page.getByRole('main')).toContainText('Tests for B');
    expect(foreign).toEqual([]);
  });
});
