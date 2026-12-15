import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createWorkspace, pageScrollsSideways, PASSWORD, signIn, signUp, uniqueEmail } from './helpers.ts';

async function createAccount(page: Page, email: string) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Start with a workspace' })).toBeVisible();
}
async function scan(page: Page) {
  const audit = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();
  expect(audit.violations.map(v => v.id)).toEqual([]);
  expect(await pageScrollsSideways(page)).toBe(false);
}

test('first login teaches the real workflow, persists across browsers and replays from Settings', async ({ page, browser, baseURL }) => {
  const email = uniqueEmail('tutorial');
  await page.goto('/');
  await page.getByRole('link', { name: 'Create an account' }).click();
  await createAccount(page, email);
  await scan(page);
  await page.getByRole('button', { name: 'Step 5, Releases' }).click();
  await expect(page.locator('.chapters li.visited')).toHaveCount(2);
  await expect(page.locator('.chapters [aria-current=step]')).toHaveCount(1);
  await expect(page.locator('#tutorial-heading')).toBeFocused();
  await page.getByRole('button', { name: 'Step 1, Workspace' }).click();
  await expect(page.locator('.chapters li.visited')).toHaveCount(2);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  for (let n = 1; n <= 5; n++) {
    await expect(page.getByText('Step ' + n + ' of 5')).toBeVisible();
    expect(await pageScrollsSideways(page)).toBe(false);
    if (n < 5) await page.getByRole('button', { name: 'Next' }).click();
  }
  await page.getByRole('button', { name: 'Finish tutorial' }).click();
  await expect(page.getByText(/You are not in a workspace yet/)).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your workspaces' })).toBeVisible();
  const separate = await browser.newContext({ baseURL });
  const another = await separate.newPage();
  try {
    await signIn(another, email);
    await another.getByRole('link', { name: 'Settings' }).click();
    await scan(another);
    await another.getByRole('button', { name: 'Replay tutorial' }).click();
    await another.getByRole('button', { name: 'Step 5, Releases' }).click();
    await another.getByRole('button', { name: 'Back to Settings' }).click();
    await expect(another.getByRole('heading', { name: 'Settings' })).toBeVisible();
  } finally { await separate.close(); }
});

test('skipping survives sign-out, workspace settings return to the right workspace', async ({ page }) => {
  const email = uniqueEmail('skip');
  await signUp(page, email);
  const workspace = await createWorkspace(page, 'My workspace', 'Owner');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Replay tutorial' }).click();
  await page.getByRole('button', { name: 'Close tutorial' }).click();
  await page.getByRole('link', { name: 'Back to workspace' }).click();
  await expect(page).toHaveURL(new RegExp(workspace));
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/sign-in/);
  await signIn(page, email);
  await expect(page.getByText('My workspace', { exact: true })).toBeVisible();
});

test('the initial tutorial returns an invited user to the join form with token intact', async ({ page }) => {
  await page.goto('/join#t=abcdefgh1234567890');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await createAccount(page, uniqueEmail('invited'));
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByRole('button', { name: 'Join workspace' })).toBeVisible();
  await expect(page).toHaveURL(/\/join$/);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('relay.pendingJoin'))).toBeNull();
  await page.getByLabel('What should your team call you?').fill('Previous invitation');
  await page.goto('/join#t=ijklmnop1234567890');
  await expect(page).toHaveURL(/\/join$/);
  await expect(page.getByLabel('What should your team call you?')).toHaveValue('');
  await page.goto('/join#t=bad');
  await expect(page.getByRole('button', {name: 'Join workspace'})).toHaveCount(0);
  await expect(page.getByRole('link', {name: 'workspaces page'})).toBeVisible();
});
