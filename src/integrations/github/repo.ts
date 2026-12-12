import { hasControlChars } from '../../domain/util.ts';

export type ParsedRepository =
  | { ok: true; owner: string; repo: string; fullName: string; url: string }
  | { ok: false; reason: string };

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const HELP = 'Enter owner/repository or https://github.com/owner/repository.';

const no = (reason: string): ParsedRepository => ({ ok: false, reason });

/**
 * Normalises what a person pastes. It accepts only `owner/repo` and https links to github.com with
 * exactly that shape (a trailing slash, `.git`, a query or a fragment are tolerated and dropped).
 * The result is used to look the repository up through the provider API, never fetched directly.
 */
export function parseRepositoryInput(input: string): ParsedRepository {
  const raw = input.trim();
  if (raw === '' || raw.length > 200) return no(HELP);
  if (hasControlChars(raw) || /\s/.test(raw)) return no(HELP);
  let path = raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return no('That is not a valid link. ' + HELP);
    }
    if (u.protocol !== 'https:') return no('Use an https link. ' + HELP);
    if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return no('Only github.com repositories are supported.');
    if (u.username !== '' || u.password !== '' || u.port !== '') return no('Remove the credentials or port from the link.');
    path = u.pathname;
  }
  const parts = path.replace(/^\/+/, '').replace(/\/+$/, '').split('/');
  if (parts.length !== 2) return no(HELP);
  const owner = parts[0] ?? '';
  let repo = parts[1] ?? '';
  if (repo.endsWith('.git')) repo = repo.slice(0, -4);
  if (!OWNER.test(owner)) return no('That owner name is not valid on GitHub.');
  if (!REPO.test(repo) || repo === '.' || repo === '..') return no('That repository name is not valid on GitHub.');
  return { ok: true, owner, repo, fullName: `${owner}/${repo}`, url: `https://github.com/${owner}/${repo}` };
}
