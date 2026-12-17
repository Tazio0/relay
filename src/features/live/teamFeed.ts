import { useCallback, useEffect, useRef, useState } from 'react';
import type { Res } from '../../live/errors.ts';

// Run only while the section is mounted. An older read cannot undo a successful write.
export function useTeamFeed<T>(load: () => Promise<Res<T>>, interval: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const reload = useCallback(async () => {
    const id = ++sequence.current;
    const result = await load();
    if (id !== sequence.current) return;
    if (result.ok) {
      setData(result.data);
      setError('');
    } else {
      setError(result.error.message);
      setData(null);
    }
  }, [load]);
  const invalidate = useCallback(() => {
    sequence.current++;
  }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      if (!document.hidden) await reload();
      if (active) timer = setTimeout(tick, interval);
    }
    const focus = () => {
      if (!document.hidden) void reload();
    };
    void tick();
    document.addEventListener('visibilitychange', focus);
    return () => {
      active = false;
      invalidate();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', focus);
    };
  }, [reload, interval, invalidate]);
  return { data, error, reload };
}
