import pkg from '../package.json' with { type: 'json' };
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { pageScrollsSideways } from './helpers.ts';

// This deployment has no backend. The signed-in screens must say so plainly and must not show sample data
// in place of a person's own. (Behaviour with a backend is covered by the data-layer tests and, when
// credentials exist, tests/dataapi.)

const WS = '8f14e45f-ceea-4c7a-9a5b-2b1c1c2d3e4f';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.describe('signed-in screens without a backend', () => {
  for (const path of ['/app', '/app/settings', '/join', `/app/${WS}`, '/sign-in']) {
    test(`${path} explains a deployment outage without substituting example data`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(/sign-in is unavailable/i);
      await expect(page.getByRole('main')).toContainText(/missing its account connection/i);
      await expect(page.getByRole('main').getByRole('link', { name: /demo/i })).toHaveCount(0);
      await expect(page.locator('body')).not.toContainText(/parcelroom/i);
    });

    test(`${path} has no accessibility violations and does not scroll sideways`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 2).join(' | ')}`)).toEqual([]);
      expect(await pageScrollsSideways(page)).toBe(false);
    });
  }

  test('a workspace address that is not an id is a normal not-found page', async ({ page }) => {
    const res = await page.goto('/app/not-an-id');
    expect(res?.status()).toBe(404);
  });

  test('the join link token never reaches the server: it lives in the address fragment', async ({ page }) => {
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url()));
    await page.goto('/join#t=AbCdEfGhIjKlMnOp-_1234567890');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(requests.filter((u) => u.includes('AbCdEfGhIjKlMnOp'))).toEqual([]);
  });
});

test.describe('deployment status and headers', () => {
  test('health says what is configured and reveals no value', async ({ request }) => {
    const res = await request.get('/api/health');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toMatch(/no-store/);
    expect(res.headers()['content-security-policy']).toContain("default-src 'none'");
    const body = await res.json();
    expect(res.headers()['x-relay-version']).toBe(pkg.version);
    expect(Object.keys(body).sort()).toEqual(['backend', 'github', 'ok', 'scheduledSync']);
    for (const v of Object.values(body)) expect(typeof v).toBe('boolean');
  });

  test('pages send the security headers, and workspace pages are never cached', async ({ request }) => {
    const home = await request.get('/');
    const h = home.headers();
    expect(h['content-security-policy']).toMatch(/default-src 'self'/);
    expect(h['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBe('no-referrer');
    expect(h['x-powered-by']).toBeUndefined();
    const app = await request.get(`/app/${WS}`);
    expect(app.headers()['cache-control']).toMatch(/no-store/);
  });

  test('each document allows only its own boot scripts and is never cached', async ({ request, page }) => {
    const seen = new Set<string>();
    for (const path of ['/', '/sign-in', '/sign-in', '/join', '/app/settings']) {
      const response = await request.get(path);
      const headers = response.headers();
      expect(headers['cache-control']).toContain('no-store');
      const policy = headers['content-security-policy'] ?? '';
      const scripts = policy.split('; ').find(rule => rule.startsWith('script-src ')) ?? '';
      expect(scripts).not.toMatch(/unsafe-inline|unsafe-eval/);
      expect(policy).toContain("script-src-attr 'none'");
      const nonce = scripts.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce).toBeTruthy();
      expect(seen.has(nonce!)).toBe(false);
      seen.add(nonce!);
      const nonces = await page.evaluate(html => {
        const document = new DOMParser().parseFromString(html, 'text/html');
        return Array.from(document.scripts, script => script.nonce);
      }, await response.text());
      expect(nonces.length).toBeGreaterThan(1);
      for (const value of nonces) expect(value).toBe(nonce);
    }
  });

  test('the webhook refuses anything unsigned, and the connection start refuses a stranger', async ({ request }) => {
    const hook = await request.post('/api/github/webhook', { data: '{}', headers: { 'content-type': 'application/json' } });
    expect([400, 401, 403, 503]).toContain(hook.status());
    const start = await request.post('/api/github/start', { data: { workspaceId: WS, repository: 'a/b' } });
    expect([401, 403, 415, 503]).toContain(start.status());
    const sync = await request.post('/api/sync');
    expect([401, 403, 503]).toContain(sync.status());
  });
});

test('only GitHub is advertised and unrecognized providers have no callback or actions', async ({ request }) => {
  expect(await (await request.get('/api/providers')).json()).toEqual({ github: false });
  expect((await request.get('/api/providers/unsupported')).status()).toBe(404);
  expect((await request.post('/api/providers/unsupported', { data: { action: 'authorize' } })).status()).toBe(404);
});
