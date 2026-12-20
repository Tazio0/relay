import { safeNext } from './nav.ts';

export const providers = ['github'] as const;
export type Provider = typeof providers[number];
// Login identities are independent of repository permissions.
export const signInProviders = ['github', 'google', 'linkedin'] as const;
export type SignInProvider = typeof signInProviders[number];
export function isProvider(s: unknown): s is Provider { return s === 'github'; }
export const names = { github: 'GitHub', google: 'Google', linkedin: 'LinkedIn' };
const authorizationUrls: Record<SignInProvider, string> = {
  github: 'https://github.com/login/oauth/authorize',
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  linkedin: 'https://www.linkedin.com/oauth/v2/authorization',
};
export type Choice = { id: number; name: string; visibility: 'public' | 'internal' | 'private'; branch: string | null };
export type Listing = { repos: Choice[]; more: boolean; accounts?: { id: number; login: string }[]; installation?: number; installUrl?: string; moreAccounts?: boolean };
export type ProviderStatus = Record<Provider, boolean>;

/** Preserve invite and deep links. Only GitHub sign-in opens the repository picker. */
export function afterSocialLogin(provider: SignInProvider, next: string): string {
  const path = safeNext(next);
  if (path === '/join' || path === '/app#join' || /^\/app\/(?:settings|[0-9a-f-]{36})(?:[?#][^\\]*)?$/i.test(path)) return path;
  return provider === 'github' ? '/app?pick=github' : '/app';
}

export function consentUrl(provider: SignInProvider, url: unknown): string | null {
  if (!signInProviders.includes(provider) || typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    const prefix = authorizationUrls[provider];
    return !u.username && !u.password && u.origin + u.pathname === prefix ? u.href : null;
  } catch { return null; }
}
