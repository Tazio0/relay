import { test, expect } from '@playwright/test';
import { createWorkspace, seed, seedRepository, signUp, uniqueEmail, userId, open } from './helpers.ts';

test('inspect a branch, save requirements, reopen and lose green on invalidation', async ({ page, request }) => {
  const email = uniqueEmail('monitor');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Releases', 'Owner');
  const repo = await seedRepository(request, ws, await userId(request, email));
  const sha = 'a'.repeat(40);
  await page.route('**/api/providers/github', async (route) => {
    const b = route.request().postDataJSON();
    expect(b.repository).toBe(repo);
    expect(b.workspace).toBe(ws);
    if (b.action === 'explore')
      return route.fulfill({
        json: {
          more: false,
          items: [{ title: b.section === 'branches' ? 'topic/a' : 'Commit title', path: '', detail: '' }],
        },
      });
    expect(b.action).toBe('monitor');
    expect(b.policy.checks).toEqual(['build']);
    const evidence = {
      head: sha,
      checks: [{ name: 'build', source: 'Run #11', outcome: 'pass' }],
      required: [],
      gaps: [],
      reviews: [],
      protected: true,
      blockers: 0,
    };
    await seed(
      request,
      'insert into public.branch_monitors(workspace_id,repository_id,branch,policy,evidence,observed_at) values ($1,$2,$3,$4::jsonb,$5::jsonb,now())',
      [ws, repo, b.branch, JSON.stringify(b.policy), JSON.stringify(evidence)],
    );
    return route.fulfill({ json: { version: 1 } });
  });
  await page.reload();
  await open(page, 'Repositories');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Inspect').click();
  await button('topic/a').click();
  await expect(page.getByText('Commit title')).toBeVisible();
  await page.getByLabel(/Additional required CI/).fill('build');
  await button('Monitor topic/a').click();
  await expect(page.locator('.branch-report .branch-badge')).toContainText('Ready');
  await page.reload();
  await open(page, 'Overview');
  const report = page.getByRole('region', { name: 'Branch readiness' });
  await expect(report).toContainText('topic/a');
  await expect(report).toContainText('Ready');
  await seed(
    request,
    "update public.branch_monitors set observed_at=now()-interval '10 minutes' where repository_id=$1",
    [repo],
  );
  await page.reload();
  await expect(report).toContainText('Unknown');
  await page.setViewportSize({ width: 360, height: 820 });
  await open(page, 'Repositories');
  await button('Inspect').click();
  await expect(page.locator('.branch-report')).toContainText('Stale');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('filtering across repository pages keeps the correct provider selection', async ({ page }) => {
  await signUp(page, uniqueEmail('cross-page'));
  await page.route('**/api/providers', (r) => r.fulfill({ json: { github: true, gitlab: false } }));
  await page.route('**/api/providers/github', (r) => {
    const { page: n } = r.request().postDataJSON();
    return r.fulfill({
      json: {
        accounts: [{ id: 5, login: 'team' }],
        installation: 5,
        more: n < 4,
        repos: [{ id: n, name: n < 3 ? 'team/unrelated' : 'team/target', branch: 'main', visibility: 'private' }],
      },
    });
  });
  await page.goto('/app?pick=github');
  await page.getByRole('searchbox').fill('target');
  await page.getByRole('button', { name: 'Search next 5 pages' }).click();
  await expect(page.locator('.repo-list')).toContainText('team/target');
  await expect(page.getByText('Page 3', { exact: true })).toBeVisible();
});
