import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('local provider setup writes public IDs only and diagnoses login and consent separately', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-logins-'));
  t.after(() => rmSync(cwd, {recursive:true,force:true}));
  const file = join(cwd,'amplify.jsonc');
  const run = (...args) => spawnSync(process.execPath,[resolve('scripts/configure-auth.mjs'),...args],{
    cwd,encoding:'utf8',env:{},timeout:15000,
  });
  writeFileSync(file,'{"backend":{"auth":{"emailAndPassword":{"enabled":true}}}}');
  writeFileSync(join(cwd,'.env.local'),[
    'GITHUB_LOGIN_CLIENT_ID=public-login',
    'GITHUB_APP_CLIENT_SECRET=private-test-value','RELAY_STATE_SECRET='+'x'.repeat(36),
  ].join('\n'));
  const config = run();
  assert.equal(config.status,0,config.stderr);
  const saved = readFileSync(file,'utf8');
  assert.match(saved,/public-login/);
  assert.doesNotMatch(saved,/genericOAuth|private-test-value/);
  assert.equal(run().status,0);
  assert.equal(readFileSync(file,'utf8'),saved);
  assert.match(run('--check').stdout,/OPEN +GitHub sign-in/);
  mkdirSync(join(cwd,'.secrets'));
  const secrets = join(cwd,'.secrets','client_secrets.env');
  writeFileSync(secrets,'GITHUB_LOGIN_CLIENT_SECRET=local-test-value');
  const report = run('--check');
  assert.equal(report.status,1);
  assert.match(report.stdout,/PASS +GitHub sign-in/);
  assert.match(report.stdout,/OPEN +GitHub repository access/);
  assert.doesNotMatch(report.stdout+report.stderr,/private-test-value|local-test-value|public-login/);
  assert.equal(readFileSync(file,'utf8'),saved);
});

test('Google and LinkedIn can be configured independently without replacing GitHub or publishing secrets', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'relay-login-options-'));
  t.after(() => rmSync(cwd, {recursive:true,force:true}));
  const file = join(cwd,'amplify.jsonc');
  const run = (env, ...args) => spawnSync(process.execPath,[resolve('scripts/configure-auth.mjs'),...args],{
    cwd, encoding:'utf8', env, timeout:15000,
  });
  writeFileSync(file, '{"backend":{"auth":{"emailAndPassword":{"enabled":true}}}}');
  assert.equal(run({GITHUB_LOGIN_CLIENT_ID:'existing'}).status,0);
  const google = {GOOGLE_LOGIN_CLIENT_ID:'123.apps.googleusercontent.com', GOOGLE_LOGIN_CLIENT_SECRET:'not-for-the-browser'};
  assert.equal(run(google).status,0);
  assert.equal(run({LINKEDIN_LOGIN_CLIENT_ID:'linkedin-public'}).status,0);
  const saved = readFileSync(file,'utf8');
  const auth = JSON.parse(saved).backend.auth;
  assert.equal(auth.socialProviders.github.clientId,'existing');
  assert.equal(auth.socialProviders.google.clientId,google.GOOGLE_LOGIN_CLIENT_ID);
  assert.equal(auth.socialProviders.google.clientSecret,'${env:GOOGLE_LOGIN_CLIENT_SECRET}');
  assert.equal(auth.socialProviders.linkedin.clientSecret,'${env:LINKEDIN_LOGIN_CLIENT_SECRET}');
  assert.deepEqual(auth.account.accountLinking,{enabled:true});
  assert.doesNotMatch(saved,/not-for-the-browser/);
  const incomplete = run({},'--check');
  assert.match(incomplete.stdout,/OPEN +Google sign-in/);
  assert.match(incomplete.stdout,/OPEN +LinkedIn sign-in/);
  mkdirSync(join(cwd,'.secrets'));
  writeFileSync(join(cwd,'.secrets/client_secrets.env'),'GOOGLE_LOGIN_CLIENT_SECRET=private-test\nLINKEDIN_LOGIN_CLIENT_SECRET=another-private-test');
  const report = run({},'--check');
  assert.match(report.stdout,/PASS +Google sign-in/);
  assert.match(report.stdout,/PASS +LinkedIn sign-in/);
  assert.doesNotMatch(report.stdout+report.stderr,/private-test/);
  assert.notEqual(run({LINKEDIN_LOGIN_CLIENT_ID:'bad?id'}).status,0);
  assert.equal(readFileSync(file,'utf8'),saved);
});

test('Relay enables authenticator MFA and preserves it when registering Google sign-in', async t => {
  const ts = (await import('typescript')).default;
  const cwd = mkdtempSync(join(tmpdir(), 'relay-mfa-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, 'amplify.jsonc');
  writeFileSync(file, readFileSync('amplify.jsonc'));
  const result = spawnSync(process.execPath, [resolve('scripts/configure-auth.mjs')], {
    cwd, encoding: 'utf8', env: { GOOGLE_LOGIN_CLIENT_ID: 'test.apps.googleusercontent.com' }, timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  const { auth } = ts.parseConfigFileTextToJson(file, readFileSync(file, 'utf8')).config.backend;
  assert.equal(auth.socialProviders.google.clientId, 'test.apps.googleusercontent.com');
  assert.equal(auth.emailAndPassword.enabled, true);
  assert.equal(auth.plugins.twoFactor.enabled, true);
  assert.deepEqual(auth.session, { expiresIn: 30 * 86400, updateAge: 3600, freshAge: 900 });
  assert.equal(auth.rateLimit.enabled, true);
  assert.equal(auth.emailVerification.sendOnSignUp, true);
  assert.notEqual(auth.plugins.twoFactor.otp?.enabled, true);
});
