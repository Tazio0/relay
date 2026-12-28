import { expect, test } from '@playwright/test';
import {
  createWorkspace,
  open,
  seedRepository,
  signUp,
  uniqueEmail,
  userId,
  pageScrollsSideways,
} from './helpers.ts';

test('GitHub cards refresh, require confirmation, and expose a rejected write', async ({ page, request }) => {
  const email = uniqueEmail('issues');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Issues', 'Owner');
  const repository = await seedRepository(request, ws, await userId(request, email));
  const issue = { number: 42, title: 'Repair checkout', assignees: ['sam'], lane: 'todo', updated: 'v1' };
  let attempts = 0;
  await page.route('**/api/providers/github', async (route) => {
    const b = route.request().postDataJSON();
    expect(b.repository).toBe(repository);
    expect(b.workspace).toBe(ws);
    if (b.action === 'issueList') return route.fulfill({ json: { lead: true, items: [issue], more: false } });
    if (b.action === 'issueCreate') issue.title = b.title;
    if (b.action === 'issueMove') {
      attempts++;
      if (attempts === 2) return route.fulfill({ status: 403, json: { error: 'access' } });
      issue.lane = b.lane;
    }
    return route.fulfill({ json: issue });
  });
  await page.reload();
  await open(page, 'Workboard');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('GitHub Issues').click();
  const move = page.getByLabel('Move issue #42');
  await expect(move).toHaveValue('todo');
  await page.getByLabel('New GitHub issue title').fill('Fix delivery');
  await button('Create on GitHub').click();
  await expect(page.getByRole('link', { name: '#42 Fix delivery' })).toBeVisible();
  await move.selectOption('done');
  await button('Cancel').click();
  expect(attempts).toBe(0);
  await move.selectOption('done');
  await button('Confirm change').click();
  await expect(move).toHaveValue('done');
  await move.selectOption('doing');
  await button('Confirm change').click();
  await expect(page.getByText(/Save unconfirmed/)).toBeVisible();
  await expect(move).toHaveValue('done');
  issue.lane = 'review';
  await button('Refresh issues').click();
  await expect(move).toHaveValue('review');
  await move.selectOption('done');
  issue.updated = 'v2';
  issue.lane = 'doing';
  await button('Refresh issues').click();
  await expect(move).toHaveValue('doing');
  await expect(button('Confirm change')).toHaveCount(0);
  await expect(page.getByText(/changed.*review/i)).toBeVisible();
  expect(attempts).toBe(2);
  await page.setViewportSize({ width: 360, height: 800 });
  expect(await pageScrollsSideways(page)).toBe(false);
});

test('drafting stays available without a provider grant and never posts automatically', async ({
  page,
  request,
}) => {
  const email = uniqueEmail('drafts');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Drafts', 'Owner');
  await seedRepository(request, ws, await userId(request, email));
  const actions: string[] = [];
  await page.route('**/api/providers/github', (route) => {
    actions.push(route.request().postDataJSON().action);
    return route.fulfill({ status: 401, json: { error: 'authorize' } });
  });
  await page.reload();
  await open(page, 'Workboard');
  await page.getByRole('button', { name: 'GitHub Issues' }).click();
  await expect(page.getByText(/Unable to load GitHub Issues/)).toBeVisible();
  await page.getByText('Generate from a checklist').click();
  await page.getByLabel('Issue checklist').fill('- [ ] Add retry tests\n- [x] Finished\nAdd retry tests');
  await page.getByRole('button', { name: 'Generate issues' }).click();
  await page.getByRole('button', { name: 'Use draft' }).click();
  await expect(page.getByLabel('New GitHub issue title')).toHaveValue('Add retry tests');
  await expect(page.getByRole('link', { name: /Review on GitHub/ })).toHaveAttribute(
    'href',
    /Add%20retry%20tests/,
  );
  expect(actions).toEqual(['issueList']);
});
