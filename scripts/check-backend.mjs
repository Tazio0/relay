// Exercise the real SDK with a dedicated, existing preview user. No workspace writes.
// Suppress raw provider errors, which can contain account data.
import { URL } from 'node:url';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { createLiveApi } from '../src/live/api.ts';

const env = process.env;
const required = ['AMPLIFY_BACKEND_URL', 'AMPLIFY_BACKEND_PUBLISHABLE_KEY', 'RELAY_SMOKE_ORIGIN',
  'RELAY_SMOKE_EMAIL', 'RELAY_SMOKE_PASSWORD', 'RELAY_SMOKE_WORKSPACE', 'RELAY_SMOKE_ROLE'];
const missing = required.filter(k => !env[k]);
const requireResult = (ok, label) => {
  if (!ok) throw new Error(label);
  console.log('PASS ' + label);
};
async function check() {
  const url = new URL(env.AMPLIFY_BACKEND_URL);
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  requireResult(secure && url.origin === env.RELAY_SMOKE_ORIGIN && !url.username && !url.password &&
    !url.search && !url.hash && !env.RELAY_E2E_FAKE_BACKEND, 'Explicitly selected backend origin');
  const sdk = createClient(url.href.replace(/\/$/, ''), env.AMPLIFY_BACKEND_PUBLISHABLE_KEY, { auth: { sessionStore: 'memory' } });
  const ws = env.RELAY_SMOKE_WORKSPACE;
  const api = createLiveApi(sdk);
  const anonymous = await sdk.from('workspaces').select('id').eq('id', ws);
  requireResult(anonymous.error?.code === '42501' || (!anonymous.error && anonymous.data?.length === 0),
    'Anonymous session cannot read the selected workspace');
  const auth = await sdk.auth.signIn.email({ email: env.RELAY_SMOKE_EMAIL, password: env.RELAY_SMOKE_PASSWORD });
  requireResult(!auth.error, 'Sign in with the preview account');
  try {
    const id = (await sdk.auth.getSession()).data?.session?.user?.id;
    requireResult(!!id, 'Authenticated session');
    const workspaces = await api.listWorkspaces(id);
    requireResult(workspaces.ok && workspaces.data.some(w => w.id === ws && w.role === env.RELAY_SMOKE_ROLE), 'Expected workspace and role');
    const snapshot = await api.loadSnapshot(ws, id);
    requireResult(snapshot.ok && snapshot.data.workspace.id === ws && snapshot.data.me.role === env.RELAY_SMOKE_ROLE, 'Read the workspace through the Data API');
    const key = await api.snapshotKey(ws);
    requireResult(key.ok && typeof key.data === 'string' && key.data.length > 0, 'Refresh workspace version');
    if (env.RELAY_SMOKE_HIDDEN_WORKSPACE) {
      const hidden = await sdk.from('workspaces').select('id').eq('id', env.RELAY_SMOKE_HIDDEN_WORKSPACE);
      requireResult(!hidden.error && hidden.data?.length === 0, 'Second workspace outside this membership stays hidden');
    }
  } finally {
    requireResult(!(await sdk.auth.signOut()).error, 'Sign out');
  }
}
if (missing.length) {
  console.error('BLOCKED  Missing ' + missing.join(', '));
  process.exitCode = 2;
} else {
  try { await check(); } catch {
    console.error('FAIL  Preview check stopped. Inspect the first missing stage and provider logs privately.');
    process.exitCode = 1;
  }
}
