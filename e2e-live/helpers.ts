import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { goTo as gotoSection, nav as sectionNavigation } from '../e2e/helpers.ts';

export { graphNode, pageScrollsSideways } from '../e2e/helpers.ts';

const BRIDGE = `http://127.0.0.1:${process.env.BRIDGE_PORT ?? 3299}`;
const TEST_KEY = process.env.BRIDGE_TEST_KEY ?? 'e2e-live-test-key';
export const PASSWORD = 'correct horse battery staple';

let counter = 0;
export const uniqueEmail = (tag: string) => `${tag}-${Date.now().toString(36)}-${(counter += 1)}@example.test`;

/** Runs SQL as the database owner: stands in for trusted server code (the GitHub App handlers) that this run does not have. */
export async function seed(request: APIRequestContext, sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const res = await request.post(`${BRIDGE}/__test/sql`, { headers: { 'x-test-key': TEST_KEY }, data: { sql, params } });
  const body = (await res.json()) as { data: Record<string, unknown>[] | null; error: { message: string } | null };
  if (body.error) throw new Error(`seed failed: ${body.error.message}`);
  return body.data ?? [];
}

export async function signUp(page: Page, email: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your workspaces' })).toBeVisible();
}

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your workspaces' })).toBeVisible();
}

/** Creates a workspace from the workspaces screen and waits for it to open. Returns its id. */
export async function createWorkspace(page: Page, name: string, you: string): Promise<string> {
  const form = page.locator('form[aria-labelledby="create-h"]');
  await form.getByLabel('Workspace name').fill(name);
  await form.getByLabel('What should your team call you?').fill(you);
  await form.getByRole('button', { name: 'Create workspace' }).click();
  await page.waitForURL(/\/app\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('freshness')).toBeVisible();
  return /\/app\/([0-9a-f-]{36})/.exec(page.url())![1]!;
}

export const section = (page: Page, name: string) => sectionNavigation(page, name);
export const open = (page: Page, name: string) => gotoSection(page, name);

/** The last message announced to screen readers. */
export const announced = (page: Page) => page.getByTestId('announce');

export async function importManifest(page: Page, manifest: unknown): Promise<void> {
  await open(page, 'Repositories');
  await page.getByText('Add resources from a manifest', { exact: true }).click();
  await page.getByLabel('Manifest (JSON)').fill(JSON.stringify(manifest));
  await page.getByRole('button', { name: 'Check it' }).click();
  await page.getByRole('button', { name: /^Add \d+ resources and \d+ links$/ }).click();
  await expect(announced(page)).toContainText(/Added \d+ resources and \d+ links/);
}

export async function recordChange(page: Page, summary: string, labels: string[]): Promise<void> {
  await open(page, 'Impact');
  await page.getByLabel('What changed', { exact: true }).fill(summary);
  await page.getByLabel(/Which resources changed/).selectOption(labels.map((label) => ({ label })));
  await page.getByRole('button', { name: 'Record change' }).click();
  await expect(announced(page)).toContainText('Change recorded.');
}

/** Labels in the "need review" table, in the order shown. */
export async function affectedLabels(page: Page): Promise<string[]> {
  const rows = page.getByRole('table', { name: /need review/i }).locator('tbody th');
  return (await rows.allInnerTexts()).map((t) => t.trim());
}

const SHA = (c: string) => c.repeat(40);
export const SHA1 = SHA('a');
export const SHA2 = SHA('b');

export async function workspaceId(page: Page): Promise<string> {
  return /\/app\/([0-9a-f-]{36})/.exec(page.url())![1]!;
}

export async function userId(request: APIRequestContext, email: string): Promise<string> {
  const res = await request.get(`${BRIDGE}/__test/users`, { headers: { 'x-test-key': TEST_KEY } });
  const body = (await res.json()) as { data: Record<string, string> };
  const id = body.data[email.toLowerCase()];
  if (!id) throw new Error(`no such user ${email}`);
  return id;
}

/** A connected public repository with every source current, as the GitHub App's first read would leave it. */
export async function seedRepository(request: APIRequestContext, ws: string, by: string, fullName = 'parcelroom/orders', opts: { visibility?: 'public' | 'private'; providerId?: number; installation?: number } = {}): Promise<string> {
  const inst = await seed(request, `insert into public.provider_installations (workspace_id, external_installation_id, account_login, connected_by) values ($1, $2, $3, $4) returning id`, [ws, opts.installation ?? 4242, fullName.split('/')[0], by]);
  const repo = await seed(request, `insert into public.repositories (workspace_id, installation_id, provider_repo_id, full_name, visibility, default_branch, status, last_sync_at) values ($1, $2, $3, $4, $5, 'main', 'active', now()) returning id`, [ws, inst[0]!.id, opts.providerId ?? 9001, fullName, opts.visibility ?? 'public']);
  const id = String(repo[0]!.id);
  for (const kind of ['git', 'pull_requests', 'issues', 'checks', 'docs', 'releases', 'manifest']) {
    await seed(request, `insert into public.sources (workspace_id, repository_id, kind, state, last_success_at, scope_note) values ($1, $2, $3, 'current', now(), 'Read at connection') `, [ws, id, kind]);
  }
  return id;
}

/** Exercise the real service SQL mapping, not direct insertion of a green check. */
export async function seedCheck(request: APIRequestContext, ws: string, releaseName: string, gateKey: string, repositoryId: string, revision: string, outcome: 'success' | 'failure', run: string): Promise<void> {
  // The fixture has a single release and workflow gate. Assert that the RPC actually matched it.
  const rows = await seed(request, `select public.record_workflow_evidence($1,$2,'777','main',$3,$4,1,$5,now(),now()) as matched
    where exists(select 1 from public.releases r join public.release_gates g on r.id=g.release_id where r.workspace_id=$1 and r.name=$6 and g.key=$7)`,
    [ws, repositoryId, revision, run, outcome, releaseName, gateKey]);
  if (Number(rows[0]?.matched) !== 1) throw new Error('Test workflow did not match its configured release gate');
}
