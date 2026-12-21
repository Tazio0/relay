import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const result = spawnSync(
  'npx',
  ['--no-install', '@aws-amplifygen3/adapter-nextjs', 'build'],
  { stdio: 'inherit', shell: process.platform === 'win32' },
);

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const proxy = '.amplify/compute/default/proxy-entrypoint.mjs';
let source = readFileSync(proxy, 'utf8');
source = source.replace(
  'serverEntry: "./server.js",\n  moduleSystem: "cjs",',
  'serverEntry: "./server.js",\n  moduleSystem: "esm",',
);
if (!source.includes('serverEntry: "./server.js",\n  moduleSystem: "esm",')) {
  throw new Error('Unexpected Amplify proxy format. Verify the Next.js server entrypoint before deploying.');
}
writeFileSync(proxy, source);
