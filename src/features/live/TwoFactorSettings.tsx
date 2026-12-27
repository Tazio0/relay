'use client';

import { allowAttempt } from '../../live/accountSafety.ts';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useText } from '../preferences/Preferences.tsx';
import { Notice } from '../ui/primitives.tsx';
import { useBackend, type AuthError } from './backend.tsx';

type Action = 'enable' | 'replace' | 'disable';
type Step = { kind: 'idle' } | { kind: 'password'; action: Action }
  | { kind: 'pair'; uri: string; secret: string; codes: string[] }
  | { kind: 'codes'; codes: string[] };
const labels = {
  enable: 'Set up authenticator',
  replace: 'Replace backup codes',
  disable: 'Turn off two-step verification',
};

function setupKey(uri: string) {
  const url = new URL(uri);
  const key = url.searchParams.get('secret');
  if (url.protocol !== 'otpauth:' || url.hostname !== 'totp' || !key) throw new Error('Invalid setup');
  return key;
}

export function TwoFactorSettings({ hasPassword, reset }: { hasPassword: boolean; reset: boolean }) {
  const { auth, session, refreshSession } = useBackend();
  const tr = useText();
  const [step, setStep] = useState<Step>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const enabled = session.status === 'signed-in' && session.user.twoFactorEnabled;
  const pairing = step.kind === 'pair';

  useEffect(() => {
    input.current?.focus();
    const clear = () => setStep({ kind: 'idle' });
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, [step.kind]);

  async function requestPassword() {
    if (busy || session.status !== 'signed-in') return;
    setError('');
    setBusy(true);
    try {
      const email = session.user.email;
      if (!await allowAttempt('reset', email)) return failure({ status: 429 });
      const redirectTo = location.origin + '/sign-in?next=%2Fapp%2Fsettings';
      const result = await auth.requestPasswordReset({ email, redirectTo });
      if (result.error) return failure(result.error);
      setSent(true);
    } catch { failure(null); }
    finally { setBusy(false); }
  }

  function start(action?: Action) {
    setError('');
    setStep(action ? { kind: 'password', action } : { kind: 'idle' });
  }

  function failure(e: AuthError | null) {
    if (e?.status === 429) setError('Too many attempts. Wait a moment before retrying.');
    else if (e?.code?.toUpperCase() === 'INVALID_PASSWORD') setError('Check your current password and try again.');
    else if (pairing && e?.code?.toUpperCase() === 'INVALID_CODE') setError('That code did not work. Try the latest code from your app.');
    else setError('Could not confirm the change. Check your settings and try again.');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || session.status !== 'signed-in') return;
    const fields = new FormData(event.currentTarget);
    event.currentTarget.reset();
    setBusy(true);
    setError('');
    try {
      if (step.kind === 'pair') {
        const code = String(fields.get('code') ?? '').trim();
        if (!/^\d{6}$/.test(code)) { setError('Enter the six digits from your app.'); return; }
        const result = await auth.twoFactor.verifyTotp({ code, trustDevice: false });
        if (result.error) return failure(result.error);
        if (result.data.session?.user?.id !== session.user.id) {
          start();
          await refreshSession();
          return failure(null);
        }
        setStep({ kind: 'codes', codes: step.codes });
        await refreshSession();
      } else if (step.kind === 'password') {
        const password = String(fields.get('password') ?? '');
        if (step.action === 'enable') {
          const { data, error } = await auth.twoFactor.enable({ password, issuer: 'Relay' });
          if (error || !data?.backupCodes?.length) return failure(error);
          setStep({ kind: 'pair', uri: data.totpURI, secret: setupKey(data.totpURI), codes: data.backupCodes });
        } else if (step.action === 'replace') {
          const { data, error } = await auth.twoFactor.generateBackupCodes({ password });
          if (error || !data?.backupCodes?.length) return failure(error);
          setStep({ kind: 'codes', codes: data.backupCodes });
        } else {
          const { data, error } = await auth.twoFactor.disable({ password });
          if (error || !data?.status) return failure(error);
          start();
          await refreshSession();
        }
      }
    } catch { failure(null); }
    finally { setBusy(false); }
  }

  return <section className="stack card two-factor" aria-labelledby="two-factor-heading">
    <h2 id="two-factor-heading">{tr('Two-step verification')}</h2>
    {step.kind === 'idle' && <>
      {hasPassword ? <>
        <p role="status">{tr(enabled ? 'On for password sign-in' : 'Off for password sign-in')}</p>
        <p className="muted">{tr('Use an authenticator app after entering your Relay password. Social sign-ins follow the security settings of each provider.')}</p>
        <div className="btn-row">
          {(enabled ? ['replace', 'disable'] as const : ['enable'] as const).map(action =>
            <button key={action} className="btn" type="button" disabled={busy} onClick={() => start(action)}>{tr(labels[action])}</button>)}
        </div>
      </> : <>
        <p className="muted">{tr(reset ? 'Use the reset link to create a Relay password. Then sign in with your email and password and choose Set up authenticator. GitHub stays linked.' : 'Manage two-step verification with your sign-in provider. Setting up an authenticator in Relay requires a Relay password.')}</p>
        {reset && (sent ? <p role="status">{tr('If an account exists for that address, a reset link is on its way.')}</p>
          : <button className="btn" type="button" disabled={busy} onClick={() => void requestPassword()}>{tr('Send reset link')}</button>)}
      </>}
    </>}
    {(step.kind === 'password' || step.kind === 'pair') && <form className="stack" onSubmit={submit}>
      {step.kind === 'pair' ? <>
        <p>{tr('Scan this QR code with your authenticator app, then enter its six-digit code.')}</p>
        <QRCodeSVG value={step.uri} size={200} marginSize={4} role="img" aria-label={tr('Authenticator setup QR code')} />
        <details>
          <summary>{tr('Enter a setup key instead')}</summary>
          <code dir="ltr">{step.secret}</code>
        </details>
        <label>{tr('Authenticator code')}
          <input key="code" name="code" ref={input} autoComplete="one-time-code" inputMode="numeric"
            required readOnly={busy} maxLength={6} onChange={() => setError('')} />
        </label>
      </> : <>
        {step.action === 'replace' && <p>{tr('Your old backup codes will stop working immediately.')}</p>}
        {step.action === 'disable' && <p>{tr('Your password alone will be enough to sign in.')}</p>}
        <label>{tr('Current password')}
          <input key="password" name="password" type="password" ref={input} autoComplete="current-password"
            required readOnly={busy} onChange={() => setError('')} />
        </label>
      </>}
      <div className="btn-row">
        <button type="submit" className="btn btn-accent" disabled={busy}>
          {tr(busy ? 'Working…' : step.kind === 'pair' ? 'Verify and turn on' : labels[step.action])}
        </button>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => start()}>{tr('Cancel')}</button>
      </div>
    </form>}
    {step.kind === 'codes' && <>
      {enabled && <p role="status">{tr('On for password sign-in')}</p>}
      <h3>{tr('Save your backup codes')}</h3>
      <p>{tr('Keep these somewhere safe, separate from your phone. Each code works once. You cannot view this list again.')}</p>
      <ul className="backup-codes" dir="ltr">{step.codes.map(code => <li key={code}><code>{code}</code></li>)}</ul>
      <div><button type="button" className="btn btn-accent" disabled={busy} onClick={() => start()}>{tr('I saved my codes')}</button></div>
    </>}
    {error && <Notice role="alert" tone="err">{tr(error)}</Notice>}
  </section>;
}
