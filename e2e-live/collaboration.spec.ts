import { expect, test } from '@playwright/test';
import { announced, createWorkspace, open, seed, signUp, uniqueEmail, userId } from './helpers.ts';

// Uses the local emulated backend and real PostgreSQL policies, not the cloud Auth service.
test('two collaborators share task progress without losing an unfinished comment', async ({ browser, page, request }) => {
  const ownerEmail = uniqueEmail('team-owner');
  await signUp(page, ownerEmail);
  const ws = await createWorkspace(page, 'Team test', 'Alice');
  await open(page, 'Members');
  await page.getByLabel('Role they get').selectOption('contributor');
  await page.getByRole('button', { name: 'Create link', exact: true }).click();
  await expect(page.getByLabel('Join link', { exact: true })).toBeVisible();
  const link = await page.getByLabel('Join link', { exact: true }).inputValue();
  const context = await browser.newContext();
  try {
    const member = await context.newPage();
    const memberEmail = uniqueEmail('team-member');
    await signUp(member, memberEmail);
    await member.goto(link);
    await member.getByLabel('What should your team call you?').fill('Bob');
    await member.getByRole('button', { name: 'Join workspace' }).click();
    await expect(member.getByTestId('freshness')).toBeVisible();

    const alice = await userId(request, ownerEmail);
    const bob = await userId(request, memberEmail);
    const release = (await seed(request, "insert into public.releases(workspace_id,name) values ($1,'Team release') returning id", [ws]))[0]!.id;
    const plan = (await seed(request, "insert into public.recovery_plans(workspace_id,release_id,strategy_id,analysis_key,status,approved_by,approved_at) values ($1,$2,'verify','fixture','approved',$3,now()) returning id", [ws, release, alice]))[0]!.id;
    await seed(request, "insert into public.plan_tasks(workspace_id,plan_id,key,title,owner_user_id) values ($1,$2,'shared','Verify API',$3),($1,$2,'owner-only','Review release',$4)", [ws, plan, bob, alice]);

    for (const p of [page, member]) {
      await p.getByRole('button', { name: 'Refresh' }).click();
      await open(p, 'Workboard');
      await expect(p.locator('[data-task="shared"]')).toBeVisible();
    }
    const ownerTask = page.locator('[data-task="shared"]');
    const memberTask = member.locator('[data-task="shared"]');
    await expect(member.locator('[data-task="owner-only"]').getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
    await memberTask.getByRole('button', { name: 'Comments', exact: true }).click();
    await memberTask.getByLabel('Add a comment').fill('A draft from Bob');
    await ownerTask.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(ownerTask).toHaveAttribute('data-status', 'doing');
    await ownerTask.getByRole('button', { name: 'Comments', exact: true }).click();
    await ownerTask.getByLabel('Add a comment').fill('Ready to check');
    await ownerTask.getByRole('button', { name: 'Post comment' }).click();
    const live = expect.configure({ timeout: 40_000 });
    await live(memberTask).toHaveAttribute('data-status', 'doing');
    await live(memberTask.getByText('Ready to check')).toBeVisible();
    await expect(memberTask.getByLabel('Add a comment')).toHaveValue('A draft from Bob');
    await memberTask.getByRole('button', { name: 'Mark done', exact: true }).click();
    await expect(announced(member)).toContainText('Marked done.');
    await expect(memberTask.getByLabel('Add a comment')).toHaveValue('A draft from Bob');
    await memberTask.getByRole('button', { name: 'Post comment' }).click();
    await live(ownerTask).toHaveAttribute('data-status', 'done');
    await live(ownerTask.getByText('A draft from Bob')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('a stale edit loses, viewer access is read-only and removal clears the workspace', async ({ browser, page, request }) => {
  const email = uniqueEmail('lead');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Release checks', 'Alice');
  const alice = await userId(request, email);
  const release = (await seed(request, "insert into public.releases(workspace_id,name) values ($1,'Team release') returning id", [ws]))[0]!.id;
  const plan = (await seed(request, "insert into public.recovery_plans(workspace_id,release_id,strategy_id,analysis_key,status,approved_by,approved_at) values ($1,$2,'verify','fixture','approved',$3,now()) returning id", [ws, release, alice]))[0]!.id;
  await open(page, 'Members');
  await page.getByRole('button', { name: 'Create link', exact: true }).click();
  const link = await page.getByLabel('Join link', { exact: true }).inputValue();
  const context = await browser.newContext();
  try {
    const member = await context.newPage();
    const memberEmail = uniqueEmail('second');
    await signUp(member, memberEmail);
    const bob = await userId(request, memberEmail);
    await member.goto(link);
    await member.getByLabel('What should your team call you?').fill('Bob');
    await member.getByRole('button', { name: 'Join workspace' }).click();
    await expect(member.getByTestId('freshness')).toBeVisible();
    // Only current members can own work. Both browsers must start with the same version.
    await seed(request, "insert into public.plan_tasks(workspace_id,plan_id,key,title,owner_user_id) values ($1,$2,'shared','Verify totals',$3)", [ws, plan, bob]);
    await member.getByRole('button', { name: 'Refresh' }).click();
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByRole('row', { name: /Bob/ })).toBeVisible();
    for (const p of [page, member]) await open(p, 'Workboard');
    const task = member.locator('[data-task="shared"]');
    await task.getByRole('button', { name: 'Comments', exact: true }).click();
    await task.getByLabel('Add a comment').fill('Unsent comment');
    await expect(task.getByRole('button', { name: 'Mark done' })).toBeEnabled();
    await page.locator('[data-task="shared"]').getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page.locator('[data-task="shared"]')).toHaveAttribute('data-status', 'doing');
    await task.getByRole('button', { name: 'Mark done' }).click();
    await expect(member.getByText(/Someone changed this while you were looking/)).toBeVisible();
    await expect(task).toHaveAttribute('data-status', 'doing');
    await expect(task.getByLabel('Add a comment')).toHaveValue('Unsent comment');
    await open(page, 'Members');
    const bobRow = page.getByRole('row', { name: /Bob/ });
    await bobRow.getByRole('button', { name: 'Change access' }).click();
    const editor = page.getByRole('group', { name: 'Change access for Bob' });
    await editor.getByRole('combobox', { name: 'Role', exact: true }).selectOption('viewer');
    await editor.getByRole('button', { name: 'Save access' }).click();
    await expect(bobRow).toContainText('Viewer');
    const refresh = member.getByRole('button', { name: 'Refresh', exact: true });
    await refresh.click();
    await expect(member.getByText(/Bob, Viewer/)).toBeVisible();
    await expect(task.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
    await expect(task.getByLabel('Add a comment')).toHaveCount(0);
    await expect(task).toContainText('Viewers can read comments');
    await bobRow.getByRole('button', { name: 'Change access' }).click();
    await editor.getByRole('button', { name: 'Remove from workspace' }).click();
    await editor.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(bobRow).toHaveCount(0);
    await refresh.click();
    await expect(member.getByRole('heading', { name: 'You are no longer in this workspace' })).toBeVisible();
    await expect(member.getByText('Verify totals')).toHaveCount(0);
    await expect(member.getByTestId('freshness')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('a successful manual refresh clears the stale warning without waiting for another poll', async ({page}) => {
  await page.clock.install();
  await signUp(page, uniqueEmail('manual-refresh'));
  await createWorkspace(page, 'Retry a read', 'Alice');
  let offline = true;
  let fullReads = 0;
  await page.route('**/data', route => {
    const body = route.request().postDataJSON();
    if (offline && body.table === 'branch_monitors') return route.abort('failed');
    if (body.table === 'workspaces') fullReads++;
    return route.continue();
  });
  await page.clock.fastForward(18_000);
  const retry = page.getByRole('button', { name: 'Refresh now', exact: true });
  await expect(retry).toBeVisible();
  offline = false;
  await retry.click();
  await expect.poll(() => fullReads).toBe(1);
  await expect(page.getByText(/Could not refresh just now/)).toHaveCount(0);
  await expect(page.getByTestId('freshness')).toHaveText('Updated just now');
});
