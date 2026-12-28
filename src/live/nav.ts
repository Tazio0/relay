import { hasControlChars } from '../domain/util.ts';

export const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'repositories', label: 'Repositories' },
  { id: 'graph', label: 'Dependency graph' },
  { id: 'impact', label: 'Impact' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'workboard', label: 'Workboard' },
  { id: 'chat', label: 'Team chat' },
  { id: 'releases', label: 'Releases' },
  { id: 'members', label: 'Members' },
  { id: 'changes', label: 'Changes' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'issues', label: 'Issues' },
  { id: 'contributors', label: 'Contributors' },
  { id: 'diagrams', label: 'Diagrams' },
  { id: 'pipelines', label: 'Pipelines' },
  { id: 'security', label: 'Security' },
  { id: 'documentation', label: 'Documentation' },
  { id: 'suggestions', label: 'Suggestions' },
  { id: 'integrations', label: 'Integrations' },
] as const;

export type Section = typeof SECTIONS[number]['id'];
export const isSection = (value: unknown): value is Section => SECTIONS.some((s) => s.id === value);

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A same-site path to go to after signing in. Anything else (another site, a protocol-relative URL) becomes the default. */
export function safeNext(raw: string | null | undefined, fallback = '/app'): string {
  if (!raw || raw.length > 300) return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || hasControlChars(raw)) return fallback;
  return raw;
}

// Rebuild callback paths from known routes. Never forward arbitrary queries or invitation fragments.
export function accountDestination(raw: string | null | undefined): string {
  const path = safeNext(raw);
  if (path === '/app#join') return path;
  const { pathname, searchParams, hash } = new URL(path, 'https://relay.invalid');
  if (pathname === '/join') return '/join';
  if (pathname === '/app/settings') {
    const ids = searchParams.getAll('workspace');
    return ids.length === 1 && uuid.test(ids[0] ?? '') ? pathname + '?workspace=' + ids[0] : pathname;
  }
  if (!pathname.startsWith('/app/') || !uuid.test(pathname.slice(5))) return '/app';
  const tabs = searchParams.getAll('tab');
  if (isSection(hash.slice(1))) return pathname + hash;
  return tabs.length === 1 && isSection(tabs[0]) ? pathname + '?tab=' + tabs[0] : pathname;
}

/** The join token from `#t=<token>`. It lives in the fragment so it is never sent to a server or a log. */
export function tokenFromHash(hash: string): string | null {
  const m = /^#t=([A-Za-z0-9_-]{16,200})$/.exec(hash);
  return m?.[1] ?? null;
}
