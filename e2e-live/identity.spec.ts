import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, signUp, uniqueEmail } from './helpers.ts';

const social = [
  { id: 'github', name: 'GitHub', url: 'https://github.com/login/oauth/authorize' },
  { id: 'google', name: 'Google', url: 'https://accounts.google.com/o/oauth2/v2/auth' },
  { id: 'linkedin', name: 'LinkedIn', url: 'https://www.linkedin.com/oauth/v2/authorization' },
];

async function enable(page: Page) {
  await page.route('**/auth/methods', route => route.fulfill({json:{data:{social, oauth: []}, error:null}}));
}

for (const provider of social.slice(1)) {
  test(provider.name + ' signs in without repository consent and keeps a pending invitation', async ({page}) => {
    await enable(page);
    await page.setViewportSize({width: 360, height: 740});
    await page.route('**/auth/sign-in/social', route => route.fulfill({ json: { data: {url:provider.url}, error:null } }));
    await page.route(provider.url, route => route.fulfill({body:'Consent'}));
    await page.goto('/sign-in?mode=sign-up&next=%2Fapp%23join');
    const origin = new URL(page.url()).origin;
    for (const {name} of social) await expect(page.getByRole('button', { name:'Continue with ' + name })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const start = page.waitForRequest('**/auth/sign-in/social');
    await page.getByRole('button', {name:'Continue with ' + provider.name}).click();
    expect((await start).postDataJSON()).toEqual({provider:provider.id,callbackURL:origin+'/app#join'});
    await page.waitForURL(provider.url);
  });
}

test('settings link a new sign-in method without relinking an existing one', async ({page}) => {
  await signUp(page, uniqueEmail('settings'));
  await enable(page);
  await page.route('**/auth/list-accounts', r => r.fulfill({json:{data:{accounts:[{providerId:'google'}]},error:null}}));
  const url = 'https://www.linkedin.com/oauth/v2/authorization';
  await page.route('**/auth/link-social', r => r.fulfill({json:{data:{url},error:null}}));
  await page.route(url, r => r.fulfill({body:'Consent'}));
  await page.goto('/app/settings?error=old#private');
  const callbackURL = new URL('/app/settings', page.url()).href;
  await expect(page.getByRole('button',{name:'Google · Linked'})).toBeDisabled();
  const start = page.waitForRequest('**/auth/link-social');
  await page.getByRole('button',{name:'LinkedIn · Link account'}).click();
  expect((await start).postDataJSON()).toEqual({provider:'linkedin',callbackURL});
  await page.waitForURL(url);
});

async function credentials(page: Page, email: string, password: string) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
}

for (const separate of [false, true]) {
  test('only after password authentication a GitHub-linked user can ' + (separate ? 'create a separate account' : 'continue to the invite'), async ({page}) => {
    const email = uniqueEmail('linked');
    await signUp(page,email);
    await page.getByRole('button',{name:'Sign out'}).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await enable(page);
    let checks = 0;
    await page.route('**/auth/list-accounts', route => {
      checks++;
      return route.fulfill({json:{data:{accounts:[{providerId:'credential'},{providerId:'github'}]},error:null}});
    });
    await page.goto('/sign-in?next=%2Fapp%23join');
    await credentials(page,email,'incorrect-password');
    await expect(page.getByText(/Used GitHub before/)).toBeVisible();
    expect(checks).toBe(0);
    await expect(page.getByText('Use your GitHub-linked account?')).toHaveCount(0);
    await credentials(page,email,PASSWORD);
    await expect(page.getByRole('heading',{name:'Use your GitHub-linked account?'})).toBeVisible();
    expect(checks).toBe(1);
    if (!separate) {
      await page.getByRole('button',{name:'Continue with linked account'}).click();
      await expect(page).toHaveURL(/\/app#join$/);
      await expect(page.getByLabel('Join link',{exact:true})).toBeVisible();
      return;
    }
    const create = page.getByRole('button',{name:'Create a separate account'});
    await page.route('**/auth/sign-out', route => route.fulfill({json:{error:{message:'Sign-out unavailable'}}}), {times:1});
    await create.click();
    await expect(page.getByText('Sign-out failed. Please retry.')).toBeVisible();
    await expect(page.getByRole('heading',{name:'Use your GitHub-linked account?'})).toBeVisible();
    await create.click();
    await expect(page.getByRole('heading',{name:'Create an account'})).toBeVisible();
    await expect(page.getByLabel('Email address')).toHaveValue('');
    await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
    expect(new URL(page.url()).searchParams.get('next')).toBe('/app#join');
    await page.reload();
    await expect(page.getByRole('heading',{name:'Create an account'})).toBeVisible();
    const other = uniqueEmail('other');
    await page.getByLabel('Email address').fill(other);
    await page.getByLabel('Password',{exact:true}).fill(PASSWORD);
    await page.getByRole('button',{name:'Create account',exact:true}).click();
    await page.getByRole('button',{name:'Skip tutorial'}).click();
    await expect(page.getByText(other)).toBeVisible();
    await expect(page.getByText(email)).toHaveCount(0);
  });
}

test('a reset request ignores ambiguous return destinations', async ({ page }) => {
  await page.goto('/sign-in?mode=forgot&next=%2Fjoin&next=%2Fapp%2Fsettings');
  await page.getByLabel('Email address').fill(uniqueEmail('return'));
  const request = page.waitForRequest('**/auth/request-password-reset');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  expect((await request).postDataJSON().redirectTo).toBe(new URL('/sign-in', page.url()).href);
});

test('reset preserves the invite and an expired token returns to the email request', async ({page}) => {
  await page.goto('/sign-in?next=%2Fapp%23join');
  await page.getByRole('button',{name:'Forgot your password?'}).click();
  const email = uniqueEmail('recovery');
  await page.getByLabel('Email address').fill(email);
  const request = page.waitForRequest('**/auth/request-password-reset');
  await page.getByRole('button',{name:'Send reset link'}).click();
  const back = new URL('/sign-in?next=%2Fapp%23join',page.url());
  expect((await request).postDataJSON()).toEqual({email,redirectTo:back.href});
  await expect(page.getByText(/Wait a minute before requesting/)).toBeVisible();
  back.searchParams.set('token','test-expired');
  await page.route('**/auth/reset-password',r=>r.fulfill({json:{data:null,error:{code:'INVALID_TOKEN',status:400}}}));
  await page.goto(back.href);
  await page.getByLabel('New password',{exact:true}).fill(PASSWORD);
  await page.getByRole('button',{name:'Change password'}).click();
  await expect(page.getByRole('button',{name:'Send reset link'})).toBeVisible();
  await expect(page.getByText('Request a new password reset link.')).toBeVisible();
  expect(page.url()).not.toContain('test-expired');
  expect(new URL(page.url()).searchParams.get('next')).toBe('/app#join');
});
