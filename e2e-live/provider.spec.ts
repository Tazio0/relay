import { expect, test } from '@playwright/test';
import { createWorkspace, seed, signUp, uniqueEmail, userId } from './helpers.ts';

test('social login starts only for enabled providers and preserves the picker destination', async ({page}) => {
  await page.route('**/auth/methods',r => r.fulfill({json:{data:{social:[{id:'github'}],oauth:[]},error:null}}));
  await page.route('**/auth/sign-in/social',r => r.fulfill({json:{data:{url:'https://github.com/login/oauth/authorize'},error:null}}));
  await page.route('https://github.com/login/oauth/authorize',r => r.fulfill({body:''}));
  await page.goto('/sign-in');
  const request = page.waitForRequest('**/auth/sign-in/social');
  const origin = new URL(page.url()).origin;
  await page.getByRole('button',{name:'Continue with GitHub'}).click();
  expect((await request).postDataJSON()).toEqual({provider:'github',callbackURL:origin+'/app?pick=github'});
  await page.waitForURL('https://github.com/login/oauth/authorize');
});

test('a signed-in user can filter and choose a project while creating their first workspace', async ({page}) => {
  await signUp(page,uniqueEmail('picker'));
  await page.route('**/api/providers',r => r.fulfill({json:{github:true}}));
  await page.route('**/api/providers/github', r => r.fulfill({json:r.request().postDataJSON().action === 'list' ? {
    repos:[{id:43,name:'group/infra',visibility:'private',branch:'trunk'},{id:77,name:'group/client',visibility:'public',branch:'main'}],
    installation:5, accounts:[{id:5,login:'group'}], more:false,
  } : {}}));
  let enrolled = false;
  await page.route('**/auth/get-session', async route => {
    const response = await route.fetch();
    const body = await response.json();
    Object.assign(body.data.session.user, { emailVerified: true, twoFactorEnabled: enrolled });
    await route.fulfill({ response, json: body });
  });
  await page.goto('/app?pick=github');
  await expect(page.locator('.repo-list button')).toHaveCount(2);
  await page.getByRole('searchbox').fill('INFRA');
  await expect(page.locator('.repo-list button')).toHaveCount(1);
  await page.getByRole('button',{name:/group\/infra/}).click();
  const choice=page.locator('.picker-choice');
  await expect(choice.getByLabel('Workspace name')).toHaveValue('infra');
  await choice.getByLabel(/What should your team/).fill('Owner');
  await expect(choice.getByRole('button',{name:'Create workspace and connect'})).toHaveCount(0);
  await expect(choice.getByRole('link')).toHaveAttribute('href', '/app/settings?setup=repository');
  enrolled = true;
  await choice.getByRole('button',{name:'Check verification status'}).click();
  await expect(choice.getByLabel('Workspace name')).toHaveValue('infra');
  const connect = page.waitForRequest('**/api/providers/github');
  await choice.getByRole('button',{name:'Create workspace and connect'}).click();
  const payload = (await connect).postDataJSON();
  expect(payload).toMatchObject({action:'connect',installation:5,id:43,workspace:expect.stringMatching(/^[0-9a-f-]{36}$/)});
  expect(payload).not.toHaveProperty('visibility');
  await page.waitForURL('**/app/'+payload.workspace+'?tab=repositories&added=github');
});

test('a workspace callback restores the provider after the shell cleans the address',async ({page})=>{
  await signUp(page,uniqueEmail('return'));
  const id = await createWorkspace(page,'Return destination','Owner');
  await page.route('**/api/providers',r => r.fulfill({json:{github:true}}));
  await page.route('**/api/providers/github',r => r.fulfill({json:{accounts:[{id:7,login:'project'}],installation:7,
    repos:[{id:12,name:'project/repo',branch:'main',visibility:'private'}],more:false}}));
  await page.goto('/app/'+id+'?tab=repositories&pick=github');
  await expect(page.getByRole('button',{name:'GitHub',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.repo-list')).toContainText('project/repo');
  await expect(page).toHaveURL(/#repositories$/);
});

test('signed-in users can add a login but cannot link a second identity for the same provider',async ({page})=>{
  await signUp(page,uniqueEmail('link-provider'));
  await page.route('**/auth/methods',r => r.fulfill({json:{data:{social:[{id:'github'}],oauth:[]},error:null}}));
  let linked = true;
  await page.route('**/auth/list-accounts',r => r.fulfill({json:{data:{accounts:linked ? [{providerId:'github'}] : []},error:null}}));
  await page.route('**/auth/link-social',r => r.fulfill({json:{data:{url:'https://github.com/login/oauth/authorize'},error:null}}));
  await page.route('https://github.com/login/oauth/authorize',r => r.fulfill({body:''}));
  await page.goto('/app/settings');
  await expect(page.getByRole('button',{name:'GitHub · Linked'})).toBeDisabled();
  linked = false;
  await page.reload();
  await page.getByRole('button',{name:'GitHub · Link account'}).click();
  await page.waitForURL('https://github.com/login/oauth/authorize');
});

test('only workspaces with delegated repository permission appear as destinations',async ({page,request})=>{
  const email = uniqueEmail('picker-lead');
  await signUp(page,email);
  await createWorkspace(page,'Owned workspace','Owner');
  const uid = await userId(request,email);
  for (const [name,allowed] of [['Restricted workspace',false],['Delegated workspace',true]] as const) {
    const [workspace] = await seed(request,"insert into public.workspaces (name,created_by) values ($1,'other-owner') returning id",[name]);
    await seed(request,"insert into public.memberships(workspace_id,user_id,display_name,role,can_connect_repos) values ($1,$2,'Editor','lead',$3)",[workspace!.id,uid,allowed]);
  }
  await page.route('**/api/providers',r => r.fulfill({json:{github:true}}));
  await page.route('**/api/providers/github',r => r.fulfill({json:{repos:[{id:7,name:'group/alpha',visibility:'private',branch:'main'}],more:false}}));
  await page.goto('/app?pick=github');
  await expect(page.getByRole('link',{name:'Restricted workspace'})).toBeVisible();
  await page.locator('.repo-list button').click();
  const choice = page.locator('.picker-choice select');
  await expect(choice).toContainText('Owned workspace');
  await expect(choice).toContainText('Delegated workspace');
  await expect(choice).not.toContainText('Restricted workspace');
});

test('a temporary methods failure can be retried without losing the email or starting a grant', async ({ page }) => {
  let attempts = 0;
  await page.route('**/auth/methods', route => route.fulfill({ json: ++attempts === 1
    ? {data:null,error:{message:'private upstream message'}}
    : {data:{social:[{id:'github'}],oauth:[]},error:null} }));
  await page.goto('/sign-in');
  await expect(page.getByText('Could not load sign-in methods.')).toBeVisible();
  await expect(page.getByText(/unavailable on this server|private upstream message/)).toHaveCount(0);
  const email = page.getByLabel('Email address');
  await email.fill('returning@example.test');
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  await expect(page.getByRole('button',{name:'Continue with GitHub'})).toBeEnabled();
  await expect(email).toHaveValue('returning@example.test');
});

test('retrying a linked account lookup keeps a linked identity disabled', async ({page}) => {
  await signUp(page,uniqueEmail('retry-link'));
  await page.route('**/auth/methods',r=>r.fulfill({json:{data:{social:[{id:'github'}],oauth:[]},error:null}}));
  let attempts = 0;
  await page.route('**/auth/list-accounts',r=>r.fulfill({json: ++attempts === 1
    ? {data:{accounts:[]},error:{message:'private upstream message'}}
    : {data:{accounts:[{providerId:'github'}]},error:null}}));
  await page.goto('/app/settings');
  await expect(page.getByText('Could not load sign-in methods.')).toBeVisible();
  await expect(page.getByRole('button',{name:'GitHub · Link account'})).toHaveCount(0);
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  await expect(page.getByRole('button',{name:'GitHub · Linked'})).toBeDisabled();
});

test('a malformed workspace ID keeps the picker editable and retry reuses a valid workspace', async ({page}) => {
  await signUp(page,uniqueEmail('picker-retry'));
  await page.route('**/api/providers',r => r.fulfill({json:{github:true}}));
  await page.route('**/auth/get-session', async route => {
    const response = await route.fetch();
    const body = await response.json();
    Object.assign(body.data.session.user, {emailVerified:true,twoFactorEnabled:true});
    await route.fulfill({response,json:body});
  });
  let creates = 0;
  await page.route('**/data', async r => {
    if (r.request().postDataJSON()?.fn === 'create_workspace' && ++creates === 1) {
      return r.fulfill({json:{data:'bad',error:null}});
    }
    await r.continue();
  });
  const destinations: string[] = [];
  await page.route('**/api/providers/github', async r => {
    const body = r.request().postDataJSON();
    if (body.action === 'list') return r.fulfill({json:{
      repos:[{id:43,name:'group/infra',visibility:'private',branch:'trunk'}],more:false,
    }});
    destinations.push(body.workspace);
    if (destinations.length === 1) return r.fulfill({status:503,json:{error:'read-failed'}});
    if (destinations.length === 2) return r.fulfill({status:409,json:{error:'selection-changed'}});
    await r.fulfill({json:{}});
  });
  await page.goto('/app?pick=github');
  await page.locator('.repo-list button').click();
  const choice=page.locator('.picker-choice');
  await choice.getByLabel(/What should your team/).fill('Owner');
  const create=choice.getByRole('button',{name:'Create workspace and connect'});
  await create.click();
  const retry=page.locator('.picker').getByRole('button',{name:'Try again'});
  await expect(retry).toBeVisible();
  await expect(choice.getByLabel('Workspace name')).toHaveValue('infra');
  await expect(choice.getByLabel(/What should your team/)).toHaveValue('Owner');
  expect(destinations).toEqual([]);
  await retry.click();
  await expect(choice.getByRole('button',{name:'Connect repository'})).toBeEnabled();
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByText(/The repository list changed/)).toBeVisible();
  await expect(choice).toHaveCount(0);
  await retry.click();
  await page.locator('.repo-list button').click();
  await choice.getByRole('button',{name:'Connect repository'}).click();
  await expect(page).toHaveURL(/\/app\/[0-9a-f-]{36}\?tab=repositories&added=github/);
  expect(creates).toBe(2);
  expect(destinations).toEqual([expect.stringMatching(/^[0-9a-f-]{36}$/),destinations[0],destinations[0]]);
});

test('a broken provider listing can be retried and filters clear the selected repository', async ({page}) => {
  await signUp(page,uniqueEmail('picker-list'));
  await page.route('**/api/providers',r=>r.fulfill({json:{github:true}}));
  let calls=0;
  await page.route('**/api/providers/github',r=>r.fulfill({json:++calls===1 ? {} : {
    repos:[{id:43,name:'group/infra',visibility:'private',branch:'trunk'}],more:false,
  }}));
  await page.goto('/app?pick=github');
  const picker=page.locator('.picker');
  await picker.getByRole('button',{name:'Try again'}).click();
  const repo=picker.locator('.repo-list button');
  await repo.click();
  await expect(picker.locator('.picker-choice')).toBeVisible();
  await picker.getByRole('searchbox').fill('client');
  await expect(picker.locator('.picker-choice')).toHaveCount(0);
  await picker.getByRole('searchbox').clear();
  await repo.click();
  await picker.getByLabel('Visibility').selectOption('public');
  await expect(picker.locator('.picker-choice')).toHaveCount(0);
  expect(calls).toBe(2);
});

test('repository verification shows pending and remaining steps, then recovers from an unavailable session', async ({page}) => {
  await signUp(page, uniqueEmail('check-setup'));
  await page.route('**/api/providers', r => r.fulfill({json:{github:true}}));
  await page.route('**/api/providers/github', r => r.fulfill({json:{
    repos:[{id:77,name:'group/client',visibility:'public',branch:'main'}],more:false,
  }}));
  const flags = { emailVerified:false, twoFactorEnabled:false };
  let hold = false;
  let offline = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/auth/get-session', async route => {
    if (hold) await pending;
    if (offline) return route.abort('failed');
    const response = await route.fetch();
    const body = await response.json();
    Object.assign(body.data.session.user, flags);
    await route.fulfill({response,json:body});
  });
  await page.goto('/app?pick=github');
  await page.locator('.repo-list button').click();
  const choice = page.locator('.picker-choice');
  const check = choice.getByRole('button',{name:'Check verification status'});
  const connect = choice.getByRole('button',{name:'Create workspace and connect'});
  await choice.getByLabel(/What should your team/).fill('Owner');
  await expect(choice).toContainText('Verify your email in Relay, then set up an authenticator');
  hold = true;
  try {
    await check.click();
    await expect(check).toBeDisabled({timeout:3000});
    await expect(choice.getByRole('status')).toHaveText('Checking verification status…');
  } finally {
    hold = false;
    release();
  }
  await expect(check).toBeEnabled();
  await expect(choice.getByRole('status')).toContainText('Setup is still incomplete');
  flags.twoFactorEnabled = true;
  await check.click();
  await expect(choice).toContainText('Verify your email in Relay before connecting a repository.');
  await expect(choice).not.toContainText('set up an authenticator');
  await expect(connect).toHaveCount(0);
  flags.emailVerified = true;
  flags.twoFactorEnabled = false;
  await check.click();
  await expect(choice).toContainText('requires an authenticator in Relay');
  await expect(connect).toHaveCount(0);
  flags.twoFactorEnabled = true;
  await check.click();
  await expect(connect).toBeEnabled();
  await expect(choice.getByLabel(/What should your team/)).toHaveValue('Owner');
  flags.emailVerified = false;
  await page.goto('/app/settings?setup=repository');
  await expect(page.getByText(/Choose “Send verification email”/)).toBeVisible();
  await expect(page.getByRole('button',{name:'Send verification email'})).toBeEnabled();
  await expect(page.getByText(/After saving your backup codes/)).toHaveCount(0);
  await expect(page.getByText('Verify your email before managing access.')).toBeVisible();
  await page.goto('/app?pick=github');
  await page.locator('.repo-list button').click();
  offline = true;
  await check.click();
  await expect(page.getByText(/Could not check your session/)).toBeVisible();
  offline = false;
  await page.getByRole('button',{name:'Try again'}).click();
  await expect(page.locator('.repo-list button')).toBeVisible();
});

test('a slow GitHub return stays on sign-in and a failed exchange offers recovery', async ({ page }) => {
  let reads = 0;
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/auth/get-session', async route => {
    reads++;
    await pending;
    await route.fulfill({ json: { data: { session: null }, error: null } });
  });
  const request = page.waitForRequest('**/auth/get-session');
  await page.goto('/?amplifygen3_resume=mock-return');
  await request;
  try {
    await expect(page.getByRole('status')).toHaveText('Finishing sign-in…');
    await expect(page.locator('.home')).toHaveCount(0);
  } finally {
    finish();
  }
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Sign-in did not finish.');
  await expect(page.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/sign-in');
  await expect(page.locator('.home')).toHaveCount(0);
  expect(reads).toBe(1);
});
