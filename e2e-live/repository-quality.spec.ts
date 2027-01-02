import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { createWorkspace, signUp, uniqueEmail, seedRepository, userId, open, pageScrollsSideways } from './helpers.ts';
import { packages } from '../src/server/diagrams.ts';

const tree = {
  head: 'b'.repeat(40), limited: false,
  files: ['src/orders/checkout.ts', 'src/api/orders.ts', 'tests/contract.ts', 'README.md']
    .map(path => ({ path, sha: 'a'.repeat(40), size: 100 })),
};

test('a new connection opens a path-only diagram and local sections never request provider data', async ({page, request}) => {
  const email = uniqueEmail('first-map');
  await signUp(page, email);
  const owner = await userId(request, email);
  await createWorkspace(page, 'Engineering', 'Owner');
  await page.route('**/api/providers', r => r.fulfill({json:{github:true}}));
  await page.route('**/auth/get-session', async route => {
    const response = await route.fetch();
    const body = await response.json();
    Object.assign(body.data.session.user, {emailVerified:true, twoFactorEnabled:true});
    await route.fulfill({response, json:body});
  });
  const requested: string[] = [];
  await page.route('**/api/providers/github', async route => {
    const b = route.request().postDataJSON();
    if (b.action === 'list') return route.fulfill({json:{
      repos:[{id:9001,name:'group/infra',visibility:'public',branch:'main'}],
      installation:5, accounts:[{id:5,login:'group'}], more:false,
    }});
    if (b.action === 'connect') {
      const id = await seedRepository(request, b.workspace, owner, 'group/infra');
      return route.fulfill({json:{id,scan:'complete'}});
    }
    requested.push(b.section);
    return route.fulfill({json:{items:[], more:false, diagram:packages(tree, ''), folders:['src'], head:tree.head}});
  });
  await page.goto('/app?pick=github');
  await page.getByRole('button',{name:/group\/infra/}).click();
  const choice = page.locator('.picker-choice');
  const name = choice.getByLabel('Workspace name');
  if (await name.isVisible()) {
    await name.fill('Infra');
    await choice.getByLabel(/What should your team/).fill('Owner');
  }
  await choice.getByRole('button',{name:/connect/i}).click();
  await expect(page).toHaveURL(/#diagrams$/);
  await expect(page.locator('.diagram-scroll svg')).toContainText('checkout.ts');
  await expect(page.getByRole('button', {name:'UML classes'})).toBeDisabled();
  expect(requested).toEqual(['packages']);
  for (const section of ['Security', 'Documentation', 'Suggestions', 'Integrations']) {
    await open(page, section);
    await expect(page.locator('#section-heading')).toHaveCount(1);
    await expect(page.locator('.branch-inspector')).toHaveCount(0);
  }
  expect(requested).toEqual(['packages']);
});

test('package diagrams follow OLED, Light and both System palettes, including SVG downloads', async ({page,request}) => {
  const email = uniqueEmail('palettes');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'App', 'Owner');
  const repo = await seedRepository(request, ws, await userId(request,email));
  await page.route('**/api/providers/github', route => route.fulfill({
    json:{items:[],more:false,head:tree.head,diagram:packages(tree,''),folders:['src','tests']},
  }));
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.name));
  for (const [theme, scheme, width, bg] of [
    ['OLED','light',360,'#000000'], ['Light','dark',768,'#f7f6f2'],
    ['System','dark',1440,'#000000'], ['System','light',360,'#f7f6f2'],
  ] as const) {
    await page.setViewportSize({width, height:810});
    await page.emulateMedia({colorScheme:scheme});
    await page.evaluate(theme => localStorage.setItem('relay.appearance.v1',JSON.stringify({theme})),theme);
    await page.goto('/app/'+ws+'?tab=diagrams&inspect='+repo);
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    await expect(page.locator('.diagram-scroll svg')).toContainText('checkout.ts');
    expect(await pageScrollsSideways(page)).toBe(false);
    const issues = await new AxeBuilder({page}).include('.branch-inspector').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
    expect(issues.violations.map(v=>[v.id,v.nodes.map(n=>n.target)])).toEqual([]);
    const wait = page.waitForEvent('download');
    await page.getByRole('button',{name:'Download SVG'}).click();
    const exported = await readFile(await (await wait).path(),'utf8');
    expect(exported).toContain('fill="'+bg+'"');
    expect(exported).not.toMatch(/var\(--/);
    expect(exported).toContain('checkout.ts');
  }
  expect(errors).toEqual([]);
});

test('a bad invitation limit stays editable and does not consume a link', async ({page}) => {
  await signUp(page, uniqueEmail('invites'));
  await createWorkspace(page,'Engineering','Owner');
  await open(page,'Members');
  const uses = page.getByLabel(/People it can admit/);
  const create = page.getByRole('button',{name:'Create link',exact:true});
  for (const value of ['0','101','1.5','']) {
    await uses.fill(value);
    await expect(create).toBeDisabled();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('whole numbers');
  }
  await uses.fill('3');
  await create.click();
  await expect(page.getByLabel('Join link',{exact:true})).toBeVisible();
});

test('a malformed diagram hides the old drawing and offers a safe retry', async ({page, request}) => {
  const email = uniqueEmail('bad-drawing');
  await signUp(page, email);
  const ws = await createWorkspace(page, 'App', 'Owner');
  const repo = await seedRepository(request, ws, await userId(request, email));
  let attempt = 0;
  await page.route('**/api/providers/github', route => route.fulfill({ json: {
    items: [], more: false, head: tree.head,
    diagram: ++attempt === 2 ? {title: 'private details', note: '', nodes: [null], edges: []} : packages(tree, ''),
  }}));
  await page.goto('/app/'+ws+'?tab=diagrams&inspect='+repo);
  const graph = page.locator('.diagram-scroll svg');
  await expect(graph).toContainText('checkout.ts');
  await page.getByRole('button',{name:'Refresh diagram'}).click();
  const panel = page.locator('.branch-inspector');
  await expect(panel.getByRole('alert')).toContainText('Provider data unavailable');
  await expect(panel).not.toContainText('private details');
  await expect(graph).toHaveCount(0);
  await panel.getByRole('button', {name:'Retry'}).click();
  await expect(graph).toContainText('checkout.ts');
});
