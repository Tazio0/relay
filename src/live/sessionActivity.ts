import { defaultStorageKey } from '@aws-amplifygen3/auth-js';

export const idleMs = 30 * 24 * 60 * 60 * 1000;
const key = 'relay:last-activity';
let fallback = 0;

// This timestamp can shorten the browser session. Only Amplify can authorize or renew it.
export function lastActivity() {
  try { return Number(localStorage.getItem(key)) || 0; }
  catch { return fallback; }
}

export function recordActivity(at = Date.now()) {
  fallback = at;
  try {
    if (at) localStorage.setItem(key, String(at));
    else localStorage.removeItem(key);
  } catch { /* Cookies and Amplify expiry still apply. */ }
}

// The SDK keeps its token-mode container for 400 days, independently of the entries
// inside. Cap that cookie (including chunks) without copying it to another store.
export function capSessionCookies(backend: string, remaining: number) {
  const name = defaultStorageKey(new URL(backend).hostname) + '.session';
  const seconds = Math.max(0, Math.floor(remaining / 1000));
  try {
    for (const part of document.cookie.split(';')) {
      const pair = part.trim();
      const i = pair.indexOf('=');
      if (i <= 0) continue;
      const cookie = pair.slice(0, i);
      const base = cookie.startsWith('__Host-') ? '__Host-' + name : name;
      if (cookie !== base && !(cookie.startsWith(base + '.') && /^\d+$/.test(cookie.slice(base.length + 1)))) continue;
      const secure = cookie.startsWith('__Host-') || location.protocol === 'https:';
      document.cookie = cookie + '=' + (seconds ? pair.slice(i + 1) : '') +
        '; Path=/; SameSite=Lax; Max-Age=' + seconds + (secure ? '; Secure' : '');
    }
  } catch { /* Some browsers restrict cookie access. */ }
}
