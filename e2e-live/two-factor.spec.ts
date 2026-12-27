import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, signUp, uniqueEmail } from './helpers.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const methods = { data: { social: [], oauth: [], twoFactor: { totp: true, emailOtp: false } }, error: null };
const error = (code: string) => ({ data: null, error: { status: 401, code, message: 'private provider diagnostic' } });

async function password(page: Page, action: string) {
  await button(page, action).click();
  await page.getByLabel('Current password').fill(PASSWORD);
  await button(page, action).click();
}

test('setup needs a verified app code, shows backup codes once and supports replacing and disabling', async ({ page }) => {
  await signUp(page, uniqueEmail('setup-mfa'));
  await page.setViewportSize({ width: 360, height: 780 });
  const key = 'JBSWY3DPEHPK3PXP';
  let enabled = false;
  let session: unknown;
  await page.route('**/auth/methods', r => r.fulfill({ json: methods }));
  await page.route('**/auth/get-session', async route => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.session.user.twoFactorEnabled = enabled;
    session = body.data.session;
    await route.fulfill({ response, json: body });
  });
  await page.route('**/auth/two-factor/*', async route => {
    const body = route.request().postDataJSON();
    const reply = (data: unknown) => route.fulfill({ json: { data, error: null } });
    if (route.request().url().endsWith('/verify-totp')) {
      if (body.code !== '012345') return route.fulfill({ json: error('INVALID_CODE') });
      enabled = true;
      return reply({ session });
    }
    if (body.password !== PASSWORD) return route.fulfill({ json: error('INVALID_PASSWORD') });
    if (route.request().url().endsWith('/enable')) {
      expect(body.issuer).toBe('Relay');
      return reply({ totpURI: 'otpauth://totp/Relay:person?secret=' + key, backupCodes: ['first-code', 'second-code'] });
    }
    if (route.request().url().endsWith('/generate-backup-codes')) return reply({ backupCodes: ['replacement-code'] });
    expect(route.request().url()).toMatch(/\/disable$/);
    enabled = false;
    return reply({ status: true });
  });
  await page.goto('/app/settings');
  await button(page, 'Set up authenticator').click();
  await page.getByLabel('Current password').fill('wrong');
  await button(page, 'Set up authenticator').click();
  await expect(page.getByText('Check your current password and try again.')).toBeVisible();
  await expect(page.getByLabel('Current password')).toHaveValue('');
  await page.getByLabel('Current password').fill(PASSWORD);
  await button(page, 'Set up authenticator').click();
  await expect(page.getByRole('img', { name: 'Authenticator setup QR code' })).toBeVisible();
  await page.getByText('Enter a setup key instead').click();
  await expect(page.getByText(key)).toBeVisible();
  await page.getByLabel('Authenticator code').fill('000000');
  await button(page, 'Verify and turn on').click();
  await expect(page.getByText(/Try the latest code/)).toBeVisible();
  await expect(page.getByText('first-code')).toHaveCount(0);
  expect(enabled).toBe(false);
  await page.getByLabel('Authenticator code').fill('012345');
  await button(page, 'Verify and turn on').click();
  await expect(page.getByText('first-code')).toBeVisible();
  await expect(page.getByText(key)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const saved = await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage, document.cookie]));
  for (const value of [key, 'first-code', '012345', PASSWORD]) expect(saved).not.toContain(value);
  await button(page, 'I saved my codes').click();
  await expect(page.getByText('first-code')).toHaveCount(0);
  await expect(page.getByText('On for password sign-in')).toBeVisible();
  await page.reload();
  await password(page, 'Replace backup codes');
  await expect(page.getByText('replacement-code')).toBeVisible();
  await button(page, 'I saved my codes').click();
  await password(page, 'Turn off two-step verification');
  await expect(page.getByText('Off for password sign-in')).toBeVisible();
});

for (const backup of [false, true]) test('a pending ' + (backup ? 'backup' : 'authenticator') + ' challenge keeps the invitation private until verified', async ({ page }) => {
  const email = uniqueEmail('challenge');
  await signUp(page, email);
  await button(page, 'Sign out').click();
  await expect(page).toHaveURL(/\/sign-in$/);
  let lookups = 0;
  await page.route('**/auth/list-accounts', route => {
    lookups++;
    return route.fulfill({ json: { data: { accounts: [{ providerId: 'github' }] }, error: null } });
  });
  await page.route('**/auth/sign-in/email', r => r.fulfill({ json: {
    data: { session: null, twoFactorRedirect: true, twoFactorMethods: ['totp'] }, error: null,
  } }));
  await page.route('**/auth/two-factor/*', async route => {
    const body = route.request().postDataJSON();
    expect(body.trustDevice).toBe(false);
    expect(route.request().url()).toContain(backup ? 'verify-backup-code' : 'verify-totp');
    if (body.code !== (backup ? 'valid-backup' : '012345')) {
      return route.fulfill({ json: error(backup ? 'INVALID_BACKUP_CODE' : 'INVALID_CODE') });
    }
    // Start a real emulated session only when the test challenge is satisfied.
    const response = await route.fetch({
      url: new URL('/auth/sign-in/email', route.request().url()).href, postData: { email, password: PASSWORD },
    });
    const { data } = await response.json();
    await route.fulfill({ response, json: { data: { token: data.token, session: { user: data.user } }, error: null } });
  });
  await page.goto('/sign-in?next=%2Fapp%23join');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await button(page, 'Sign in').click();
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toHaveCount(0);
  if (backup) await button(page, 'Use a backup code').click();
  const field = page.getByLabel(backup ? 'Backup code' : 'Authenticator code', { exact: true });
  await field.fill(backup ? 'used-backup' : '000000');
  await button(page, 'Verify and sign in').click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(backup ? 'unused' : 'latest code');
  await expect(page.getByText('private provider diagnostic')).toHaveCount(0);
  expect(lookups).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('relay.fake.session'))).toBeNull();
  await field.fill(backup ? 'valid-backup' : '012345');
  await button(page, 'Verify and sign in').click();
  await expect(page.getByRole('heading', { name: 'Use your GitHub-linked account?' })).toBeVisible();
  expect(lookups).toBe(1);
  await button(page, 'Continue with linked account').click();
  await expect(page).toHaveURL(/\/app#join$/);
});

test('an expired second step returns to sign-in with the password cleared', async ({ page }) => {
  await page.route('**/auth/sign-in/email', r => r.fulfill({ json: {
    data: { twoFactorRedirect: true, twoFactorMethods: ['totp'] }, error: null,
  } }));
  await page.route('**/auth/two-factor/verify-totp', r => r.fulfill({ json: error('INVALID_TWO_FACTOR_COOKIE') }));
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(uniqueEmail('expired'));
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await button(page, 'Sign in').click();
  await page.getByLabel('Authenticator code').fill('012345');
  await button(page, 'Verify and sign in').click();
  await expect(page.getByText('Verification expired. Sign in again.')).toBeVisible();
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
});

test('social-only accounts get provider guidance and no unusable enrollment form', async ({ page }) => {
  await signUp(page, uniqueEmail('social-only'));
  await page.route('**/auth/methods', r => r.fulfill({ json: methods }));
  await page.route('**/auth/list-accounts', r => r.fulfill({ json: { data: { accounts: [{ providerId: 'github' }] }, error: null } }));
  await page.goto('/app/settings?setup=repository');
  await expect(page.getByText(/Use the reset link to create a Relay password/)).toBeVisible();
  await expect(button(page, 'Set up authenticator')).toHaveCount(0);
  const reset = page.waitForRequest('**/auth/request-password-reset');
  await button(page, 'Send reset link').click();
  expect((await reset).postDataJSON().redirectTo).toBe(new URL('/sign-in?next=%2Fapp%2Fsettings', page.url()).href);
  await expect(page.getByText(/a reset link is on its way/)).toBeVisible();
});

test('a backend without password reset delivery never reports a sent link', async ({ page }) => {
  let requests = 0;
  await page.route('**/auth/methods', route => route.fulfill({ json: {
    data: { social: [{ id: 'google' }], oauth: [], emailAndPassword: { passwordReset: false } }, error: null,
  } }));
  await page.route('**/auth/request-password-reset', route => {
    requests++;
    return route.fulfill({ json: { data: null, error: null } });
  });
  await page.goto('/sign-in');
  await expect(button(page, 'Continue with Google')).toBeVisible();
  await button(page, 'Forgot your password?').click();
  await page.getByLabel('Email address').fill('relay-test@gmail.com');
  await button(page, 'Send reset link').click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('Password reset emails are unavailable');
  expect(requests).toEqual(0);
});
