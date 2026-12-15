import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { chromium, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { URL } from 'node:url';
import { createWorkspace, open } from '../e2e-live/helpers.ts';
const origin = new URL(process.argv[2] || 'http://localhost:3150');
if (origin.hostname !== 'localhost' || origin.protocol !== 'http:') throw new Error('Use local Amplify only.');
const helper = spawn(process.execPath, ['public/relay-agent.mjs', origin.origin], {
  stdio: ['pipe', 'pipe', 'ignore'],
});
const messages = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
let id = 0;
async function rpc(method, params = {}) {
  helper.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
  const r = JSON.parse((await messages.next()).value);
  if (r.id !== id) throw new Error('unexpected message');
  return r;
}
const call = async () => (await rpc('tools/call', { name: 'relay_workspace', arguments: {} })).result.content[0].text;
const browser = await chromium.launch();
const context = await browser.newContext({ baseURL: origin.origin, serviceWorkers: 'block' });
const page = await context.newPage();
const button = (name) => page.getByRole('button', { name, exact: true });
page.setDefaultTimeout(35000);
const check = expect.configure({ timeout: 30000 });
await context.route('**/*', (r) =>
  ['localhost', '127.0.0.1'].includes(new URL(r.request().url()).hostname) ? r.continue() : r.abort(),
);
const probe = () =>
  page.evaluate(
    async () =>
      (
        await globalThis.fetch('/api/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
  );
try {
  await page.goto('/sign-in');
  expect(await probe()).toBe(401);
  await button('Create an account').click();
  await page.getByLabel('Email address').fill(randomBytes(12).toString('hex') + '@example.test');
  await page.getByLabel('Password', { exact: true }).fill(randomBytes(22).toString('hex') + 'Az1!');
  await button('Create account').click();
  await button('Skip tutorial').click();
  await createWorkspace(page, 'Local agent check', 'Local operator');
  expect(await probe()).toBe(403);
  console.log('Signed-out and mismatched-user requests rejected');
  await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'check', version: '1' },
  });
  helper.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  expect((await rpc('tools/list')).result.tools.map((t) => t.name)).toEqual(['relay_workspace']);
  expect((await rpc('tools/call', { name: 'relay_workspace', arguments: { workspace: 'other' } })).error.code).toBe(
    -32602,
  );
  const code = (await call()).split('\n').at(-1);
  if (!/^[0-9a-f]{64}$/.test(code)) throw new Error('No code');
  await button('AI assistant').click();
  await button('Connect agent').click();
  await page.getByLabel('Pairing code').fill(code);
  await button('Allow agent').click();
  await check(page.getByText('Agent connected', { exact: true })).toBeVisible();
  await button('Close').click();
  const first = await call();
  if (
    !first.includes('Local agent check') ||
    first.includes('Local operator') ||
    first.includes('joinLinks') ||
    first.includes(code)
  )
    throw new Error('Unexpected summary');
  console.log('Paired local MCP client and read a scoped summary');
  await open(page, 'Releases');
  await page.getByLabel('New release').fill('New local release');
  await button('Create release').click();
  await check(page.getByTestId('announce')).toContainText('Release created.');
  if (!(await call()).includes('New local release')) throw new Error('Stale data');
  console.log('Next tool call saw fresh workspace data');
  await button('AI assistant').click();
  await button('Disconnect').click();
  await check.poll(async () => (await call()).startsWith('Open your workspace')).toBe(true);
  console.log('Disconnected agent can no longer read');
  const nextCode = (await call()).split('\n').at(-1);
  if (!/^[0-9a-f]{64}$/.test(nextCode) || nextCode === code) throw new Error('Pairing code was not rotated');
  await page.getByLabel('Pairing code').fill(nextCode);
  await button('Allow agent').click();
  await check(page.getByText('Agent connected', { exact: true })).toBeVisible();
  if (!(await call()).includes('New local release')) throw new Error('Pairing did not resume');
  const peer = await context.newPage();
  await peer.goto('/app');
  await peer.getByRole('button', { name: 'Sign out', exact: true }).click();
  await peer.waitForURL('**/sign-in');
  await page.waitForURL(/\/sign-in\?next=/);
  const ended = await call();
  if (ended.includes('New local release') || ended.includes('Local agent check'))
    throw new Error('Session remained open');
  await check.poll(async () => (await call()).startsWith('Open your workspace')).toBe(true);
  console.log('Signing out in another tab stopped MCP reads');
} catch (error) {
  console.error(
    'Local bridge check failed',
    error.name,
    String(error.stack).match(/check-agent\.mjs:\d+:\d+/)?.[0] || '',
  );
  process.exitCode = 1;
} finally {
  helper.stdin.end();
  await browser.close();
}
