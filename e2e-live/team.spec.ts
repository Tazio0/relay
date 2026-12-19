import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  createWorkspace,
  open,
  seed,
  seedRepository,
  signUp,
  uniqueEmail,
  userId,
  pageScrollsSideways,
} from './helpers.ts';

test('team cards, learned fixes and a two-person conversation survive refresh', async ({
  page,
  request,
  browser,
}) => {
  const email = uniqueEmail('cards');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Engineering', 'Alice');
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  await open(page, 'Workboard');
  await btn('New card').click();
  await page.getByLabel('Card title').fill('Refresh checkout cache');
  await page.getByRole('combobox', { name: 'Column', exact: true }).selectOption('done');
  await page.getByLabel('What fixed it?').fill('Invalidate the cached checkout response.');
  await btn('Save card').click();
  await expect(page.getByText('Refresh checkout cache', { exact: true })).toBeVisible();
  await btn('New card').click();
  await page.getByLabel('Card title').fill('Checkout cache invalidation');
  await btn('Save card').click();
  const card = page.locator('.kanban-card').filter({ hasText: 'Checkout cache invalidation' });
  await card.locator('summary').click();
  await expect(card).toContainText('Invalidate the cached checkout response.');
  await btn('Helpful').click();
  await expect(card.getByText('✓ Helpful')).toBeVisible();
  await card.dragTo(page.locator('[data-lane=doing]'));
  await expect(page.locator('[data-lane=doing]')).toContainText('Checkout cache invalidation');
  await page.getByLabel('Move card · Checkout cache invalidation').selectOption('review');
  await expect(page.locator('[data-lane=review]')).toContainText('Checkout cache invalidation');
  await page.reload();
  await open(page, 'Workboard');
  await expect(page.locator('[data-lane=review]')).toContainText('Checkout cache invalidation');
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await pageScrollsSideways(page)).toBe(false);
  const context = await browser.newContext();
  try {
    const other = await context.newPage();
    const user = uniqueEmail('other');
    await signUp(other, user);
    await seed(
      request,
      "insert into public.memberships(workspace_id,user_id,display_name,role) values($1,$2,'Bob','contributor')",
      [ws, await userId(request, user)],
    );
    await other.goto('/app/' + ws);
    await open(other, 'Team chat');
    await open(page, 'Team chat');
    const text = page.getByLabel('Message the team');
    await text.fill('Did the cache clear?');
    await text.press('Enter');
    await expect(other.getByRole('log')).toContainText('Did the cache clear?');
    await other.getByRole('button', { name: 'Reply', exact: true }).click();
    await other.getByLabel('Message the team').fill('Yes, confirmed.');
    await other.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('log')).toContainText('Yes, confirmed.');
    const reply = page.getByRole('article').filter({ hasText: 'Yes, confirmed.' });
    await expect(reply.locator('b')).toHaveText('Bob', { timeout: 2500 });
    await expect(reply.locator('blockquote')).toContainText('Alice · Did the cache clear?');
    await page.reload();
    await open(page, 'Team chat');
    await expect(page.getByRole('log')).toContainText('Yes, confirmed.');
    expect(await pageScrollsSideways(page)).toBe(false);
  } finally {
    await context.close();
  }
});

test('inspect a different branch, review jobs and pushes, export diagrams', async ({ page, request }) => {
  const email = uniqueEmail('diagrams');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Engineering', 'A');
  const repo = await seedRepository(request, ws, await userId(request, email));
  const head = 'f'.repeat(40);
  await seed(
    request,
    'insert into public.import_diagnostics(workspace_id,repository_id,report) values($1,$2,$3::jsonb)',
    [
      ws,
      repo,
      JSON.stringify({
        branch: 'main',
        head,
        checks: [{ name: 'CI configuration', state: 'fail', detail: 'Missing workflow' }],
      }),
    ],
  );
  await page.route('**/api/providers/github', async (route) => {
    const b = route.request().postDataJSON();
    const items = {
      branches: [{ title: 'main' }, { title: 'topic/new' }],
      commits: [{ title: 'New branch commit', detail: b.branch }],
      pushes: [{ title: 'Sam pushed ' + b.branch, detail: head }],
      pipelines: [
        { run: 81, state: 'fail', title: 'Build', time: new Date().toISOString(), path: 'actions/runs/81' },
      ],
      jobs: [],
      packages: [],
      classes: [],
    };
    const more =
      b.section === 'jobs'
        ? {
            head,
            jobs: [
              {
                name: 'Build application',
                state: 'fail',
                steps: [
                  { name: 'Compile', state: 'pass' },
                  { name: 'Lint', state: 'fail' },
                ],
                path: 'actions/runs/81/job/1',
              },
            ],
          }
        : b.section === 'packages' || b.section === 'classes'
          ? {
              folders: ['src'],
              diagram: {
                title: 'UML packages',
                nodes: [{ id: '1', kind: 'package', name: 'Orders', items: ['8 files'] }],
                edges: [],
                note: 'Current branch',
              },
            }
          : {};
    await route.fulfill({ json: { items: items[b.section as keyof typeof items], more: false, ...more } });
  });
  await page.reload();
  await open(page, 'Repositories');
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  await btn('Inspect').click();
  await page.getByText(/0\/1 passed/).click();
  await expect(page.getByText('Missing workflow')).toBeVisible();
  await page.getByRole('combobox', { name: 'Branch', exact: true }).selectOption('topic/new');
  await expect(page.locator('.branch-item')).toContainText('topic/new');
  await btn('Pushes').click();
  await expect(page.getByText('Sam pushed topic/new')).toBeVisible();
  await btn('Pipelines').click();
  await btn('Build · Jobs').click();
  await expect(page.locator('.pipeline-jobs')).toContainText('CompilePassed');
  await expect(page.locator('.pipeline-jobs')).toContainText('LintFailed');
  await btn('Diagrams').click();
  await expect(btn('UML classes')).toBeDisabled();
  await page.getByLabel('Diagram zoom').selectOption({ label: 'Fit' });
  for (const ext of ['SVG', 'PNG', 'PlantUML', 'Mermaid']) {
    const wait = page.waitForEvent('download', { timeout: 10000 });
    await btn('Download ' + ext).click();
    const file = await wait;
    const contents = await readFile(await file.path());
    if (ext === 'PNG') expect(contents.subarray(1, 4).toString()).toBe('PNG');
    else expect(contents.toString()).toContain('Orders');
  }
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await pageScrollsSideways(page)).toBe(false);
});
