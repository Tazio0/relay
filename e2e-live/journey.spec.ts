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
  await expect(page.getByRole('heading', { level: 2, name: 'Overview' })).toBeVisible();
  await expect(page.getByText('This workspace is empty.')).toBeVisible();

  await importManifest(page, MANIFEST);
  await expect(page.getByLabel('Manifest (JSON)')).toBeVisible();
  // The same manifest twice is refused with a plain sentence, not a duplicate graph.
  await expect(page.getByLabel('Manifest (JSON)')).toBeVisible(); // the panel stays open after an import
  const picker = page.getByLabel('Choose a manifest file');
  await picker.setInputFiles({ name: '.relay.json', mimeType: 'application/json', buffer: Buffer.alloc(256 * 1024 + 1) });
  await expect(page.getByText(/Choose a manifest of 256 KiB or less/)).toBeVisible();
  await picker.setInputFiles({ name: '.relay.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(MANIFEST)) });
  await expect(page.getByLabel('Manifest (JSON)')).toHaveValue(JSON.stringify(MANIFEST));
  await page.getByRole('button', { name: 'Check it' }).click();
  await page.getByRole('button', { name: /^Add 7 resources and 5 links$/ }).click();
  await expect(page.locator('.notice.err[role="alert"]')).toContainText(/already exists/i);

  await recordChange(page, 'Rename orders.total to orders.amount', ['Orders migration']);

  await open(page, 'Impact');
  await expect.poll(async () => (await affectedLabels(page)).sort()).toEqual(['API documentation', 'Contract tests', 'Mobile app', 'Orders API', 'Partner onboarding documentation for the orders API']);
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
  await expect(page.getByRole('rowheader', { name: 'parcelroom/catch-up' })).toBeVisible();
  expect(calls).toBe(1);
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Sync queued." })).toBeVisible();
  expect(calls).toBe(2);
});

test('approve a replacement plan after a second change without losing the first plan history', async ({ page, request }) => {
  await signUp(page, uniqueEmail('replace'));
  const ws = await createWorkspace(page, 'Plan review', 'Alice');
  await importManifest(page, MANIFEST);
  await open(page, 'Releases');
  await page.getByLabel('New release').fill('New orders API');
  await page.getByRole('button', { name: 'Create release' }).click();
  await expect(announced(page)).toContainText('Release created.');
  for (const change of ['First migration', 'Adjust column type']) {
    await recordChange(page, change, ['Orders migration']);
    await open(page, 'Recovery');
    await page.getByRole('radio', { name: /^Map it back/ }).check();
    await page.getByRole('button', { name: 'Propose this plan' }).click();
    await expect(page.getByTestId('proposed-plan')).toBeVisible();
    await page.getByRole('button', { name: 'Approve this plan' }).click();
    await expect(announced(page)).toContainText('Plan approved with');
    await expect(page.getByTestId('approved-plan')).toBeVisible();
    await expect(page.getByTestId('proposed-plan')).toHaveCount(0);
  }
  const plans = await seed(request, 'select status from public.recovery_plans where workspace_id = $1 order by created_at', [ws]);
  expect(plans.map(p => p.status)).toEqual(['superseded', 'approved']);
});

test('an owner links and unlinks an organisation board under the connected repository', async ({ page, request }) => {
  const email = uniqueEmail('project');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Board settings', 'Alice');
  await seedRepository(request, ws, await userId(request, email), 'parcelroom/site', { providerId: 9003, installation: 4244 });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await open(page, 'Repositories');
  await page.getByRole('button', { name: /^Sources \(/ }).click();
  await page.getByLabel('Project number').fill('12');
  await page.getByRole('button', { name: 'Link project', exact: true }).click();
  await expect(page.getByText('parcelroom #12', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Unlink project #12' }).click();
  await expect(announced(page)).toContainText('Project unlinked');
  await expect(page.getByText('parcelroom #12', { exact: true })).toHaveCount(0);
});

test('the saved change announcement waits for the refreshed impact rows', async ({ page }) => {
  await signUp(page, uniqueEmail('slow-impact'));
  await createWorkspace(page, 'Parcelroom', 'Alice');
  await importManifest(page, MANIFEST);
  await open(page, 'Impact');
  await page.getByLabel('What changed', { exact: true }).fill('Update orders');
  await page.getByLabel(/Which resources changed/).selectOption({ label: 'Orders migration' });
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  await page.route('**/data', async route => {
    if (route.request().postDataJSON().table === 'branch_monitors') await gate;
    await route.continue();
  });
  const read = page.waitForRequest(req => req.url().endsWith('/data') && req.method() === 'POST'
    && req.postDataJSON().table === 'branch_monitors');
  await page.getByRole('button', { name: 'Record change' }).click();
  try {
    await read;
    await expect(announced(page)).not.toContainText('Change recorded.');
    await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeDisabled();
  } finally {
    resume();
  }
  await expect(announced(page)).toContainText('Change recorded.');
  await expect(page.getByTestId('live-impact-summary-detail')).toContainText(/5/);
});
