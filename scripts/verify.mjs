// One repeatable verification command: `npm run verify`.
// Runs every check in order, keeps going after a failure so one run shows everything, prints a table, and exits
// non-zero if anything failed. Flags: --skip-e2e (no browsers), --skip-live (no emulated-backend browser run),
// --amplify (package the production build for hosting), --report <file> (also write the table to a file).
//
// Prerequisites: Node 22.18+ (CI uses 24), `npm ci`, PostgreSQL 16 server binaries for the database tests
// (or set RELAY_TEST_DATABASE_URL), and Chromium for Playwright (`npx playwright install chromium`).
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const skipE2e = args.includes('--skip-e2e');
const skipLive = args.includes('--skip-live') || skipE2e;
const reportAt = args.includes('--report') ? args[args.indexOf('--report') + 1] : null;

const steps = [
  ['lint', ['run', 'lint']],
  ['typecheck', ['run', 'typecheck']],
  ['tests (domain, engine, GitHub, server, database, live)', ['test']],
  ['production build', ['run', args.includes('--amplify') ? 'build:amplify' : 'build']],
  ...(skipE2e ? [] : [['browser journeys on the production build', ['run', 'test:e2e']]]),
  ...(skipLive ? [] : [
    ['build for the emulated-backend run', ['run', 'build:e2e-live']],
    ['browser journeys against the emulated backend', ['run', 'test:e2e-live']],
  ]),
];

const rows = [];
for (const [name, npmArgs] of steps) {
  const t0 = Date.now();
  console.log(`\n=== ${name}: npm ${npmArgs.join(' ')}`);
  const env = { ...process.env };
  if (name === 'production build' && env.GITHUB_ACTIONS === 'true') {
    for (const key of ['GITHUB_LOGIN_CLIENT_SECRET', 'GOOGLE_LOGIN_CLIENT_SECRET', 'LINKEDIN_LOGIN_CLIENT_SECRET',
      'GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_PRIVATE_KEY', 'GITHUB_WEBHOOK_SECRET', 'RELAY_STATE_SECRET', 'RELAY_SYNC_TOKEN']) {
      env[key] = 'RELAY_CI_SERVER_ONLY_' + key;
    }
  }
  const r = spawnSync('npm', npmArgs, { env, stdio: 'inherit', shell: process.platform === 'win32' });
  rows.push({ name, ok: r.status === 0, seconds: Math.round((Date.now() - t0) / 1000) });
}

const width = Math.max(...rows.map((r) => r.name.length));
const table = ['', 'Verification summary', ...rows.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(width)}  ${String(r.seconds).padStart(4)} s`), ''].join('\n');
console.log(table);
if (reportAt) writeFileSync(reportAt, table);
process.exit(rows.every((r) => r.ok) ? 0 : 1);
