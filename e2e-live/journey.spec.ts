import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { MANIFEST } from './fixtures.ts';
import { affectedLabels, announced, createWorkspace, importManifest, open, pageScrollsSideways, recordChange, seed, seedRepository, signUp, uniqueEmail, userId } from './helpers.ts';

// Runs the production screens against tests/fakes/bridge.ts: the real schema, grants, row policies and triggers in
// PostgreSQL, with emulated sign-in and an emulated Data API transport. See playwright.live.config.ts.

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('an owner goes from an empty workspace to a recorded change and its impact', async ({ page }) => {
  await signUp(page, uniqueEmail('owner'));
  await createWorkspace(page, 'Parcelroom', 'Alice');

  // An empty workspace says so and offers the way forward; it shows no invented data.
  await expect(page.getByRole('heading', { level: 2, name: 'What changed after we marked it done?' })).toBeVisible();
  await expect(page.getByText('This workspace is empty.')).toBeVisible();

  await importManifest(page, MANIFEST);
  // The same manifest twice is refused with a plain sentence, not a duplicate graph.
  await expect(page.getByLabel('Manifest (JSON)')).toBeVisible(); // the panel stays open after an import
  await page.getByLabel('Manifest (JSON)').fill(JSON.stringify(MANIFEST));
  await page.getByRole('button', { name: 'Check it' }).click();
  await page.getByRole('button', { name: /^Add 7 resources and 5 links$/ }).click();
  await expect(page.locator('.notice.err[role="alert"]')).toContainText(/already exists/i);

  await recordChange(page, 'Rename orders.total to orders.amount', ['Orders migration']);

  await open(page, 'Impact');
  const labels = (await affectedLabels(page)).slice().sort();
  expect(labels).toEqual(['API documentation', 'Contract tests', 'Mobile app', 'Orders API', 'Partner onboarding documentation for the orders API']);
  await expect(page.getByTestId('live-impact-summary-detail')).toContainText(/5/);
  // The unaffected resource is named, with the reason it is not on the list.
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Not on the list, and why' }) })).toContainText(/Brand assets/);

  await page.screenshot({ path: 'test-results/live-impact.png' });

  // Every screen passes axe with real data on it, and none scrolls sideways.
  for (const name of ['Overview', 'Repositories', 'Dependency graph', 'Impact', 'Recovery', 'Workboard', 'Releases', 'Members']) {
    await open(page, name);
    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 2).join(' | ')}`), name).toEqual([]);
    expect(await pageScrollsSideways(page), `${name} scrolls sideways`).toBe(false);
  }
  await expect(announced(page)).toBeAttached();
});

test('workspace entry requests one bounded catch-up for a stale repository', async ({ page, request }) => {
  const email = uniqueEmail('catchup');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Catch-up', 'Alice');
  const repo = await seedRepository(request, ws, await userId(request, email), 'parcelroom/catch-up', { providerId: 9002, installation: 4243 });
  await seed(request, "update public.sources set state = 'stale' where repository_id = $1", [repo]);
  let calls = 0;
  await page.route('**/api/sync', async route => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({ repositoryId: repo });
    await route.fulfill({ status: 503, json: { error: 'not configured' } });
  });
  await page.reload();
  await expect.poll(() => calls).toBe(1);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByTestId('freshness')).toBeVisible();
  await open(page, 'Repositories');
  await expect(page.getByText('parcelroom/catch-up', { exact: true })).toBeVisible();
  expect(calls).toBe(1);
});
