import { createClient } from '@aws-amplifygen3/backend-client-js';
import type { LiveConfig } from './config.ts';

const administrative = new Set(['create_join_link', 'save_member_access', 'set_member_access', 'set_member_scope',
  'remove_member_if_current', 'remove_member', 'disconnect_repository']);

export function browserClient(config: Extract<LiveConfig, { configured: true }>) {
  return createClient(config.url, config.key, {
    // Keep the session and OAuth state on the app origin across page loads.
    auth: { sessionStore: 'cookie' },
    global: {
      async fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.pathname.startsWith('/rest/rpc/') && administrative.has(url.pathname.slice('/rest/rpc/'.length))) {
          // Amplify doesn't expose MFA enrollment in its Data API claims. Only
          // a service-role check can authorize the account for this operation.
          const check = await fetch('/api/security/access', {
            method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
          });
          if (!check.ok) return Response.json(check.status === 403
            ? { code: '42501', message: 'Verify your email and set up two-step verification in Settings before managing access.' }
            : { code: 'P0001', message: 'Could not verify account security. Try again shortly.' }, { status: check.status });
        }
        if (!url.pathname.startsWith('/auth/')) return fetch(input, init);

        // Better Auth otherwise navigates before the SDK finishes saving the
        // OAuth flow. Let Relay validate the provider URL and navigate once.
        let body = init?.body;
        if ((url.pathname === '/auth/sign-in/social' || url.pathname === '/auth/link-social') &&
            typeof body === 'string') {
          body = JSON.stringify({ ...JSON.parse(body), disableRedirect: true });
        }
        const timeout = AbortSignal.timeout(30_000);
        const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
        return fetch(input, { ...init, body, signal, cache: 'no-store', redirect: 'error' });
      },
    },
  });
}

type SessionReader = {
  getSession(): Promise<{ data: { session: { user?: { id?: string } } | null }; error: unknown }>;
  $fetch(path: string): Promise<unknown>;
};

function denied(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403;
}

/** The SDK can reuse an unexpired JWT. Confirm its owner against the current cookie session. */
export async function confirmedUser(auth: SessionReader, expired?: () => void) {
  const { data, error } = await auth.getSession();
  const id = data?.session?.user?.id;
  if (error) {
    if (denied(error)) { expired?.(); return null; }
    throw new Error('Session check unavailable');
  }
  if (!id) { expired?.(); return null; }
  const current = await auth.$fetch('/get-session').catch((e: unknown) => {
    if (denied(e)) return null;
    throw new Error('Session check unavailable');
  }) as { session?: { createdAt?: string }; user?: { id?: unknown; email?: unknown; emailVerified?: unknown; twoFactorEnabled?: unknown } } | null;
  if (current === null) { expired?.(); return null; }
  if (current?.user?.id !== id) return null;
  return {
    id, email: typeof current.user.email === 'string' ? current.user.email : '',
    twoFactorEnabled: current.user.twoFactorEnabled === true,
    emailVerified: current.user.emailVerified === true,
    signedInAt: Date.parse(current.session?.createdAt ?? '') || 0,
  };
}

// The SDK falls back to in-memory storage when cookies are blocked. A redirect
// would then lose the session even though getSession succeeded on this page.
export function canSaveSession() {
  try {
    document.cookie = 'relay_cookie_test=1; Path=/; SameSite=Lax';
    const saved = document.cookie.split(';').some(c => c.trim() === 'relay_cookie_test=1');
    document.cookie = 'relay_cookie_test=; Path=/; SameSite=Lax; Max-Age=0';
    return saved;
  } catch {
    return false;
  }
}
