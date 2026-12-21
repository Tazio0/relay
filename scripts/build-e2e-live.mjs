import { spawnSync } from 'node:child_process';
import { fileURLToPath, URL } from 'node:url';

const next = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const result = spawnSync(process.execPath, [next, 'build'], {
  stdio: 'inherit',
  env: { ...process.env, RELAY_E2E_FAKE_BACKEND: '1', RELAY_DIST_DIR: '.next-live', AMPLIFY_BACKEND_URL: 'http://127.0.0.1:3299', AMPLIFY_BACKEND_PUBLISHABLE_KEY: ['e2e', 'live', 'publishable', 'key'].join('-') },
});
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
