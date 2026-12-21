'use client';

import { useEffect, useState } from 'react';
import { liveConfig } from '../../live/config.ts';
import { signInAlert, type SignIn } from '../../live/securityHistory.ts';
import { useText } from '../preferences/Preferences.tsx';

export function SignInHistory({ expanded = false }: { expanded?: boolean }) {
  const tr = useText();
  const [events, setEvents] = useState<SignIn[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const config = liveConfig();
    if (!config.configured || new URL(config.url).protocol !== 'https:') return;
    const controller = new AbortController();
    async function update() {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch('/api/security/history', {
          method: 'POST', cache: 'no-store', redirect: 'error',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        });
        const rows = response.ok && await response.json();
        if (!Array.isArray(rows)) throw new Error();
        if (!controller.signal.aborted) { setEvents(rows); setUnavailable(false); }
      } catch {
        if (!controller.signal.aborted) { setEvents([]); setUnavailable(true); }
      }
    }
    void update();
    const timer = window.setInterval(() => void update(), 300_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  const alert = signInAlert(events);
  if (!expanded) return alert ? <p className="notice warn" role="status">
    {tr(alert)} <a href="/app/settings#devices-title">{tr('Review devices')}</a>
  </p> : null;
  if (unavailable) return <p role="status">{tr('Could not load recent sign-ins.')}</p>;
  return events.length ? <details>
    <summary>{tr('Recent sign-ins')}</summary>
    {alert && <p className="notice warn">{tr(alert)}</p>}
    <ul>{events.map(event => <li key={event.started_at + event.browser}>
      {tr(event.browser)} · {new Date(event.started_at).toLocaleString()} {event.current_browser && tr('This browser')}
    </li>)}</ul>
  </details> : null;
}
