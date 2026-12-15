// Explicit local-only verification. Exercise the actual Gen 3 session, data API and UI.
// Every actor has a separate browser context. No SQL seeding or provider account is used.
import { URL } from 'node:url';
import { randomBytes } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import { MANIFEST } from '../e2e-live/fixtures.ts';
import { createWorkspace, importManifest, open, recordChange } from '../e2e-live/helpers.ts';

const origin = new URL(process.argv[2] || 'http://localhost:3000');
if (origin.protocol !== 'http:' || origin.hostname !== 'localhost') throw new Error('Only local Amplify is supported.');
const browser = await chromium.launch();
const live = expect.configure({ timeout: 45000 });
const button = (area, name) => area.getByRole('button', { name, exact: true });
const step = (name) => console.log('Checking ' + name);
async function register(path = '/sign-in') {
  const page = await browser.newPage({ baseURL: origin.origin, serviceWorkers: 'block' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? route.continue() : route.abort();
  });
  page.setDefaultTimeout(45000);
  await page.goto(path);
  await button(page, 'Create an account').click();
  await page.getByLabel('Email address').fill(randomBytes(12).toString('hex') + '@example.test');
  await page.getByLabel('Password', { exact: true }).fill(randomBytes(24).toString('hex') + 'Az1!');
  await button(page, 'Create account').click();
  await button(page, 'Skip tutorial').click();
  return page;
}
async function join(page, name) {
  await live.poll(() => new URL(page.url()).hash === '').toBe(true);
  await page.getByLabel('What should your team call you?').fill(name);
  await button(page, 'Join workspace').click();
}

async function invite(owner, role, uses) {
  await owner.getByLabel('Role they get').selectOption(role);
  await owner.getByLabel(/People it can admit/).fill(String(uses));
  await button(owner, 'Create link').click();
  await live(owner.getByText('0 of ' + uses, { exact: true })).toBeVisible();
  const value = await owner.getByLabel('Join link', { exact: true }).inputValue();
  if (!value.startsWith(origin.origin + '/join#t=')) throw new Error('Expected a local invitation.');
  return value;
}

try {
  step('registration, workspace creation and a signed-out invitation');
  const owner = await register();
  const ws = await createWorkspace(owner, 'Local collaboration', 'Alex');
  await open(owner, 'Members');
  const link = await invite(owner, 'contributor', 3);
  const peer = await register(link);
  await join(peer, 'Sam');
  await live(peer.getByTestId('freshness')).toBeVisible();
  const row = owner.getByRole('row', { name: /Sam/ });
  await live(row).toContainText('contributor');
  await live(owner.getByText('1 of 3', { exact: true })).toBeVisible();

  step('an independent account cannot open the private workspace');
  const outsider = await register();
  await live(outsider.getByRole('heading', { name: 'Your workspaces' })).toBeVisible();
  await outsider.goto('/app/' + ws);
  await live(outsider.getByText(/not a member of this workspace/)).toBeVisible();
  await expect(outsider.getByTestId('freshness')).toHaveCount(0);
  await expect(outsider.getByText('Local collaboration')).toHaveCount(0);

  step('creating a release and recovery plan through the interface');
  await open(peer, 'Workboard');
  await importManifest(owner, MANIFEST);
  await open(owner, 'Releases');
  await owner.getByLabel('New release').fill('Local test release');
  await button(owner, 'Create release').click();
  await live(owner.getByTestId('announce')).toContainText('Release created.');
  await recordChange(owner, 'Local change', ['Orders migration']);
  await open(owner, 'Recovery');
  await owner.getByRole('radio', { name: /^Map it back/ }).check();
  await button(owner, 'Propose this plan').click();
  await button(owner, 'Approve this plan').click();
  await live(owner.getByTestId('approved-plan')).toBeVisible();
  await open(owner, 'Workboard');
  const task = owner.locator('[data-task]').first();
  const other = peer.locator('[data-task]').first();
  await task.getByLabel('Owner', { exact: true }).selectOption({ label: 'Sam' });
  await live(owner.getByTestId('announce')).toContainText('Owner changed.');
  await live(button(other, 'Start')).toBeVisible();

  step('two-way task updates and comments without manual refresh');
  await button(task, 'Comments').click();
  await button(other, 'Comments').click();
  const draft = other.getByLabel('Add a comment');
  await draft.fill('I can take this.');
  await task.getByLabel('Add a comment').fill('Check API responses.');
  await button(task, 'Post comment').click();
  await live(other.getByText('Check API responses.')).toBeVisible();
  await expect(draft).toHaveValue('I can take this.');
  await button(other, 'Post comment').click();
  await live(draft).toHaveValue('');
  await button(other, 'Start').click();
  await live(task).toHaveAttribute('data-status', 'doing');
  await live(task.getByText('I can take this.')).toBeVisible();

  step('downgrade, read-only controls and removal across active sessions');
  await open(owner, 'Members');
  const editor = owner.getByRole('group', { name: 'Change access for Sam' });
  await button(row, 'Change access').click();
  await editor.getByRole('combobox', { name: 'Role', exact: true }).selectOption('viewer');
  await button(editor, 'Save access').click();
  await live(row).toContainText('viewer');
  await live(peer.getByText(/Sam, viewer/)).toBeVisible();
  await live(other).toBeVisible();
  await expect(button(other, 'Mark done')).toHaveCount(0);
  await expect(draft).toHaveCount(0);
  await button(row, 'Change access').click();
  await button(editor, 'Remove from workspace').click();
  await button(editor, 'Remove').click();
  await live(row).toHaveCount(0);
  await live(peer.getByRole('heading', { name: 'You are no longer in this workspace' })).toBeVisible();
  await expect(peer.locator('[data-task]')).toHaveCount(0);

  step('old invite rejected for a removed member, fresh one-use invite allowed');
  await peer.goto(link);
  await join(peer, 'Sam');
  await live(peer.getByText('This join link is not valid')).toBeVisible();
  const fresh = await invite(owner, 'viewer', 1);
  step('replacing the invalid invitation in the same open tab');
  await peer.goto(fresh);
  await join(peer, 'Sam');
  await live(peer.getByText(/Sam, viewer/)).toBeVisible();
  await live(owner.getByText('1 of 1', { exact: true })).toBeVisible();
  await live(button(owner, 'Copy link')).toHaveCount(0);
  await button(owner, 'Revoke').click();
  await live(owner.getByText('Revoked', { exact: true })).toBeVisible();
  await outsider.goto(link);
  await join(outsider, 'Taylor');
  await live(outsider.getByText('This join link is not valid')).toBeVisible();
  console.log('Three independent local sessions passed.');
} catch (error) {
  // Do not put URLs, invitation secrets, form contents or full browser traces into a test log.
  const location = String(error.stack).match(/check-collaboration\.mjs:\d+:\d+/)?.[0];
  console.error('Collaboration check failed', error.name, location || '');
  process.exitCode = 1;
} finally {
  await browser.close();
}
