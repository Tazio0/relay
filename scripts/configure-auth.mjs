// Configure provider IDs only. Amplify resolves the secret references at startup.
import { parseEnv } from 'node:util';
import { githubConfig } from '../src/server/config.ts';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const file = 'amplify.jsonc';
const source = readFileSync(file,'utf8');
const {config, error} = ts.parseConfigFileTextToJson(file,source);
if (error || !config?.backend?.auth?.emailAndPassword?.enabled) throw new Error('Check the Amplify auth configuration.');
// Parse text without executing or expanding any settings. Only public login IDs
// can be written to amplify.jsonc. Keep backend secrets out of process.env.
function local(path) {
  if (!existsSync(path)) return {};
  try { return parseEnv(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot read ' + path + '. Check its format and permissions.'); }
}
const env = { ...local('.env.local'), ...process.env };
const logins = Object.entries({ github: 'GitHub', google: 'Google', linkedin: 'LinkedIn' }).map(([key, name]) => {
  const prefix = key.toUpperCase() + '_LOGIN_CLIENT_';
  return { key, name, id: env[prefix + 'ID']?.trim(), secret: prefix + 'SECRET' };
});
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
  for (const {key, name, id, secret} of logins) {
    const registration = auth.socialProviders?.[key];
    if (key === 'github' || id || registration || secrets[secret]) login(name, id, registration, secret);
  }
  const gh = githubConfig(env);
  report('GitHub repository access', gh.configured ? [] : [...gh.missing,...gh.invalid]);
  console.log('Local settings only. Verify the live callbacks and repository grants separately.');
  process.exit(process.exitCode ?? 0);
}
const supplied = logins.filter(login => login.id);
if (!supplied.length) throw new Error('Set a public login client ID for GitHub, Google or LinkedIn.');
for (const {name, id} of supplied) {
  if (!/^[a-zA-Z0-9._-]{4,256}$/.test(id)) throw new Error(name + ' client ID has an unexpected format.');
}
// Let existing users add a login in Settings. Never mark an unverified provider as trusted.
auth.account ??= {};
auth.account.accountLinking ??= { enabled: true };
auth.socialProviders ??= {};
for (const {key, id, secret} of supplied) {
  auth.socialProviders[key] = { ...auth.socialProviders[key], clientId:id, clientSecret:'${env:' + secret + '}' };
}
// Keep comments and settings outside the auth object intact.
const ast = ts.parseJsonText(file,source);
const prop = (object, key) => object.properties.find(p => p.name.text === key).initializer;
const node = prop(prop(ast.statements[0].expression,'backend'),'auth');
const json = JSON.stringify(auth,null,2).replaceAll('\n','\n    ');
writeFileSync(file, source.slice(0,node.getStart(ast))+json+source.slice(node.end));
console.log('Updated Amplify sign-in methods. Configure the referenced backend secrets and restart or redeploy.');
