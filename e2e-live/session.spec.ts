import { expect, test } from '@playwright/test';
import { PASSWORD, createWorkspace, seed, seedRepository, signUp, uniqueEmail, userId } from './helpers.ts';

test('signing out clears a second tab with the assistant open and requires a new session', async ({
  page,
  context,
}) => {
  await signUp(page, uniqueEmail('tabs'));
  await createWorkspace(page, 'Private workspace', 'Owner');
  const peer = await context.newPage();
  const before = page.url();
  await peer.goto(before);
  await peer.getByRole('button', { name: 'AI assistant' }).click();
  await peer.getByLabel('Question', { exact: true }).fill('Question visible only while signed in');
  const clearing = page.waitForResponse((r) => r.url().endsWith('/api/providers') && r.request().method() === 'DELETE');
  await page.getByRole('button', { name: 'Sign out' }).click();
  const cleared = await clearing;
  expect(cleared.status()).toBe(200);
  const expired = (await cleared.headerValues('set-cookie'))
    .filter(c => c.includes('Max-Age=0')).map(c => c.split('=')[0]).sort();
  expect(expired).toEqual(['relay_github_grant', 'relay_github_intent', 'relay_github_state']);
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(peer).toHaveURL(/\/sign-in\?next=/);
  await expect(peer.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(peer.getByRole('dialog')).toHaveCount(0);
  await peer.goto(before);
  await expect(peer).toHaveURL(/\/sign-in\?next=/);
  await expect(peer.getByText('Private workspace')).toHaveCount(0);
});

test('a failed sign-out request still hides both workspaces when local credentials clear', async ({ page, context }) => {
  await signUp(page, uniqueEmail('logout'));
  await createWorkspace(page, 'Sign-out test', 'Owner');
  const peer = await context.newPage();
  await peer.goto(page.url());
  await expect(peer.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.route('**/auth/sign-out', route => route.abort());
  await page.getByRole('button', { name: 'Sign out' }).click();
  for (const tab of [page, peer]) {
    await expect(tab).toHaveURL(/\/sign-in\?next=/);
    await expect(tab.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  }
});

test('session expiry detected on focus removes visible workspace data', async ({ page }) => {
  await signUp(page, uniqueEmail('expired'));
  await createWorkspace(page, 'Team private', 'Operator');
  await page.getByRole('button', { name: 'AI assistant' }).click();
  const grant = 'relay_github_grant';
  const domain = new URL(page.url()).hostname;
  await page.context().addCookies([{ name: grant, value: 'test-only', domain, path: '/api/providers/github', httpOnly: true }]);
  const hasGrant = async () => (await page.context().cookies()).some(cookie => cookie.name === grant);
  expect(await hasGrant()).toBe(true);
  await page.route('**/auth/get-session', (r) => r.fulfill({ json: { data: { session: null }, error: null } }));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Team private')).toHaveCount(0);
  expect(await hasGrant()).toBe(false);
});

test('a password reset rechecks other tabs even when the SDK still has a cached user', async ({ page, context }) => {
  await signUp(page, uniqueEmail('reset-tabs'));
  await createWorkspace(page, 'Private before reset', 'Owner');
  const reset = await context.newPage();
  await reset.goto('/sign-in?token=test-only');
  await reset.getByLabel('New password', { exact: true }).fill(PASSWORD + 'new');
  let revoked = false;
  await context.route('**/auth/reset-password', route => {
    revoked = true;
    return route.fulfill({ json: { data: null, error: null } });
  });
  await context.route('**/auth/get-session', route => {
    if (revoked && route.request().postDataJSON()?.fresh) {
      return route.fulfill({ json: { data: { session: null }, error: null } });
    }
    return route.continue();
  });
  await reset.getByRole('button', { name: 'Change password' }).click();
  await expect(reset.getByText('Your password was changed. Sign in with the new one.')).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByText('Private before reset')).toHaveCount(0);
});

test('the assistant checks the current account before sharing a workspace', async ({ page }) => {
  await signUp(page, uniqueEmail('stale-assistant'));
  await createWorkspace(page, 'Confidential', 'Owner');
  await page.getByRole('button', { name: 'AI assistant' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI assistant' });
  await dialog.getByLabel('Model ID').fill('example-model');
  await dialog.getByLabel('API key', { exact: true }).fill('sk-' + 'example'.repeat(4));
  await dialog.getByLabel('Question', { exact: true }).fill('Ready?');
  let sent = false;
  await page.route('**/api/assistant', route => {
    sent = true;
    return route.fulfill({ json: { answer: 'Unexpected request' } });
  });
  await page.route('**/auth/get-session', route => {
    if (!route.request().postDataJSON()?.fresh) return route.continue();
    return route.fulfill({ json: { data: { session: { user: { id: 'other' } } }, error: null } });
  });
  await dialog.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  expect(sent).toBe(false);
});

test('expired repository access stops sharing before another provider request', async ({ page, request }) => {
  let sent = 0;
  await page.route('**/api/assistant', (route) => {
    sent++;
    return route.fulfill({ json: { answer: 'Check the branch.' } });
  });
  const email = uniqueEmail('agent-scope');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'Manager', 'Owner');
  const user = await userId(request, email);
  const repo = await seedRepository(request, ws, user, 'team/internal', { visibility: 'private' });
  await seed(
    request,
    "insert into public.repo_entitlements(workspace_id,repository_id,user_id,expires_at) values ($1,$2,$3,now()+interval '5 minutes')",
    [ws, repo, user],
  );
  await page.reload();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('AI assistant').click();
  const dialog = page.getByRole('dialog', { name: 'AI assistant' });
  await dialog.getByText('Preview shared data').click();
  await expect(dialog.locator('pre')).toContainText('team/internal');
  await dialog.getByLabel('Model ID').fill('example');
  await dialog.getByLabel('API key', { exact: true }).fill('sk-' + 'example'.repeat(4));
  await dialog.getByLabel('Question', { exact: true }).fill('Which branch?');
  await button('Ask').click();
  await expect(dialog.locator('.agent-answer')).toBeVisible();
  await seed(
    request,
    "update public.repo_entitlements set expires_at=now()-interval '1 minute',verified_at=now()-interval '2 minutes' where workspace_id=$1 and repository_id=$2",
    [ws, repo],
  );
  await button('Ask').click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Your repository access check expired.', { exact: true })).toBeVisible();
  await expect(page.getByText('This workspace is empty.', { exact: true })).toHaveCount(0);
  await expect(page.getByText('team/internal')).toHaveCount(0);
  await button('AI assistant').click();
  await dialog.getByText('Preview shared data').click();
  await expect(dialog.locator('pre')).not.toContainText('team/internal');
  await expect(dialog.getByLabel('API key', { exact: true })).toHaveValue('');
  expect(sent).toBe(1);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.route('**/api/health', route => route.fulfill({ json: { ok: true, backend: true, github: true } }));
  await button('Review repository access').click();
  await expect(page.getByText('Confirm access to view private repositories.')).toBeVisible();
  await expect(page.getByText('team/internal')).toHaveCount(0);
  const confirm = button('Confirm my own access on GitHub');
  let attempts = 0;
  await page.route('**/api/github/start', async route => {
    expect(route.request().postDataJSON()).toEqual({ workspaceId: ws, purpose: 'confirm', includePicker: true });
    await route.fulfill({ status: 503, json: { message: 'Test retry' } });
  });
  await page.route('**/api/providers/github', async route => {
    expect(route.request().postDataJSON()).toEqual({ action: 'renew', workspace: ws });
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 401, json: { error: 'authorize' } });
    await seed(request,
      "update public.repo_entitlements set verified_at=now(),expires_at=now()+interval '10 minutes' where workspace_id=$1 and repository_id=$2",
      [ws, repo]);
    await route.fulfill({ json: { confirmed: true } });
  });
  await confirm.click();
  await expect(page.getByText('Test retry')).toBeVisible();
  await expect(page.getByText('team/internal')).toHaveCount(0);
  await confirm.click();
  await expect(page).toHaveURL(/tab=repositories&confirmed=1/);
  expect(attempts).toBe(2);
  await expect(page.getByRole('link', { name: 'team/internal', exact: true })).toBeVisible();
  await expect(page.getByText('Your repository access check expired.')).toHaveCount(0);
});

test('reset tokens leave the URL and sign-in errors do not echo provider details', async ({ page }) => {
  await page.goto('/sign-in?token=temporary-reset-example');
  await expect(page.getByLabel('New password', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.route('**/auth/sign-in/email', (r) =>
    r.fulfill({ json: { data: null, error: { message: 'private provider diagnostic' } } }),
  );
  await page.getByLabel('Email address').fill(uniqueEmail('failure'));
  await page.getByLabel('Password', { exact: true }).fill('temporary');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Check your email and password');
  await expect(page.getByText('private provider diagnostic')).toHaveCount(0);
});

test('returning users skip both account forms and keep a safe invitation destination', async ({page, context}) => {
  await signUp(page, uniqueEmail('returning'));
  const peer = await context.newPage();
  await peer.goto('/sign-in?mode=sign-up&next=https%3A%2F%2Fexample.org');
  await expect(peer).toHaveURL(/\/app$/);
  await expect(peer.getByRole('heading', { name: 'Your workspaces' })).toBeVisible();
  await peer.goto('/sign-in?next=%2Fapp%23join');
  await expect(peer).toHaveURL(/\/app#join$/);
  await expect(peer.getByLabel('Join link', { exact: true })).toBeVisible();
});

test('a temporary outage hides private data and retries without destroying the session', async ({page}) => {
  await signUp(page, uniqueEmail('outage'));
  await createWorkspace(page, 'Private during outage', 'Owner');
  const before = page.url();
  await page.route('**/auth/get-session', route => route.abort());
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText(/Retrying automatically/)).toBeVisible();
  await expect(page.getByText('Private during outage')).toHaveCount(0);
  await page.unroute('**/auth/get-session');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page).toHaveURL(before);
});

test('a background session check does not renew 30 days of inactivity', async ({page}) => {
  await signUp(page, uniqueEmail('idle'));
  await page.evaluate(() => {
    localStorage.setItem('relay:last-activity', String(Date.now() - 30 * 86_400_000));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
});

test('review and revoke a different browser, then sign out everywhere', async ({ page, browser, baseURL }) => {
  const email = uniqueEmail('devices');
  await signUp(page, email);
  const other = await browser.newContext({ baseURL });
  try {
    const peer = await other.newPage();
    const signIn = async () => {
      await peer.goto('/sign-in');
      await peer.getByLabel('Email address').fill(email);
      await peer.getByLabel('Password', { exact: true }).fill(PASSWORD);
      await peer.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(peer).toHaveURL(/\/app$/);
    };
    await signIn();
    await page.goto('/app/settings');
    await page.getByRole('button', { name: 'Review devices' }).click();
    await expect(page.getByText('This browser', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'End session' }).click();
    await expect(page.getByText('Session ended.')).toBeVisible();
    await peer.reload();
    await expect(peer).toHaveURL(/\/sign-in\?next=/);
    await signIn();
    await page.getByRole('button', { name: 'Sign out everywhere' }).click();
    await page.getByRole('button', { name: /including this one/ }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await peer.reload();
    await expect(peer).toHaveURL(/\/sign-in\?next=/);
  } finally {
    await other.close();
  }
});
