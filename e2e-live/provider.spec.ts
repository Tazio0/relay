import { expect, test } from '@playwright/test';
import { createWorkspace, seed, signUp, uniqueEmail, userId } from './helpers.ts';

test('social login starts only for enabled providers and preserves the picker destination', async ({page}) => {
  await page.route('**/auth/methods',r => r.fulfill({json:{data:{social:[],oauth:[{id:'gitlab'}]},error:null}}));
  await page.route('**/auth/sign-in/social',r => r.fulfill({json:{data:{url:'https://gitlab.com/oauth/authorize'},error:null}}));
  await page.route('https://gitlab.com/oauth/authorize',r => r.fulfill({body:''}));
  await page.goto('/sign-in');
  await expect(page.getByRole('button',{name:'Continue with GitHub'})).toBeDisabled();
  const request = page.waitForRequest('**/auth/sign-in/social');
  const origin = new URL(page.url()).origin;
  await page.getByRole('button',{name:'Continue with GitLab'}).click();
  expect((await request).postDataJSON()).toEqual({provider:'gitlab',callbackURL:origin+'/app?pick=gitlab'});
  await page.waitForURL('https://gitlab.com/oauth/authorize');
});

test('a signed-in user can filter and choose a project while creating their first workspace', async ({page}) => {
  await signUp(page,uniqueEmail('picker'));
  await page.route('**/api/providers',r => r.fulfill({json:{github:true,gitlab:true}}));
  await page.route('**/api/providers/gitlab', r => r.fulfill({json:r.request().postDataJSON().action === 'list' ? {
    repos:[{id:43,name:'group/sub/infra',visibility:'private',branch:'trunk'},{id:77,name:'group/client',visibility:'public',branch:'main'}],
    more:false,
  } : {}}));
  await page.goto('/app?pick=gitlab');
  await expect(page.locator('.repo-list button')).toHaveCount(2);
  await page.getByRole('searchbox').fill('INFRA');
  await expect(page.locator('.repo-list button')).toHaveCount(1);
  await page.getByRole('button',{name:/group\/sub\/infra/}).click();
  const choice=page.locator('.picker-choice');
  await expect(choice.getByLabel('Workspace name')).toHaveValue('infra');
  await choice.getByLabel(/What should your team/).fill('Owner');
  const connect = page.waitForRequest('**/api/providers/gitlab');
  await choice.getByRole('button',{name:'Create workspace and connect'}).click();
  const payload = (await connect).postDataJSON();
  expect(payload).toMatchObject({action:'connect',id:43,workspace:expect.stringMatching(/^[0-9a-f-]{36}$/)});
  expect(payload).not.toHaveProperty('visibility');
  await page.waitForURL('**/app/'+payload.workspace+'?tab=repositories&added=gitlab');
});

test('a workspace callback restores the provider after the shell cleans the address',async ({page})=>{
  await signUp(page,uniqueEmail('return'));
  const id = await createWorkspace(page,'Return destination','Owner');
  await page.route('**/api/providers',r => r.fulfill({json:{github:true,gitlab:true}}));
  await page.route('**/api/providers/github',r => r.fulfill({json:{accounts:[{id:7,login:'project'}],installation:7,
    repos:[{id:12,name:'project/repo',branch:'main',visibility:'private'}],more:false}}));
  await page.goto('/app/'+id+'?tab=repositories&pick=github');
  await expect(page.getByRole('button',{name:'GitHub',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.repo-list')).toContainText('project/repo');
  await expect(page).toHaveURL(/#repositories$/);
});

test('signed-in users can add a login but cannot link a second identity for the same provider',async ({page})=>{
  await signUp(page,uniqueEmail('link-provider'));
  await page.route('**/auth/methods',r => r.fulfill({json:{data:{social:[{id:'github'}],oauth:[{id:'gitlab'}]},error:null}}));
  await page.route('**/auth/list-accounts',r => r.fulfill({json:{data:{accounts:[{providerId:'github'}]},error:null}}));
  await page.route('**/auth/link-social',r => r.fulfill({json:{data:{url:'https://gitlab.com/oauth/authorize'},error:null}}));
  await page.route('https://gitlab.com/oauth/authorize',r => r.fulfill({body:''}));
  await page.goto('/app/settings');
  await expect(page.getByRole('button',{name:'GitHub · Linked'})).toBeDisabled();
  await page.getByRole('button',{name:'GitLab · Link account'}).click();
  await page.waitForURL('https://gitlab.com/oauth/authorize');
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
  await page.route('**/api/providers',r => r.fulfill({json:{github:true,gitlab:true}}));
  await page.route('**/api/providers/gitlab',r => r.fulfill({json:{repos:[{id:7,name:'group/alpha',visibility:'private',branch:'main'}],more:false}}));
  await page.goto('/app?pick=gitlab');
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
  await expect(page.getByRole('button',{name:'Continue with GitLab'})).toBeDisabled();
  await expect(email).toHaveValue('returning@example.test');
});

test('retrying a linked account lookup keeps a linked identity disabled', async ({page}) => {
  await signUp(page,uniqueEmail('retry-link'));
  await page.route('**/auth/methods',r=>r.fulfill({json:{data:{social:[{id:'github'}],oauth:[]},error:null}}));
  let attempts = 0;
  await page.route('**/auth/list-accounts',r=>r.fulfill({json: ++attempts === 1
    ? {data:null,error:{message:'private upstream message'}}
    : {data:{accounts:[{providerId:'github'}]},error:null}}));
  await page.goto('/app/settings');
  await expect(page.getByText('Could not load sign-in methods.')).toBeVisible();
  await expect(page.getByRole('button',{name:'GitHub · Link account'})).toHaveCount(0);
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  await expect(page.getByRole('button',{name:'GitHub · Linked'})).toBeDisabled();
});
