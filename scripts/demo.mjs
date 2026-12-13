// Signed-out smoke test and optional timed capture of the actual Parcelroom UI.
import { URL } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { graphNode, nav, pageScrollsSideways } from '../e2e/helpers.ts';

const { values } = parseArgs({ options: {
  url: { type: 'string', default: 'http://localhost:3000' },
  record: { type: 'string' },
  screenshots: { type: 'string' },
} });
const origin = new URL(values.url);
if (origin.username || origin.password || origin.href !== origin.origin + '/' ||
    !(origin.protocol === 'https:' || (origin.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(origin.hostname)))) {
  throw new Error('Supply an HTTPS origin or local development origin.');
}
const baseURL = origin.origin;
const viewport = { width: 1536, height: 864 };
const launch = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const browser = await chromium.launch(launch ? { executablePath: launch } : {});
const errors = [];
try {
  const mobile = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
  for (const path of ['/', '/sign-in', '/demo']) {
    const response = await mobile.goto(path);
    expect(response?.ok()).toBeTruthy();
    expect(new URL(mobile.url()).origin).toBe(baseURL);
    await expect(mobile.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await pageScrollsSideways(mobile)).toBe(false);
    if (path === '/demo') await expect(mobile.locator('[data-ready="true"]')).toBeAttached();
  }
  await mobile.close();
  if (values.screenshots) await mkdir(values.screenshots, { recursive: true });
  const ctx = await browser.newContext({ baseURL, viewport,
    ...(values.record ? { recordVideo: { dir: values.record, size: viewport } } : {}) });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', err => errors.push(err.name));
  const still = async name => {
    if (values.screenshots) await page.screenshot({ path: join(values.screenshots, name + '.png') });
  };
  const button = name => page.getByRole('button', { name }).first();
  const checks = text => expect(page.getByTestId('status-checks')).toContainText(text);
  const start = Date.now();
  const at = async seconds => {
    if (values.record) await page.waitForTimeout(Math.max(0, seconds * 1000 + start - Date.now()));
  };
  const show = async (locator, seconds) => {
    await at(seconds);
    await locator.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await locator.hover();
  };
  const click = async (locator, seconds) => {
    await show(locator, seconds - 0.55);
    await at(seconds);
    await locator.click();
  };
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('What changed after we marked it done?');
  await still('landing');
  await click(page.getByRole('main').getByRole('link', { name: 'Try the demo' }), 6);
  await expect(page.locator('[data-ready="true"]')).toBeAttached();
  await checks('3/3');
  await expect(page.getByTestId('status-pill')).toContainText('Ready');
  await click(button('Apply sample migration'), 20);
  await checks('0/3');
  await expect(page.getByTestId('status-board')).toContainText('5/5');
  await expect(page.getByTestId('status-review')).toContainText('5');
  await show(page.locator('#overview-result'), 26);
  await still('migration');
  await click(button('Trace the impact'), 37);
  await click(graphNode(page, 'Release v1.0'), 43);
  await expect(page.getByRole('main')).toContainText('It needs checking because of this path');
  await show(page.getByTestId('graph-svg'), 44);
  await still('graph');
  await click(graphNode(page, 'API documentation'), 53);
  await click(graphNode(page, 'Brand assets'), 60);
  await click(nav(page, 'Recovery'), 66);
  for (const [label, seconds] of [['Keep the migration', 72], ['Keep the public contract', 76]]) {
    const field = page.getByLabel(label);
    await show(field, seconds);
    await field.check();
  }
  const mapping = page.locator('[data-strategy="mapping"]');
  await expect(mapping).toContainText('Recommended');
  await show(mapping, 80);
  await click(button(/^Approve plan: Map it back in the backend/), 88);
  await expect(button('Plan approved')).toBeVisible();
  await show(page.locator('#plan-heading'), 89);
  await still('recovery');
  for (let i = 0; i < 12 && await button(/^Mark done:/).count(); i++) {
    await click(button(/^Mark done:/), 95 + i * 3);
  }
  await expect(button(/^Mark done:/)).toHaveCount(0);
  await checks('0/3');
  await click(button('Load sample fix'), 109);
  await checks('0/3');
  const older = page.getByText(/Not counted/i).first();
  await show(older, 114);
  await still('earlier-proof');
  const signOff = button('Sign off as Alice');
  await expect(signOff).toBeDisabled();
  await click(button(/Record passing run, .*[Cc]ontract/), 126);
  await checks('1/3');
  await expect(signOff).toBeDisabled();
  await click(button(/Record passing run, .*[Ss]moke/), 134);
  await checks('2/3');
  await click(signOff, 143);
  await checks('3/3');
  await expect(page.getByTestId('status-pill')).toContainText('Ready');
  await show(page.locator('#guide-title'), 145);
  await still('ready');
  await show(button('Copy release handoff'), 152);
  await show(page.locator('#guide-title'), 156);
  await at(160);
  await ctx.close();
  if (values.record) console.log('Silent rehearsal saved to', await page.video().path());
  expect(errors).toEqual([]);
  console.log('PASS  signed-out pages, mobile layout, migration, dependency path, recovery and fresh evidence');
} finally {
  await browser.close();
}
