import { liveConfig } from './config.ts';

async function digest(algorithm: 'SHA-1' | 'SHA-256', text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest(algorithm, new TextEncoder().encode(text)));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function hosted() {
  const config = liveConfig();
  return config.configured && new URL(config.url).protocol === 'https:';
}

export async function compromised(password: string, remote = hosted()) {
  if (/^(?:password|qwerty|letmein|welcome|admin|iloveyou|relay)[0-9!@#$._-]*$/i.test(password) ||
      /^(.)\1+$/.test(password) || '123456789012345678901234567890'.includes(password)) return true;
  if (!remote) return false;
  try {
    // SHA-1 is required by the public range protocol. It is never a storage format.
    const hash = (await digest('SHA-1', password)).toUpperCase();
    const result = await fetch('/api/security/password', {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3500),
      body: JSON.stringify({ prefix: hash.slice(0, 5) }),
    });
    const list: unknown = result.ok ? await result.json() : null;
    return Array.isArray(list) && list.includes(hash.slice(5));
  } catch { return false; }
}

// The auth provider enforces its own per-IP and per-address limits independently.
// This extra budget covers Relay's hosted forms without proxying credentials.
export async function allowAttempt(action: 'registration' | 'login' | 'reset', email: string) {
  if (!hosted()) return true;
  const normalized = email.trim().toLowerCase().replace(/\+[^@]*@/, '@');
  const response = await fetch('/api/security/attempt', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, digest: await digest('SHA-256', normalized) }),
  });
  if (response.status === 429) return false;
  if (!response.ok) throw new Error('Limit unavailable');
  return true;
}
