import { spawnSync } from 'node:child_process';

if (!process.env.RELAY_TEST_DATABASE_URL) {
  console.error('RELAY_TEST_DATABASE_URL is required; refusing to skip PostgreSQL tests.');
  process.exit(1);
}

const result = spawnSync(process.execPath, [
  '--test',
  '--test-concurrency=1',
  '--test-reporter=tap',
  'tests/db/*.test.ts',
], { encoding: 'utf8' });

process.stdout.write(result.stdout ?? '');
process.stderr.write(result.stderr ?? '');

if (result.error) {
  console.error(`Could not start PostgreSQL tests: ${result.error.message}`);
  process.exit(1);
}

const summary = Object.fromEntries(
  [...(result.stdout ?? '').matchAll(/^# (tests|pass|fail|cancelled|skipped) (\d+)$/gm)]
    .map(([, key, value]) => [key, Number(value)]),
);

if (result.status !== 0) process.exit(result.status ?? 1);
if (summary.tests === undefined || summary.tests === 0) {
  console.error('PostgreSQL test summary is missing or empty; refusing to treat it as a pass.');
  process.exit(1);
}
if (summary.skipped !== 0) {
  console.error(`PostgreSQL tests skipped: ${summary.skipped}; all required database tests must run.`);
  process.exit(1);
}
if (summary.fail !== 0 || summary.pass !== summary.tests) {
  console.error(`PostgreSQL test totals are inconsistent: ${summary.pass}/${summary.tests} passed, ${summary.fail} failed.`);
  process.exit(1);
}

console.log(`Required PostgreSQL tests passed: ${summary.pass}/${summary.tests}; skipped: 0.`);
