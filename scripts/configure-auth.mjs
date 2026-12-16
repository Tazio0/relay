// Configure provider IDs only. Amplify resolves the secret references at startup.
import { parseEnv } from 'node:util';
import { githubConfig } from '../src/server/config.ts';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const file = 'amplify.jsonc';
const source = readFileSync(file,'utf8');
const {config, error} = ts.parseConfigFileTextToJson(file,source);
if (error || !config?.backend?.auth?.emailAndPassword?.enabled) throw new Error('Check the Amplify auth configuration.');
// Parse text without executing or expanding any settings. Only the two public IDs
// can be written to amplify.jsonc. Keep backend secrets out of process.env.
function local(path) {
  if (!existsSync(path)) return {};
  try { return parseEnv(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot read ' + path + '. Check its format and permissions.'); }
}
const env = { ...local('.env.local'), ...process.env };
const { GITHUB_LOGIN_CLIENT_ID: github, GITLAB_CLIENT_ID: gitlab } = env;
const auth = config.backend.auth;
if (process.argv.length > 2) {
  if (process.argv.length !== 3 || process.argv[2] !== '--check') throw new Error('Expected --check or no arguments.');
  const secrets = local('.secrets/client_secrets.env');
  function report(area, issues) {
    console.log((issues.length ? 'OPEN  ' : 'PASS  ') + area + (issues.length ? ' · ' + issues.join(', ') : ''));
    if (issues.length) process.exitCode = 1;
  }
  function login(provider, id, registration, key) {
    const issues = [];
    if (!registration?.clientId || (id && id !== registration.clientId) ||
        registration.clientSecret !== '${env:' + key + '}') issues.push('register the public ID and run npm run auth:configure');
    if (!secrets[key]?.trim()) issues.push('missing backend ' + key);
    report(provider + ' sign-in', issues);
  }
  login('GitHub', github, auth.socialProviders?.github, 'GITHUB_LOGIN_CLIENT_SECRET');
  login('GitLab', gitlab, auth.plugins?.genericOAuth?.providers?.find(p => p.providerId === 'gitlab'), 'GITLAB_CLIENT_SECRET');
  const gh = githubConfig(env);
  const gitlabIssues = ['GITLAB_CLIENT_ID','GITLAB_CLIENT_SECRET'].filter(key => !env[key]?.trim());
  if ((env.RELAY_STATE_SECRET?.trim().length ?? 0) < 32) gitlabIssues.push('RELAY_STATE_SECRET');
  if (secrets.GITLAB_CLIENT_SECRET && secrets.GITLAB_CLIENT_SECRET !== env.GITLAB_CLIENT_SECRET)
    gitlabIssues.push('backend and server secrets differ');
  report('GitHub repository access', gh.configured ? [] : [...gh.missing,...gh.invalid]);
  report('GitLab repository access', gitlabIssues);
  console.log('Local settings only. Verify the live callbacks and repository grants separately.');
  process.exit(process.exitCode ?? 0);
}
if (!github && !gitlab) throw new Error('Set GITHUB_LOGIN_CLIENT_ID or GITLAB_CLIENT_ID to the registered public client ID.');
for (const id of [github,gitlab]) if (id && !/^[a-zA-Z0-9._-]{4,256}$/.test(id)) throw new Error('Client ID has an unexpected format.');
// Let existing users add a login in Settings. Never mark an unverified provider as trusted.
auth.account ??= {};
auth.account.accountLinking ??= { enabled: true };
if (github) {
  auth.socialProviders ??= {};
  auth.socialProviders.github = { clientId:github, clientSecret:'${env:GITHUB_LOGIN_CLIENT_SECRET}' };
}
if (gitlab) {
  auth.plugins ??= {};
  auth.plugins.genericOAuth ??= { providers:[] };
  const rest = auth.plugins.genericOAuth.providers.filter(p=>p.providerId!=='gitlab');
  auth.plugins.genericOAuth.providers = [...rest, {
    providerId:'gitlab', clientId:gitlab, clientSecret:'${env:GITLAB_CLIENT_SECRET}',
    discoveryUrl:'https://gitlab.com/.well-known/openid-configuration', scopes:['openid','email','profile'],
  }];
}
// Keep comments and settings outside the auth object intact.
const ast = ts.parseJsonText(file,source);
const prop = (object, key) => object.properties.find(p => p.name.text === key).initializer;
const node = prop(prop(ast.statements[0].expression,'backend'),'auth');
const json = JSON.stringify(auth,null,2).replaceAll('\n','\n    ');
writeFileSync(file, source.slice(0,node.getStart(ast))+json+source.slice(node.end));
console.log('Updated Amplify sign-in methods. Configure the referenced backend secrets and restart or redeploy.');
