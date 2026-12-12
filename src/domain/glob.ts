import { hasControlChars } from './util.ts';

// Path patterns for manifests. Only "*", "?" and "**" are special. Matching is done with
// dynamic programming over (pattern segment, path segment), so a hostile pattern cannot
// cause exponential backtracking: the work is bounded by pattern length times path length.

export const MAX_PATTERN_LENGTH = 200;
export const MAX_PATH_LENGTH = 500;

/** Why a pattern is not acceptable, or null when it is fine. */
export function patternProblem(pattern: string): string | null {
  if (pattern.length === 0) return 'A path pattern cannot be empty.';
  if (pattern.length > MAX_PATTERN_LENGTH) return `A path pattern can be at most ${MAX_PATTERN_LENGTH} characters.`;
  if (pattern.includes('\\')) return 'Use "/" as the path separator, not "\\".';
  if (pattern.startsWith('/')) return 'Path patterns are relative to the repository root, so they cannot start with "/".';
  if (hasControlChars(pattern)) return 'A path pattern cannot contain control characters.';
  if (pattern.split('/').some((s) => s === '..')) return 'A path pattern cannot contain "..".';
  if (/\*\*[^/]|[^/]\*\*/.test(pattern)) return '"**" must be a whole path segment, for example "src/**/*.ts".';
  if (/[[\]{}()!]/.test(pattern)) return 'Only "*", "?" and "**" are special. Brackets, braces and "!" are not supported.';
  return null;
}

/** A normalized repository path, or null when it is unusable (absolute, "..", control characters). */
export function normalizePath(raw: string): string | null {
  const p = raw.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  if (p.length === 0 || p.length > MAX_PATH_LENGTH) return null;
  if (p.startsWith('/') || hasControlChars(p)) return null;
  const segments = p.split('/').filter((s) => s !== '');
  if (segments.some((s) => s === '..' || s === '.')) return null;
  return segments.join('/');
}

function segmentMatches(pattern: string, text: string): boolean {
  // Iterative wildcard matching with a single saved star position: linear space, no recursion.
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) {
      p++;
      t++;
    } else if (p < pattern.length && pattern[p] === '*') {
      star = p++;
      mark = t;
    } else if (star !== -1) {
      p = star + 1;
      t = ++mark;
    } else return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

export function globMatches(pattern: string, path: string): boolean {
  if (patternProblem(pattern) !== null) return false;
  const norm = normalizePath(path);
  if (norm === null) return false;
  // A trailing slash means "everything below this directory", so at least one segment below it.
  const pat = (pattern.endsWith('/') ? `${pattern}*/**` : pattern).split('/');
  const segs = norm.split('/');
  // memo[i][j]: do pat[i..] match segs[j..]?
  const memo = new Map<number, boolean>();
  const go = (i: number, j: number): boolean => {
    const key = i * (segs.length + 1) + j;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    let result: boolean;
    if (i === pat.length) result = j === segs.length;
    else if (pat[i] === '**') result = go(i + 1, j) || (j < segs.length && go(i, j + 1));
    else result = j < segs.length && segmentMatches(pat[i]!, segs[j]!) && go(i + 1, j + 1);
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}
