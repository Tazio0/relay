import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
function checkCanary(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) checkCanary(path);
    else if (entry.isFile() && readFileSync(path).includes('RELAY_CI_SERVER_ONLY_')) {
      throw Error('A server-only environment variable reached the browser bundle.');
    }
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
} else throw Error('Expected staged, history or build.');
console.log('Credential scan passed (' + mode + ').');
