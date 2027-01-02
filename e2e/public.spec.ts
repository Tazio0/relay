import { expect, test } from '@playwright/test';
import { pageScrollsSideways } from './helpers.ts';

test('landing goes to real account entry points with no seeded UI', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What changed after we marked it done?');
  await expect(page.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/sign-in?mode=sign-up');
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in');
  await expect(page.getByRole('link', { name: 'Join a workspace' })).toHaveAttribute('href', /next=/);
  await expect(page.locator('body')).not.toContainText(/Parcelroom|demo|sample workspace/i);
  expect(await pageScrollsSideways(page)).toBe(false);
});

test('the retired walkthrough is not served', async ({ request }) => {
  expect((await request.get('/demo')).status()).toBe(404);
});

test('manifest checker starts empty, reports invalid input and accepts a user file', async ({ page }) => {
  await page.goto('/import');
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await expect(page.getByLabel('Manifest JSON')).toHaveValue('');
  await expect(page.getByRole('button', { name: /load example/i })).toHaveCount(0);
  await page.getByLabel('Manifest JSON').fill('{');
  await page.getByRole('button', { name: 'Check the manifest' }).click();
  await expect(page.getByRole('main')).toContainText(/line 1/i);
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/manifests/web-app.relay.json');
  await expect(page.getByText('Valid.', { exact: true })).toBeVisible();
});

test('social callbacks never show the homepage, even before JavaScript loads', async ({ browser, baseURL }) => {
  const tab = await browser.newPage({ baseURL, javaScriptEnabled: false });
  try {
    for (const key of ['amplifygen3_resume', 'amplifygen3_code', 'amplifygen3_mode']) {
      await tab.goto('/?' + key + '=test-marker');
      await expect(tab.getByRole('status')).toHaveText('Finishing sign-in…');
      await expect(tab.locator('.home')).toHaveCount(0);
      await expect(tab.locator('body')).not.toContainText('test-marker');
    }
    await tab.goto('/?ref=github');
    await expect(tab.getByRole('link', { name: 'Create an account' })).toBeVisible();
  } finally {
    await tab.close();
  }
});

test('the opt-in walkthrough maps a real example and flags unknown coverage', async ({ page }) => {
  await page.goto('/import?example=parcelroom');
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await expect(page.getByText('Fictional example', { exact: true })).toBeVisible();
  const paths = page.getByLabel(/Changed file paths/);
  await expect(paths).toHaveValue('db/migrations/rename.sql');
  await expect(page.getByRole('table', { name: /Resources that need review/ })).toContainText('Orders API');
  await paths.fill('unmapped/example.txt');
  await expect(page.getByText(/Impact is unknown/)).toBeVisible();
  await expect(page.getByText('No open changes to propagate.')).toHaveCount(0);
  await page.getByRole('link', { name: 'Start with an empty manifest' }).click();
  await expect(page.getByLabel('Manifest JSON')).toHaveValue('');
  await expect(page.getByText('Fictional example', { exact: true })).toHaveCount(0);
});

test('a rejected file cannot leave the previous manifest looking valid', async ({ page }) => {
  await page.goto('/import');
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  const input = page.locator('input[type=file]');
  await input.setInputFiles('tests/fixtures/manifests/web-app.relay.json');
  await expect(page.getByText('Valid.', { exact: true })).toBeVisible();
  await input.setInputFiles({ name: 'huge.json', mimeType: 'application/json', buffer: Buffer.alloc(1024 * 1024 + 1) });
  await expect(page.getByText(/The limit is/)).toBeVisible();
  await expect(page.getByText('Valid.', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Manifest JSON')).not.toHaveValue('');
});

test('using a personal file leaves the example and clears its paths', async ({ page }) => {
  await page.goto('/import?example=parcelroom');
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await page.getByRole('button', { name: 'Show manifest' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/manifests/web-app.relay.json');
  await expect(page.getByLabel(/Changed file paths/)).toHaveValue('');
  await expect(page.getByText('Fictional example', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'View the impact' })).toHaveCount(0);
});

test('the homepage leads to a local check simulation that resets on a path change', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try without signing in' }).click();
  await expect(page).toHaveURL(/\/import\?example=parcelroom$/);
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await expect(page.getByLabel('Manifest JSON')).toBeHidden();
  const checks = page.getByRole('region', { name: 'Simulated checks' });
  await expect(checks).toContainText('0 / 3 current');
  await expect(checks.getByText('Stale')).toHaveCount(2);
  await expect(checks.getByRole('button', { name: 'Simulate sign-off' })).toHaveCount(0);
  await expect(checks).toContainText('c21a8b4 → f36d710');
  await expect(checks.getByText('Waiting')).toHaveCount(1);
  await checks.getByRole('button', { name: 'Simulate passing tests' }).click();
  await page.getByLabel(/Changed file paths/).fill('db/migrations/rename.sql\n');
  await expect(checks).toContainText('2 / 3 current');
  await expect(checks.getByText('Stale')).toHaveCount(1);
  await checks.getByRole('button', { name: 'Simulate sign-off' }).click();
  await expect(checks).toContainText('3 / 3 current');
  await expect(checks.getByRole('button', { name: 'Reset' })).toBeFocused();
  await checks.getByRole('button', { name: 'Reset' }).click();
  await expect(checks).toContainText('0 / 3 current');
  await checks.getByRole('button', { name: 'Simulate passing tests' }).click();
  await page.getByRole('link', { name: 'View the impact' }).click();
  await expect(page.locator('#p-heading')).toBeFocused();
  const rows = page.getByRole('table').locator('tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: 'Contract tests' }).first()).toContainText('jonas');
  await page.getByRole('button', { name: 'API change' }).click();
  await expect(checks).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  await page.getByRole('button', { name: 'Unmapped file' }).click();
  await expect(page.getByText(/Impact is unknown/)).toBeVisible();
  await expect(rows).toHaveCount(0);
  await page.getByRole('button', { name: 'Database change', exact: true }).click();
  await expect(checks).toContainText('0 / 3 current');
  await page.getByLabel(/Changed file paths/).fill('');
  await expect(page.getByText(/Enter a changed file path/)).toBeVisible();
  await expect(checks).toHaveCount(0);
  expect(await pageScrollsSideways(page)).toBe(false);
});

test('a pending file cannot revalidate old text or replace a newer edit', async ({ page }) => {
  await page.goto('/import?example=parcelroom');
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await page.getByRole('button', { name: 'Show manifest' }).click();
  await page.evaluate(() => {
    File.prototype.text = () => new Promise(resolve => {
      window.addEventListener('finish-read', () => resolve('{"obsolete":true}'), { once: true });
    });
  });
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/manifests/web-app.relay.json');
  await expect(page.getByText('Reading file…')).toBeVisible();
  const check = page.getByRole('button', { name: 'Check the manifest' });
  await expect(check).toBeDisabled();
  await expect(page.getByRole('table')).toHaveCount(0);
  const editor = page.getByLabel('Manifest JSON');
  await editor.fill('{');
  await page.evaluate(() => window.dispatchEvent(new Event('finish-read')));
  await expect(editor).toHaveValue('{');
  await check.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('line 1');
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByText('Simulated checks')).toHaveCount(0);
});
