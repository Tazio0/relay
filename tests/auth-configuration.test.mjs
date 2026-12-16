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
    'GITHUB_LOGIN_CLIENT_ID=public-login','GITLAB_CLIENT_ID=public-project',
    'GITLAB_CLIENT_SECRET=private-test-value','RELAY_STATE_SECRET='+'x'.repeat(36),
  ].join('\n'));
  const config = run();
  assert.equal(config.status,0,config.stderr);
  const saved = readFileSync(file,'utf8');
  assert.match(saved,/public-login/);
  assert.match(saved,/public-project/);
  assert.doesNotMatch(saved,/private-test-value/);
  assert.equal(run().status,0);
  assert.equal(readFileSync(file,'utf8'),saved);
  assert.match(run('--check').stdout,/OPEN +GitHub sign-in/);
  mkdirSync(join(cwd,'.secrets'));
  const secrets = join(cwd,'.secrets','client_secrets.env');
  writeFileSync(secrets,'GITHUB_LOGIN_CLIENT_SECRET=local-test-value\nGITLAB_CLIENT_SECRET=private-test-value');
  const report = run('--check');
  assert.equal(report.status,1);
  assert.match(report.stdout,/PASS +GitHub sign-in/);
  assert.match(report.stdout,/PASS +GitLab sign-in/);
  assert.match(report.stdout,/PASS +GitLab repository access/);
  assert.match(report.stdout,/OPEN +GitHub repository access/);
  assert.doesNotMatch(report.stdout+report.stderr,/private-test-value|local-test-value|public-login/);
  writeFileSync(secrets,'GITLAB_CLIENT_SECRET=another-test-value');
  assert.match(run('--check').stdout,/backend and server secrets differ/);
  assert.equal(readFileSync(file,'utf8'),saved);
});
