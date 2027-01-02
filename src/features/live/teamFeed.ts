import { useCallback, useEffect, useRef, useState } from 'react';
import { fail, type Res } from '../../live/errors.ts';
import { createPoller } from '../../live/refresh.ts';

// A write invalidates an earlier response. Queue at most one follow-up read per feed.
// Updated roster references must not restart a failed feed's backoff on every snapshot.
export function useTeamFeed<T>(load: () => Promise<Res<T>>, interval: number, scope: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const loader = useRef(load);
  useEffect(() => { loader.current = load; }, [load]);
  const refresh = useRef<() => Promise<void>>(async () => {});
  const reload = useCallback(() => refresh.current(), []);
  useEffect(() => {
    let revision = 0;
    const poller = createPoller({
      baseMs: interval,
      capMs: 60_000,
      visible: () => !document.hidden,
      now: Date.now,
      schedule: (fn, ms) => window.setTimeout(fn, ms),
      cancel: timer => window.clearTimeout(timer as number),
      load: async () => {
        const started = revision;
        const result = await loader.current().catch(() => fail('Could not refresh this page. Relay will retry.'));
        if (started !== revision) return false;
        setData(result.ok ? result.data : null);
        setError(result.ok ? '' : result.error.message);
        return result.ok;
      },
    });
    refresh.current = () => {
      revision++;
      return poller.refreshNow();
    };
    poller.start();
    void poller.refreshNow();
    const focus = () => poller.visibilityChanged();
    document.addEventListener('visibilitychange', focus);
    return () => {
      revision++;
      poller.stop();
      refresh.current = async () => {};
      document.removeEventListener('visibilitychange', focus);
    };
  }, [interval, scope]);
  return { data, error, reload };
}
