import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const binary = existsSync('.local/bin/gitleaks') ? '.local/bin/gitleaks' : 'gitleaks';
const flags = ['--ignore-gitleaks-allow', '--no-banner', '--redact=100', '--exit-code=42'];
function scan(args, input) {
  // Even a scanner error must not copy source lines, match values or reports to CI logs.
  const r = spawnSync(binary, [...args, ...flags], { input, stdio: ['pipe', 'ignore', 'ignore'] });
  if (r.status !== 0 && r.status !== 42) throw Error('Gitleaks could not run. Install Gitleaks 8.30.0 or run npm run security:install.');
  return r.status === 42;
}
function check(args) {
  if (scan(args)) throw Error('Possible credential detected. Inspect locally with Gitleaks --redact=100 and rotate any exposed secret.');
}
function checkFile(path, forbidden) {
  const bytes = readFileSync(path);
  if (bytes.includes('RELAY_CI_SERVER_ONLY_') || forbidden.some(value => bytes.includes(value))) {
    throw Error('A server-only value reached the build output.');
  }
}
function checkCanary(folder, forbidden = []) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) checkCanary(path, forbidden);
    else if (entry.isFile()) checkFile(path, forbidden);
  }
}

function manifest(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw Error('Missing or invalid Next.js build manifest.'); }
}

function checkAmplify() {
  const server = '.amplify/compute/default';
  const prerender = '.next/prerender-manifest.json';
  const actions = '.next/server/server-reference-manifest.json';
  const preview = manifest(join(server, prerender)).preview;
  const actionKey = manifest(join(server, actions)).encryptionKey;
  const previewKeys = [preview?.previewModeSigningKey, preview?.previewModeEncryptionKey];
  const keys = [...previewKeys, actionKey];
  if (keys.some(key => typeof key !== 'string' || key.length < 32)) throw Error('Unexpected Next.js key format.');
  checkCanary('.amplify/static', keys);
  checkFile('.amplify/deployment-manifest.json', keys);
  checkCanary('.amplify/compute');
  check(['dir', '.amplify/static']);
  check(['dir', '.amplify/deployment-manifest.json']);

  // Next generates fresh server keys on every build. Mask only those values in
  // their expected server files, leaving all other files and fields scannable.
  const dir = mkdtempSync(join(tmpdir(), 'relay-compute-'));
  try {
    cpSync('.amplify/compute', dir, { recursive: true });
    for (const [file, values] of [[prerender, previewKeys], [actions, [actionKey]], ['index.mjs', keys]]) {
      const path = join(dir, 'default', file);
      let source = readFileSync(path, 'utf8');
      for (const value of values) source = source.replaceAll(value, '[generated]');
      writeFileSync(path, source);
    }
    checkCanary(dir, keys);
    check(['dir', dir]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const mode = process.argv[2];
if (mode === 'staged' || mode === 'history') {
  // Also reject credential containers that are empty, binary, or use unknown formats.
  const files = spawnSync('git', ['ls-files', '--cached', '-z'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (files.status !== 0) throw Error('Could not inspect tracked filenames.');
  const sensitive = /(?:^|\/)(?:\.env(?:\.[^/]+)?|\.secrets\/.*|\.aws\/credentials|\.npmrc|credentials\.json|[^/]+\.(?:key|pem|pfx|p12|jks))$/i;
  if (files.stdout.split('\0').some(file => sensitive.test(file) && file !== '.env.example')) {
    throw Error('A credential file is tracked. Keep local credentials outside version control.');
  }
}
if (mode === 'staged') {
  check(['git', '--pre-commit', '--staged', '.']);
} else if (mode === 'history') {
  const shallow = spawnSync('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' });
  if (shallow.stdout.trim() !== 'false') throw Error('Full history is required.');
  const synthetic = 'const token = "ghp_' + 'abcdefghij'.repeat(3) + '123456";';
  if (!scan(['stdin'], synthetic)) throw Error('Scanner self-test failed.');
  check(['git', '--log-opts=--all --full-history', '.']);
  const dir = mkdtempSync(join(tmpdir(), 'relay-snapshot-'));
  try {
    const exportFiles = spawnSync('git', ['checkout-index', '--all', '--prefix=' + dir + '/']);
    if (exportFiles.status !== 0) throw Error('Could not prepare tracked files for scanning.');
    check(['dir', dir]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
} else if (mode === 'build') {
  for (const folder of ['public', '.next/static', '.next/server/app']) {
    checkCanary(folder);
    check(['dir', folder]);
  }
  if (process.argv.includes('--amplify')) checkAmplify();
} else throw Error('Expected staged, history or build.');
console.log('Credential scan passed (' + mode + ').');
