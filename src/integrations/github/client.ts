import { API_BASE, API_VERSION, USER_AGENT } from './constants.ts';

export type HeadersLike = { get(name: string): string | null };
export type ResponseLike = { status: number; headers: HeadersLike; json(): Promise<unknown>; text(): Promise<string> };
export type FetchInit = { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal };
export type FetchLike = (url: string, init?: FetchInit) => Promise<ResponseLike>;

export type ProviderErrorKind = 'unauthorized' | 'forbidden' | 'not-found' | 'rate-limited' | 'unavailable' | 'invalid' | 'unexpected';

/** A failure from the provider that callers turn into a source state and a next action. */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number;
  /** For rate limits: the earliest time (epoch ms) a retry is reasonable. */
  readonly retryAt: number | null;
  constructor(kind: ProviderErrorKind, status: number, message: string, retryAt: number | null = null) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
    this.retryAt = retryAt;
  }
}

export type ClientOptions = {
  fetch: FetchLike;
  token: () => Promise<string>;
  apiVersion?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Retries for transient failures and short rate-limit waits. */
  maxRetries?: number;
  /** A rate-limit wait longer than this is not slept through: the caller re-queues the job instead. */
  maxWaitMs?: number;
  maxPages?: number;
  timeoutMs?: number;
};

export type Page<T> = { items: T[]; pages: number; truncated: boolean };

const SAFE_PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Read-only GitHub REST/GraphQL client. All destinations are fixed to api.github.com; a `next` link
 * is followed only if it stays on that origin. Rate limits follow the provider's documented rules:
 * a primary limit waits for x-ratelimit-reset; a secondary limit waits for retry-after, else for the
 * reset time if the remaining count is 0, else at least one minute; repeated failures back off
 * exponentially and then give up with a typed error.
 */
export class GitHubClient {
  private readonly o: Required<Omit<ClientOptions, 'fetch' | 'token' | 'sleep' | 'now'>> & Pick<ClientOptions, 'fetch' | 'token'> & { sleep: (ms: number) => Promise<void>; now: () => number };
  /** Last seen rate-limit snapshot, for pacing and for showing "rate limited until" in the app. */
  rate: { remaining: number | null; resetAtMs: number | null } = { remaining: null, resetAtMs: null };
  requests = 0;

  constructor(opts: ClientOptions) {
    this.o = {
      fetch: opts.fetch, token: opts.token, apiVersion: opts.apiVersion ?? API_VERSION, sleep: opts.sleep ?? defaultSleep, now: opts.now ?? Date.now,
      maxRetries: opts.maxRetries ?? 3, maxWaitMs: opts.maxWaitMs ?? 30_000, maxPages: opts.maxPages ?? 10, timeoutMs: opts.timeoutMs ?? 15_000,
    };
  }

  private async send(url: string, init: { method: string; body?: string }): Promise<{ res: ResponseLike; data: unknown }> {
    let attempt = 0;
    for (;;) {
      this.requests += 1;
      let res: ResponseLike | undefined;
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs);
        try {
          res = await this.o.fetch(url, {
            method: init.method,
            headers: {
              Accept: 'application/vnd.github+json', Authorization: `Bearer ${await this.o.token()}`, 'X-GitHub-Api-Version': this.o.apiVersion, 'User-Agent': USER_AGENT,
              ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(init.body ? { body: init.body } : {}), signal: ctl.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        if (e instanceof ProviderError) throw e;
        if (attempt >= this.o.maxRetries) throw new ProviderError('unavailable', 0, 'GitHub could not be reached.');
        await this.o.sleep(Math.min(8_000, 500 * 2 ** attempt));
        attempt += 1;
        continue;
      }
      const remaining = res.headers.get('x-ratelimit-remaining');
      const reset = res.headers.get('x-ratelimit-reset');
      if (remaining !== null && /^\d+$/.test(remaining)) this.rate.remaining = Number(remaining);
      if (reset !== null && /^\d+$/.test(reset)) this.rate.resetAtMs = Number(reset) * 1000;

      if (res.status >= 200 && res.status < 300) return { res, data: res.status === 204 ? null : await res.json().catch(() => { throw new ProviderError('unexpected', res!.status, 'GitHub sent a response that is not JSON.'); }) };

      if (res.status === 403 || res.status === 429) {
        const text = await res.text().catch(() => '');
        const retryAfter = res.headers.get('retry-after');
        const secondary = /secondary rate limit/i.test(text) || retryAfter !== null;
        const primary = remaining === '0';
        if (primary || secondary || res.status === 429) {
          let waitMs: number;
          if (secondary && retryAfter !== null && /^\d+$/.test(retryAfter)) waitMs = Number(retryAfter) * 1000;
          else if (primary && this.rate.resetAtMs !== null) waitMs = Math.max(0, this.rate.resetAtMs - this.o.now()) + 1000;
          else waitMs = 60_000; // secondary limit without hints: wait at least one minute
          waitMs = Math.max(waitMs, secondary ? 1000 * 2 ** attempt : 0);
          if (attempt >= this.o.maxRetries || waitMs > this.o.maxWaitMs) throw new ProviderError('rate-limited', res.status, 'GitHub is rate limiting this app.', this.o.now() + waitMs);
          await this.o.sleep(waitMs);
          attempt += 1;
          continue;
        }
        throw new ProviderError('forbidden', 403, 'GitHub did not allow this request: the app lacks the needed permission, or the repository is blocked.');
      }
      if (res.status >= 500 && res.status <= 504) {
        if (attempt >= this.o.maxRetries) throw new ProviderError('unavailable', res.status, 'GitHub is temporarily unavailable.');
        await this.o.sleep(Math.min(8_000, 500 * 2 ** attempt));
        attempt += 1;
        continue;
      }
      if (res.status === 401) throw new ProviderError('unauthorized', 401, 'GitHub rejected the app credentials or token.');
      if (res.status === 404 || res.status === 410) throw new ProviderError('not-found', res.status, 'GitHub reports that this does not exist or this app cannot see it.');
      if (res.status === 451) throw new ProviderError('forbidden', 451, 'GitHub blocked this repository for legal reasons.');
      if (res.status === 409) throw new ProviderError('invalid', 409, 'GitHub reports a conflict (for example, an empty repository).');
      if (res.status === 422) throw new ProviderError('invalid', 422, 'GitHub rejected the request as invalid.');
      throw new ProviderError('unexpected', res.status, `Unexpected response from GitHub (HTTP ${res.status}).`);
    }
  }

  private url(path: string, query?: Record<string, string | number | undefined>): string {
    if (!SAFE_PATH.test(path) || path.includes('..')) throw new ProviderError('invalid', 0, 'Refusing to call an unsafe provider path.');
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) q.set(k, String(v));
    const s = q.toString();
    return `${API_BASE}${path}${s ? `?${s}` : ''}`;
  }

  async get<T = unknown>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    return (await this.send(this.url(path, query), { method: 'GET' })).data as T;
  }

  /** Follows `Link: rel="next"` up to maxPages. `pick` extracts the array from an envelope such as { check_runs: [...] }. */
  async paginate<T = unknown>(path: string, query: Record<string, string | number | undefined> = {}, pick?: (body: unknown) => T[], maxPages = this.o.maxPages): Promise<Page<T>> {
    let url: string | null = this.url(path, { per_page: 100, ...query });
    const items: T[] = [];
    let pages = 0;
    while (url) {
      const { res, data } = await this.send(url, { method: 'GET' });
      pages += 1;
      const batch = pick ? pick(data) : data;
      if (!Array.isArray(batch)) throw new ProviderError('unexpected', res.status, 'GitHub sent a list in an unexpected shape.');
      items.push(...(batch as T[]));
      const next = nextLink(res.headers.get('link'));
      if (next && !next.startsWith(`${API_BASE}/`)) throw new ProviderError('unexpected', res.status, 'GitHub sent a page link to an unexpected host; stopped.');
      if (next && pages >= maxPages) return { items, pages, truncated: true };
      url = next;
    }
    return { items, pages, truncated: false };
  }

  async graphql<T = unknown>(query: string, variables: Record<string, unknown>): Promise<T> {
    const { data } = await this.send(`${API_BASE}/graphql`, { method: 'POST', body: JSON.stringify({ query, variables }) });
    const body = data as { data?: T; errors?: { type?: string; message?: string }[] };
    if (body.errors?.length) {
      const e = body.errors[0] as { type?: string; message?: string };
      if (e.type === 'RATE_LIMITED') throw new ProviderError('rate-limited', 200, 'GitHub is rate limiting GraphQL requests.', this.o.now() + 60_000);
      if (e.type === 'FORBIDDEN' || /resource not accessible/i.test(e.message ?? '')) throw new ProviderError('forbidden', 200, 'The app lacks the permission needed for this GitHub resource.');
      if (e.type === 'NOT_FOUND') throw new ProviderError('not-found', 200, 'GitHub could not find this resource.');
      throw new ProviderError('unexpected', 200, 'GitHub reported an error for this query.');
    }
    if (!body.data) throw new ProviderError('unexpected', 200, 'GitHub sent an empty GraphQL response.');
    return body.data;
  }
}

/** Extracts the rel="next" URL from a Link header. */
export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="next"/.exec(part.trim());
    if (m) return m[1] as string;
  }
  return null;
}
