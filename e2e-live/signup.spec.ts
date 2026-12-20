import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, uniqueEmail } from './helpers.ts';

async function fill(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
}

test('mobile signup validates the password, submits once and keeps the join destination', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/sign-in?next=%2Fapp%23join');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.reload();
  const create = page.getByRole('button', { name: 'Create account', exact: true });
  const email = uniqueEmail('mobile');
  let attempts = 0;
  page.on('request', r => { if (r.url().endsWith('/auth/sign-up/email')) attempts++; });
  for (const password of ['short', 'x'.repeat(129)]) {
    await fill(page, email, password);
    await create.click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('12 to 128');
    expect(attempts).toBe(0);
  }
  await fill(page, email, 'x'.repeat(12));
  await create.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Choose a different password');
  expect(attempts).toBe(0);
  await fill(page, email, 'twELve!_test');
  await page.getByLabel('Password', { exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page).toHaveURL(/\/app#join$/);
  await expect(page.getByLabel('Join link', { exact: true })).toBeVisible();
  expect(attempts).toBe(1);
});

test('duplicate signup returns to sign-in with the email and clears a revealed password', async ({ page }) => {
  const email = uniqueEmail('duplicate');
  await page.goto('/sign-in?mode=sign-up');
  await fill(page, email);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Create an account' }).click();
  await fill(page, email);
  await page.getByRole('button', { name: 'Show password' }).click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Sign in or reset your password');
  await expect(page.getByLabel('Email address')).toHaveValue(email);
  const password = page.getByLabel('Password', { exact: true });
  await expect(password).toHaveValue('');
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your workspaces' })).toBeVisible();
});

for (const verify of [false, true]) {
  test('no session after signup with verification ' + (verify ? 'required' : 'off'), async ({ page }) => {
    await page.route('**/auth/methods', route => route.fulfill({
      json: { data: { social: [], oauth: [], emailAndPassword: { requireEmailVerification: verify } }, error: null },
    }));
    await page.route('**/auth/sign-up/email', route => route.fulfill({ json: { data: {}, error: null } }));
    await page.goto('/sign-in?mode=sign-up&next=%2Fjoin');
    await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
    await expect(page.locator('.social')).toHaveCount(0);
    await fill(page, uniqueEmail('verify'));
    const request = page.waitForRequest('**/auth/sign-up/email');
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    const callback = (await request).postDataJSON().callbackURL;
    if (verify) {
      expect(callback).toBe(new URL('/sign-in?next=%2Fjoin', page.url()).href);
      await expect(page.getByRole('status')).toContainText('verification link');
    } else {
      expect(callback).toBeUndefined();
      await expect(page.getByRole('main').getByRole('alert')).toContainText('session could not be saved');
      await expect(page.getByText(/verification link/)).toHaveCount(0);
    }
  });
}

test('blocked cookies do not create a stranded account', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(document, 'cookie', { get: () => '', set: () => {} }));
  let submitted = false;
  page.on('request', r => { if (r.url().endsWith('/auth/sign-up/email')) submitted = true; });
  await page.goto('/sign-in?mode=sign-up');
  await fill(page, uniqueEmail('cookies'));
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Allow cookies');
  expect(submitted).toBe(false);
});

test('a failed social return keeps the join destination and hides provider details', async ({ page }) => {
  await page.goto('/app?error=private-diagnostic#join');
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Sign-in did not finish.');
  expect(new URL(page.url()).searchParams.get('next')).toBe('/app#join');
  expect(page.url()).not.toContain('private-diagnostic');
  await expect(page.getByText('private-diagnostic')).toHaveCount(0);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});

test('autofilled credentials work without typing and an unavailable GitHub login stays hidden', async ({ page }) => {
  const email = uniqueEmail('autofill');
  await page.goto('/sign-in?mode=sign-up');
  const form = page.getByRole('form', { name: 'Create an account' });
  await expect(form).toBeVisible();
  await expect(form.getByRole('button', { name: 'Continue with GitHub' })).toHaveCount(0);
  await form.evaluate((el, values) => {
    for (const [name, value] of Object.entries(values)) {
      const field = el.querySelector<HTMLInputElement>('input[name="' + name + '"]')!;
      field.value = value;
    }
  }, { email, password: PASSWORD });
  await form.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(page.getByText(email)).toBeVisible();
});
