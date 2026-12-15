// Run explicitly against an isolated, loopback-only Amplify stack. Uses real local auth.
import { URL } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
const origin = new URL(process.argv[2] || 'http://localhost:3000');
if (origin.protocol !== 'http:' || origin.hostname !== 'localhost') throw new Error('Only local Amplify is supported.');
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ baseURL: origin.origin });
  const page = await context.newPage();
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort();
  });
  page.setDefaultTimeout(30000);
  const email = randomBytes(12).toString('hex') + '@example.test';
  const password = randomBytes(24).toString('hex') + 'Az1!';
  const button = (name) => page.getByRole('button', { name, exact: true });
  // A malformed, read-free sync request passes the session guard only for a verified user.
  const sessionProbe = () =>
    page.evaluate(
      async () =>
        (
          await globalThis.fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          })
        ).status,
    );
  const credentials = async () => {
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
  };
  await page.goto('/sign-in');
  await button('Create an account').click();
  await credentials();
  await button('Create account').click();
  await button('Skip tutorial').click();
  console.log('Local registration and tutorial passed');
  const form = page.locator('form[aria-labelledby="create-h"]');
  await form.getByLabel('Workspace name').fill('Local verification');
  await form.getByLabel('What should your team call you?').fill('Tester');
  await button('Create workspace').click();
  await page.getByTestId('freshness').waitFor();
  const path = new URL(page.url()).pathname;
  expect(await sessionProbe()).toBe(400);
  await page.reload();
  await page.getByText('This workspace is empty.', { exact: true }).waitFor();
  console.log('Created workspace and reloaded empty dashboard');
  const peer = await context.newPage();
  await peer.goto(path);
  await peer.getByTestId('freshness').waitFor();
  await peer.getByRole('button', { name: 'AI assistant', exact: true }).click();
  await peer.getByLabel('Question', { exact: true }).fill('Temporary workspace question');
  await button('Sign out').click();
  await page.waitForURL('**/sign-in');
  await peer.waitForURL(/\/sign-in\?next=/, { timeout: 10000 });
  await expect(peer.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(peer.getByRole('dialog')).toHaveCount(0);
  await peer.close();
  console.log('Signing out closed a second tab’s workspace and assistant');
  expect(await sessionProbe()).toBe(401);
  await page.goto(path);
  await page.waitForURL(/\/sign-in\?next=/);
  await credentials();
  await button('Sign in').click();
  await page.getByTestId('freshness').waitFor();
  expect(new URL(page.url()).pathname).toBe(path);
  await page.setViewportSize({ width: 360, height: 790 });
  await expect
    .poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth))
    .toBe(true);
  console.log('Sign-out, access guard, re-entry and mobile width passed');
  await button('Sign out').click();
  await page.waitForURL('**/sign-in');
} finally {
  await browser.close();
}
