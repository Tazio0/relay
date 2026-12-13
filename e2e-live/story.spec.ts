import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { MANIFEST } from './fixtures.ts';
import { announced, createWorkspace, importManifest, open, recordChange, seed, seedCheck, seedRepository, SHA1, SHA2, signUp, uniqueEmail, userId, workspaceId } from './helpers.ts';

// The headline story on the production screens: done and proven, then needing proof again after the revision moves,
// then ready again only with fresh evidence for the new revision.
// Backend: tests/fakes/bridge.ts (real schema and policies; emulated sign-in and transport). Not the deployed service.

const pill = (page: Page) => page.getByTestId('readiness-pill');

/** Sign up, create the workspace, import the manifest, connect a seeded repository and bring one release to Ready on SHA1. */
async function readyOnFirstRevision(page: Page, request: APIRequestContext): Promise<{ ws: string; repo: string }> {
  const email = uniqueEmail('owner');
  await signUp(page, email);
  await createWorkspace(page, 'Parcelroom', 'Alice');
  const ws = await workspaceId(page);
  const me = await userId(request, email);
  await importManifest(page, MANIFEST);
  const repo = await seedRepository(request, ws, me);

  // A release with two required checks: a provider check, and a sign-off that waits for it.
  await open(page, 'Releases');
  await page.getByLabel('New release').fill('Release v1.0');
  await page.getByRole('button', { name: 'Create release' }).click();
  await expect(announced(page)).toContainText('Release created.');

  await page.getByText('Add a required check').click();
  await page.getByLabel('Short name').fill('contract-suite');
  await page.getByLabel('Display name', { exact: true }).fill('Contract suite');
  await page.getByLabel('Check name in the repository').fill('orders-contract-suite');
  await page.getByLabel('Workflow repository').selectOption(repo);
  await page.getByLabel('GitHub workflow ID').fill('777');
  await page.getByRole('button', { name: 'Add required check' }).click();
  await expect(announced(page)).toContainText('Required check added.');
  await page.getByLabel('Short name').fill('lead-signoff');
  await page.getByLabel('Display name', { exact: true }).fill('Lead sign-off');
  await page.getByLabel('Kind').selectOption('manual');
  await page.getByLabel('Must pass first').selectOption('contract-suite');
  await page.getByRole('button', { name: 'Add required check' }).click();

  // No candidate yet: Relay does not guess a revision, and says so for each check.
  await expect(pill(page)).toContainText(/Unconfigured/i);
  await expect(page.locator('[data-gate="lead-signoff"]')).toHaveAttribute('data-state', 'no-candidate');

  await page.getByLabel('Commit id').fill(SHA1);
  await page.getByRole('button', { name: 'Save candidate' }).click();
  await expect(announced(page)).toContainText('Candidate revision saved.');
  await expect(page.locator('[data-gate="contract-suite"]')).toHaveAttribute('data-state', 'missing');
  await expect(page.locator('[data-gate="lead-signoff"]')).toHaveAttribute('data-state', 'waiting');
  // A provider check cannot be marked green by hand: there is no such button.
  await expect(page.locator('[data-gate="contract-suite"]').getByRole('button')).toHaveCount(0);

  // The provider's check passes on this revision (written by trusted server code); the lead signs off.
  await seedCheck(request, ws, 'Release v1.0', 'contract-suite', repo, SHA1, 'success', '100');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('[data-gate="contract-suite"]')).toHaveAttribute('data-state', 'current');
  await page.getByRole('button', { name: 'Sign off as Alice' }).click();
  await expect(page.locator('[data-gate="lead-signoff"]')).toHaveAttribute('data-state', 'current');
  await expect(pill(page)).toContainText('Ready');
  await expect(page.getByTestId('gate-progress')).toContainText('2 of 2');
  return { ws, repo };
}

test('a green check on an old revision is not enough, and readiness returns only with fresh evidence', async ({ page, request }) => {
  const { ws, repo } = await readyOnFirstRevision(page, request);

  // The branch moves on and the candidate becomes the new revision. The old green run is still on record.
  await page.getByLabel('Commit id').fill(SHA2);
  await page.getByRole('button', { name: 'Save candidate' }).click();
  await expect(announced(page)).toContainText('Candidate revision saved.');
  await expect(pill(page)).toContainText('Needs verification');
  await expect(page.getByTestId('gate-progress')).toContainText('0 of 2');
  const contract = page.locator('[data-gate="contract-suite"]');
  await expect(contract).toHaveAttribute('data-state', 'stale');
  await contract.getByText('Not counted (1)').click();
  await expect(contract).toContainText('100, attempt 1, success');
  await expect(page.locator('[data-gate="lead-signoff"]')).toHaveAttribute('data-state', 'waiting');
  await page.screenshot({ path: 'test-results/live-old-green-check-not-enough.png' });

  // Fresh evidence for the new revision restores it, step by step; the earlier sign-off does not carry over.
  await seedCheck(request, ws, 'Release v1.0', 'contract-suite', repo, SHA2, 'success', '200');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(contract).toHaveAttribute('data-state', 'current');
  await expect(page.getByTestId('gate-progress')).toContainText('1 of 2');
  await expect(pill(page)).not.toContainText('Ready');
  await expect(page.locator('[data-gate="lead-signoff"]')).toHaveAttribute('data-state', /missing|stale/);
  await page.getByRole('button', { name: 'Sign off as Alice' }).click();
  await expect(pill(page)).toContainText('Ready');
  await expect(page.getByTestId('gate-progress')).toContainText('2 of 2');
  await expect(page.getByTestId('readiness-headline')).toContainText(SHA2);
});

// A recorded change does not move the candidate, but older proof must not establish readiness.
test('a recorded change that no plan or review covers keeps the release from showing Ready', async ({ page, request }) => {
  await readyOnFirstRevision(page, request);
  await recordChange(page, 'Rename orders.total to orders.amount', ['Orders migration']);
  await open(page, 'Releases');
  await expect(pill(page)).toContainText('Needs verification');
  await expect(page.getByTestId('readiness-headline')).toContainText('recorded change');
});

test('reviewing a change leaves old proof stale until a fresh run and sign-off', async ({ page, request }) => {
  const { ws, repo } = await readyOnFirstRevision(page, request);
  await recordChange(page, 'Rename orders.total to orders.amount', ['Orders migration']);
  await open(page, 'Releases');
  const progress = page.getByTestId('gate-progress');
  const sign = page.getByRole('button', { name: 'Sign off as Alice' });
  await expect(progress).toContainText('0 of 2');
  await expect(sign).toBeDisabled();
  const review = page.getByRole('button', { name: 'No recovery action needed' });
  await expect(review).toBeDisabled();
  await page.getByLabel('Reason no recovery action is needed').fill('Both field names are supported during the migration.');
  await review.click();
  await expect(page.getByText('Recorded reviews (1)')).toBeVisible();
  await page.getByText('Recorded reviews (1)').click();
  await expect(page.getByText(/Both field names are supported during the migration.*Alice/)).toBeVisible();
  await expect(pill(page)).toContainText('Needs verification');
  await expect(sign).toBeDisabled();

  await seedCheck(request, ws, 'Release v1.0', 'contract-suite', repo, SHA1, 'success', '201');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(progress).toContainText('1 of 2');
  await expect(sign).toBeEnabled();
  await sign.click();
  await expect(pill(page)).toContainText('Ready');
  await page.reload();
  await expect(pill(page)).toContainText('Ready');
  await expect(review).toHaveCount(0);
});

test('switching branch on the same SHA invalidates the old lead decision', async ({ page, request }) => {
  const { ws, repo } = await readyOnFirstRevision(page, request);
  await page.getByLabel('Branch or tag').fill('release');
  await page.getByLabel('Commit id').fill(SHA1);
  await page.getByRole('button', { name: 'Save candidate' }).click();
  await expect(pill(page)).toContainText('Needs verification');
  await seed(request, "select public.record_workflow_evidence($1,$2,'777','release',$3,'333',1,'success',now(),now())", [ws,repo,SHA1]);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByTestId('gate-progress')).toContainText('1 of 2');
  await expect(page.locator('[data-gate="lead-signoff"]')).toHaveAttribute('data-state', 'stale');
  await page.getByRole('button', { name: 'Sign off as Alice' }).click();
  await expect(pill(page)).toContainText('Ready');
});
