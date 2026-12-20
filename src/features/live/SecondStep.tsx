'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useText } from '../preferences/Preferences.tsx';
import { Notice } from '../ui/primitives.tsx';
import { useBackend } from './backend.tsx';

type Method = 'totp' | 'backup';

export function SecondStep({ authenticator, onBack, onVerified }: {
  authenticator: boolean;
  onBack: (expired: boolean) => void;
  onVerified: (userId: string) => Promise<void>;
}) {
  const tr = useText();
  const { auth } = useBackend();
  const [method, setMethod] = useState<Method>(authenticator ? 'totp' : 'backup');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const app = method === 'totp';
  useEffect(() => { input.current?.focus(); }, [method]);

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim();
    if (!code || (app && !/^\d{6}$/.test(code))) {
      setError(app ? 'Enter the six digits from your app.' : 'Enter a backup code.');
      return;
    }
    event.currentTarget.reset();
    setBusy(true);
    setError('');
    try {
      const result = app
        ? await auth.twoFactor.verifyTotp({ code, trustDevice: false })
        : await auth.twoFactor.verifyBackupCode({ code, trustDevice: false });
      if (result.error) {
        const reason = result.error.code?.toUpperCase();
        if (reason === 'INVALID_TWO_FACTOR_COOKIE' || reason === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE') return onBack(true);
        if (result.error.status === 429 || reason === 'ACCOUNT_TEMPORARILY_LOCKED') {
          setError('Too many attempts. Wait a moment before retrying.');
        } else if (!result.error.status || result.error.status >= 500) {
          setError('Could not reach the server. Check your connection and try again.');
        } else {
          setError(app ? 'That code did not work. Try the latest code from your app.' : 'Use a different, unused backup code.');
        }
        return;
      }
      const id = result.data.session?.user?.id;
      if (!id) return onBack(true);
      await onVerified(id);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="stack card" onSubmit={verify} aria-labelledby="auth-title">
    <h1 id="auth-title">{tr('Two-step verification')}</h1>
    <p className="muted">{tr(app ? 'Enter the six digits from your app.' : 'Each backup code works once.')}</p>
    <label>{tr(app ? 'Authenticator code' : 'Backup code')}
      <input key={method} ref={input} name="code" autoComplete="one-time-code" autoCapitalize="none"
        spellCheck={false} inputMode={app ? 'numeric' : 'text'} maxLength={app ? 6 : 128}
        required readOnly={busy} onChange={() => setError('')} />
    </label>
    {error && <Notice role="alert" tone="err">{tr(error)}</Notice>}
    <button type="submit" className="btn btn-accent" disabled={busy}>{tr(busy ? 'Working…' : 'Verify and sign in')}</button>
    {authenticator && <button type="button" className="rowbtn" disabled={busy}
      onClick={() => { setError(''); setMethod(app ? 'backup' : 'totp'); }}>
      {tr(app ? 'Use a backup code' : 'Use my authenticator app')}
    </button>}
    <button type="button" className="rowbtn" disabled={busy} onClick={() => onBack(false)}>{tr('Back to sign in')}</button>
  </form>;
}
