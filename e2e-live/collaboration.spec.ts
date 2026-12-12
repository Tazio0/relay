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
    await member.getByRole('button', { name: 'Refresh' }).click();
    await expect(memberTask).toHaveAttribute('data-status', 'doing');
    await expect(memberTask.getByLabel('Add a comment')).toHaveValue('A draft from Bob');
    await memberTask.getByRole('button', { name: 'Mark done', exact: true }).click();
    await expect(announced(member)).toContainText('Marked done.');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(ownerTask).toHaveAttribute('data-status', 'done');
    await expect(memberTask.getByLabel('Add a comment')).toHaveValue('A draft from Bob');
  } finally {
    await context.close();
  }
});
