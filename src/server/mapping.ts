import { globMatches, normalizePath } from '../domain/glob.ts';

export type PathedResource = { id: string; paths: string[]; archivedAt?: string | null };

/**
 * Which resources does a change touch? A resource's paths may be exact files (from the file tree) or
 * patterns (from a reviewed manifest). Deterministic and bounded: at most 200 ids, sorted.
 */
export function resourcesTouched(resources: readonly PathedResource[], changedPaths: readonly string[]): string[] {
  const changed = changedPaths.map(normalizePath).filter((p): p is string => p !== null).slice(0, 300);
  if (changed.length === 0) return [];
  const ids: string[] = [];
  for (const r of resources) {
    if (r.archivedAt) continue;
    if (r.paths.some((pat) => changed.some((p) => (pat.includes('*') || pat.includes('?') ? globMatches(pat, p) : pat === p)))) ids.push(r.id);
  }
  return ids.sort().slice(0, 200);
}
