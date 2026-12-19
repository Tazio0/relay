import { safeNext } from './nav.ts';

export const providers = ['github', 'gitlab'] as const;
export type Provider = typeof providers[number];
export const signInProviders = ['github'] as const;
export function isProvider(s: unknown): s is Provider { return s === 'github' || s === 'gitlab'; }
export const names = { github: 'GitHub', gitlab: 'GitLab' };
export type Choice = { id: number; name: string; visibility: 'public' | 'internal' | 'private'; branch: string | null };
export type Listing = { repos: Choice[]; more: boolean; accounts?: { id: number; login: string }[]; installation?: number; installUrl?: string; moreAccounts?: boolean };
export type ProviderStatus = Record<Provider, boolean>;

/** Preserve invite and deep links. A normal social login lands in the picker. */
export function afterSocialLogin(provider: Provider, next: string): string {
  const path = safeNext(next);
  if (path === '/join' || path === '/app#join' || /^\/app\/(?:settings|[0-9a-f-]{36})(?:[?#][^\\]*)?$/i.test(path)) return path;
  return '/app?pick=' + provider;
}

export function consentUrl(provider: Provider, url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    const prefix = provider === 'github' ? 'https://github.com/login/oauth/authorize' : 'https://gitlab.com/oauth/authorize';
    return !u.username && !u.password && u.origin + u.pathname === prefix ? u.href : null;
  } catch { return null; }
}
