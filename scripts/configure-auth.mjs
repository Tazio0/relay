// Configure provider IDs only. Amplify resolves the secret references at startup.
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const file = 'amplify.jsonc';
const source = readFileSync(file,'utf8');
const {config, error} = ts.parseConfigFileTextToJson(file,source);
if (error || !config?.backend?.auth?.emailAndPassword?.enabled) throw new Error('Check the Amplify auth configuration.');
const { GITHUB_LOGIN_CLIENT_ID: github, GITLAB_CLIENT_ID: gitlab } = process.env;
if (!github && !gitlab) throw new Error('Set GITHUB_LOGIN_CLIENT_ID or GITLAB_CLIENT_ID to the registered public client ID.');
for (const id of [github,gitlab]) if (id && !/^[a-zA-Z0-9._-]{4,256}$/.test(id)) throw new Error('Client ID has an unexpected format.');
const auth = config.backend.auth;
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
