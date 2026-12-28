'use client';

import { useEffect, useRef, useState } from 'react';
import { Wordmark } from '../ui/primitives.tsx';
import { liveConfig } from '../../live/config.ts';
import { useText } from '../preferences/Preferences.tsx';

// Amplify owns the exchange and navigation. Reuse one promise across React effect replays.
export function SocialReturn() {
  const t = useText();
  const session = useRef<Promise<boolean> | null>(null);
  const [state, setState] = useState<'waiting' | 'failed' | 'continue'>('waiting');
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    session.current ??= (async () => {
      const config = liveConfig();
      if (!config.configured) return false;
      const { browserClient } = await import('../../live/auth.ts');
      const { data, error } = await browserClient(config).auth.getSession();
      return !error && !!data?.session;
    })().catch(() => false);
    void session.current.then(ok => {
      if (!active) return;
      // A successful exchange normally navigates immediately. Offer a way forward if it doesn't.
      if (ok) timer = setTimeout(() => setState('continue'), 3000);
      else setState('failed');
    });
    return () => { active = false; clearTimeout(timer); };
  }, []);
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /></header>
      <main id="main" tabIndex={-1} className="auth-wrap">
        {state === 'failed' ? (
          <p role="alert">{t('Sign-in did not finish.')} <a href="/sign-in">{t('Back to sign in')}</a></p>
        ) : state === 'continue' ? (
          <a className="btn btn-accent" href="/app">{t('Continue')}</a>
        ) : (
          <h1 id="auth-title"><span className="signin-progress" role="status"><span aria-hidden="true" />{t('Finishing sign-in…')}</span></h1>
        )}
      </main>
    </div>
  );
}
