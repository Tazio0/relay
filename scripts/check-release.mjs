// Read-only deployment preflight. No sign-up, repository mutations or credentials.
import { URL } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { chromium } from '@playwright/test';

function check(ok, name) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name);
  if (!ok) process.exitCode = 1;
}

// A deployed route can answer 200 while ignoring the example query. Exercise it both ways.
async function checkWalkthrough(page, width) {
  const path = '/import?example=parcelroom';
  const rows = page.getByRole('table', { name: 'Resources that need review' }).locator('tbody tr');
  const score = page.getByRole('region', { name: 'Simulated checks' });
  const loaded = async () => {
    await page.locator('[data-ready="true"]').waitFor();
    return await rows.count() === 5 && await rows.filter({ hasText: 'Orders API' }).count() > 0 &&
      await score.getByText('Stale', { exact: true }).count() === 2;
  };
  const response = await page.goto(path);
  check(response?.ok() && await loaded(), 'Direct walkthrough shows five affected resources at ' + width + 'px');
  await page.goto('/');
  const link = page.getByRole('link', { name: 'Try without signing in' });
  if (await link.count() !== 1 || await link.getAttribute('href') !== path) {
    check(false, 'Walkthrough link on homepage at ' + width + 'px');
    return;
  }
  await link.click();
  await page.waitForURL(path);
  check(await loaded(), 'Walkthrough from home at ' + width + 'px');
  await page.getByRole('button', { name: 'Unmapped file' }).click();
  await page.getByText(/Impact is unknown/).waitFor();
  check(await rows.count() === 0 && await score.count() === 0, 'Unmapped path clears results at ' + width + 'px');
  await page.getByRole('link', { name: 'Start with an empty manifest' }).click();
  await page.waitForURL('/import');
  await page.locator('[data-ready="true"]').waitFor();
  check(await page.getByLabel('Manifest JSON').inputValue() === '' && await rows.count() === 0 &&
    await score.count() === 0, 'Ordinary import starts empty at ' + width + 'px');
}

async function run() {
  const target = new URL(process.argv[2]);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
  if ((target.protocol !== 'https:' && !(local && target.protocol === 'http:')) ||
      target.origin + '/' !== target.href || process.env.RELAY_E2E_FAKE_BACKEND) {
    throw new Error('Expected an HTTPS site origin or local server, without credentials or a path.');
  }
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  try {
    const request = (path) => browserContext.request.get(path, { maxRedirects: 0, timeout: 15000 });
    const browserContext = await browser.newContext({ baseURL: target.origin });
    const status = await request('/api/health');
    const health = status.ok() ? await status.json() : {};
    check(health.ok === true && /no-store/i.test(status.headers()['cache-control'] || ''), 'Uncached health response');
    check(status.headers()['x-relay-version'] === pkg.version, 'Deployed version matches ' + pkg.version);
    check(health.backend === true, 'Amplify configuration present');
    check(health.github === true, 'GitHub App configuration present');
    const flags = await request('/api/providers');
    const providers = flags.ok() ? await flags.json() : {};
    check(providers.github === true, 'GitHub repository permissions configured');
    check((await request('/demo')).status() === 404, 'Retired route unavailable');
    check(/no-store/i.test((await request('/app/settings')).headers()['cache-control'] || ''), 'Account pages excluded from caching');
    for (const width of [360, 1440]) {
      const page = await browserContext.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.name));
      page.setDefaultTimeout(15000);
      await page.setViewportSize({ width, height: 850 });
      try { await checkWalkthrough(page, width); }
      catch (error) { check(false, 'Walkthrough interaction at ' + width + 'px (' + error.name + ')'); }
      const home = await page.goto('/');
      check(home?.status() === 200 && new URL(page.url()).origin === target.origin, 'Home page at ' + width + 'px');
      const methods = width === 360 && health.backend === true
        ? page.waitForResponse(r => new URL(r.url()).pathname === '/auth/methods' && r.request().method() === 'GET')
          .then(r => r.ok() ? r.json() : null).catch(() => null)
        : null;
      await page.getByRole('link', { name: 'Create an account' }).click();
      if (methods) {
        const config = await methods;
        check(config?.emailAndPassword?.enabled === true && config.emailAndPassword.signUp === true, 'Email sign-up enabled');
        check(config?.emailAndPassword?.passwordReset === true, 'Password reset enabled');
        check(config?.twoFactor?.totp === true, 'Authenticator enrollment enabled');
      }
      if (health.backend === true) {
        await page.getByRole('button', { name: 'Create account', exact: true }).waitFor();
        const github = page.getByRole('button', { name: 'Continue with GitHub', disabled: false });
        const enabled = await github.waitFor({ state: 'visible' }).then(() => true, () => false);
        check(enabled, 'GitHub sign-in enabled at ' + width + 'px');
        check(await page.getByLabel('Email address').isVisible() && await page.getByLabel('Password', { exact: true }).isVisible(), 'Sign-up form at ' + width + 'px');
      } else {
        check(false, 'Sign-up requires backend configuration');
      }
      check(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth) && errors.length === 0,
        'No horizontal overflow or browser exceptions at ' + width + 'px');
      await page.close();
    }
    await browserContext.close();
  } finally {
    await browser.close();
  }
}

if (!process.argv[2]) {
  console.error('Usage: npm run release:check -- https://your-site');
  process.exitCode = 2;
} else {
  try { await run(); }
  catch (error) {
    console.error('FAIL  Deployment preflight could not finish (' + error.name + '). Check the origin, browser installation and server logs.');
    process.exitCode = 1;
  }
}
