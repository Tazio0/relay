import { expect, test } from '@playwright/test';
import { applyMigration, approveMappingPlan, goTo, graphNode, nav, openDemo, status } from './helpers.ts';

test.describe('Parcelroom journey', () => {
  test('the full story: done and proven, then needs checking, then ready again with fresh evidence', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openDemo(page);

    // 1. Before: five finished tasks, three current checks.
    let s = await status(page);
    expect(s.pill).toContain('Ready');
    expect(s.board).toContain('5/5');
    expect(s.checks).toContain('3/3');
    expect(s.review).toContain('0');

    // 2. Change: the migration renames orders.total_cents. The board does not change; readiness does.
    await applyMigration(page);
    s = await status(page);
    expect(s.board).toContain('5/5');
    expect(s.checks).toContain('0/3');
    expect(s.review).toContain('5');
    const result = page.locator('#overview-result');
    await expect(result).toContainText('The board still says 5 of 5 done.');
    await expect(result).toContainText('0 of 3 required checks are current');
    await expect(result).toContainText('5 resources need review: 4 confirmed, 1 inferred');
    await expect(page.getByRole('main')).not.toContainText(/\bfailed\b/i);

    // 3. Trace: seven starter nodes, one changed root, release path highlighted.
    await goTo(page, 'Dependency graph');
    const graph = page.getByTestId('graph-svg');
    await expect(graph.locator('[data-node]')).toHaveCount(7);
    await graphNode(page, 'Release v1.0').click();
    const detail = page.getByRole('main');
    await expect(detail).toContainText('It needs checking because of this path');
    await expect(detail).toContainText('Database schema');
    await expect(detail).toContainText('Orders API');
    await expect(detail).toContainText('Contract tests');
    await graphNode(page, 'API documentation').click();
    await expect(detail).toContainText(/inferred/i);
    await graphNode(page, 'Brand assets').click();
    await expect(detail).toContainText(/not affected|left out|excluded/i);

    // 4. Decide: three strategies with editable estimates; mapping is recommended when keeping both.
    await goTo(page, 'Recovery');
    for (const id of ['revert', 'mapping', 'contract']) await expect(page.locator(`[data-strategy="${id}"]`)).toBeVisible();
    await page.getByLabel('Keep the migration').check();
    await page.getByLabel('Keep the public contract').check();
    await expect(page.locator('[data-strategy="mapping"]')).toContainText('Recommended');
    await expect(page.locator('[data-strategy="revert"]')).toContainText('Not eligible');
    const estimate = page.getByLabel(/Estimate in minutes: Map it back in the backend Map the new field/);
    await estimate.fill('30');
    await estimate.blur();
    await expect(page.locator('[data-strategy="mapping"]')).toContainText(/Effort:.*(1 h|60|50|45|40|35|30)/);

    // 5. Act: approving creates ordered tasks. Finishing every task does not make the release ready.
    await page.getByRole('button', { name: /^Approve plan: Map it back in the backend/ }).click();
    await expect(page.getByRole('button', { name: 'Plan approved' })).toBeVisible();
    for (let i = 0; i < 12; i += 1) {
      const next = page.getByRole('button', { name: /^Mark done:/ }).first();
      if ((await next.count()) === 0) break;
      await next.click();
    }
    await expect(page.getByRole('button', { name: /^Mark done:/ })).toHaveCount(0);
    s = await status(page);
    expect(s.pill).toContain('Needs verification');
    expect(s.checks).toContain('0/3');

    // 5b. Only the explicit sample-fix action changes the candidate.
    await page.getByRole('button', { name: 'Load sample fix' }).first().click();
    await expect(nav(page, 'Releases')).toHaveAttribute('aria-current', 'page');
    s = await status(page);
    expect(s.checks).toContain('0/3');
    await expect(page.getByRole('main')).toContainText(/Not counted/i);

    // 6. Prove: contract suite, checkout smoke check, then the release lead. Progress 0 -> 1 -> 2 -> 3.
    const gates = page.getByTestId('gate-progress');
    await expect(gates).toContainText('0');
    const signOff = page.getByRole('button', { name: 'Sign off as Alice' }).first();
    await expect(signOff).toBeDisabled();
    await page.getByRole('button', { name: /Record passing run, .*[Cc]ontract/ }).click();
    expect((await status(page)).checks).toContain('1/3');
    await expect(signOff).toBeDisabled();
    await page.getByRole('button', { name: /Record passing run, .*[Ss]moke/ }).click();
    expect((await status(page)).checks).toContain('2/3');
    await expect(signOff).toBeEnabled();
    await signOff.click();
    s = await status(page);
    expect(s.checks).toContain('3/3');
    expect(s.pill).toContain('Ready');

    // 7. After: before and after, a plain-text handoff, evidence, and reset.
    await goTo(page, 'Overview');
    await page.getByRole('radio', { name: /Side by side/ }).click();
    await expect(page.getByRole('main')).toContainText(/Baseline:/);
    await goTo(page, 'Releases');
    await page.getByRole('button', { name: 'Copy release handoff' }).click();
    await expect(page.getByText('Copied the release handoff.')).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const shown = (await page.getByTestId('handoff').innerText()).replace(/\s+/g, ' ').trim();
    expect(copied.replace(/\s+/g, ' ').trim()).toBe(shown);
    expect(copied).toContain('Parcelroom');
    await page.getByRole('button', { name: 'Reset the sample' }).click();
    await expect(page.getByTestId('status-pill')).toContainText('Ready');
    expect((await status(page)).checks).toContain('3/3');
  });

  test('a failing run blocks the release until a newer attempt supersedes it', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await approveMappingPlan(page);
    await page.getByRole('button', { name: 'Load sample fix' }).first().click();
    await page.getByRole('button', { name: /Record failing run, .*[Cc]ontract/ }).click();
    await expect(page.getByTestId('status-pill')).toContainText('Blocked');
    await expect(page.getByRole('button', { name: 'Sign off as Alice' }).first()).toBeDisabled();
    await page.getByRole('button', { name: /Re-run: new attempt passes, .*[Cc]ontract/ }).click();
    await expect(page.getByTestId('status-pill')).not.toContainText('Blocked');
    expect((await status(page)).checks).toContain('1/3');
  });

  test('the old green runs on the previous revision are listed but not counted', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await goTo(page, 'Releases');
    await expect(page.getByRole('main')).toContainText(/Not counted/i);
    expect((await status(page)).checks).toContain('0/3');
    await expect(page.getByRole('button', { name: 'Sign off as Alice' }).first()).toBeDisabled();
  });

  test('changing brand assets leaves the release ready and says so plainly', async ({ page }) => {
    await openDemo(page);
    await page.getByRole('button', { name: 'Change the brand assets instead' }).click();
    const s = await status(page);
    expect(s.pill).toContain('Ready');
    expect(s.checks).toContain('3/3');
    expect(s.review).toContain('0');
    await expect(page.locator('#overview-result')).toContainText('No dependent found in the mapped scope');
  });

  test('a different start point is a hypothetical and never changes the real release', async ({ page }) => {
    await openDemo(page);
    await goTo(page, 'Dependency graph');
    await page.getByLabel('What if a different resource changed?').selectOption({ label: 'Orders API' });
    await expect(page.getByRole('main')).toContainText(/Hypothetical/i);
    await expect(page.getByRole('main')).toContainText(/4 resources would need checking/);
    expect((await status(page)).pill).toContain('Ready');
    await page.getByRole('button', { name: 'Clear hypothetical' }).click();
    await expect(page.getByRole('main')).not.toContainText(/Hypothetical/i);
  });

  test('confirming or rejecting the inferred documentation link changes what needs review', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await goTo(page, 'Dependency graph');
    await graphNode(page, 'API documentation').click();
    await page.getByRole('listitem').filter({ hasText: /inferred/i }).getByRole('button', { name: 'Inspect' }).click();
    await page.getByRole('button', { name: 'Reject relationship' }).click();
    await expect(page.getByTestId('status-review')).toContainText('4');
    await page.getByRole('button', { name: 'Undo decision' }).click();
    await expect(page.getByTestId('status-review')).toContainText('5');
    await page.getByRole('button', { name: 'Confirm relationship' }).click();
    await expect(page.getByTestId('status-review')).toContainText('5');
    await expect(page.getByRole('main')).toContainText(/confirmed/i);
  });

  test('the guide can be skipped and brought back', async ({ page }) => {
    await openDemo(page);
    await expect(page.getByRole('button', { name: 'Skip the guide' })).toBeVisible();
    await page.getByRole('button', { name: 'Skip the guide' }).click();
    await expect(page.getByRole('button', { name: 'Skip the guide' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show the guide' }).click();
    await expect(page.getByRole('button', { name: 'Skip the guide' })).toBeVisible();
  });

  test('progress survives a reload and reset clears it', async ({ page }) => {
    await openDemo(page);
    await applyMigration(page);
    await page.reload();
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await expect(page.getByTestId('status-pill')).toContainText('Needs verification');
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await expect(page.getByTestId('status-pill')).toContainText('Ready');
    await page.reload();
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await expect(page.getByTestId('status-pill')).toContainText('Ready');
  });

  test('corrupt saved progress is ignored instead of breaking the demo', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('relay.demo.progress', '{"v":1,"state":"nonsense"'));
    await page.goto('/demo');
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await expect(page.getByTestId('status-pill')).toContainText('Ready');
    await applyMigration(page);
  });

  test('blocked browser storage falls back to memory and says so', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
    });
    await page.goto('/demo');
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await applyMigration(page);
    await expect(page.locator('body')).toContainText(/lasts until you leave this page/);
  });

  test('the demo works without any network beyond its own origin', async ({ page, baseURL }) => {
    const foreign: string[] = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(baseURL ?? '') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      foreign.push(url);
      return route.abort();
    });
    await openDemo(page);
    await applyMigration(page);
    await goTo(page, 'Releases');
    expect(foreign).toEqual([]);
  });

  test('two browser contexts keep their own sample progress', async ({ browser, baseURL }) => {
    const a = await browser.newContext({ baseURL });
    const b = await browser.newContext({ baseURL });
    const pa = await a.newPage();
    const pb = await b.newPage();
    await openDemo(pa);
    await openDemo(pb);
    await applyMigration(pa);
    await pb.reload();
    await expect(pb.locator('[data-ready="true"]')).toBeAttached();
    await expect(pb.getByTestId('status-pill')).toContainText('Ready');
    await expect(pa.getByTestId('status-pill')).toContainText('Needs verification');
    await a.close();
    await b.close();
  });

  test('deep links open the matching section', async ({ page }) => {
    await page.goto('/demo#releases');
    await expect(page.locator('[data-ready="true"]')).toBeAttached();
    await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Releases/ })).toHaveAttribute('aria-current', 'page');
  });
});
