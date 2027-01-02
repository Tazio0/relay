'use client';

import { SignInHistory } from './SignInHistory.tsx';

import { Commands } from './Commands.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useText } from '../preferences/Preferences.tsx';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { RepoPicker } from './RepoPicker.tsx';
import { safeNext, tokenFromHash } from '../../live/nav.ts';
import type { Role } from '../../live/types.ts';
import { Notice, Wordmark } from '../ui/primitives.tsx';
import { BackendProvider, RequireSession, SignOut, useBackend } from './backend.tsx';

type Space = { id: string; name: string; role: Role; displayName: string; canConnect: boolean };
const PENDING_JOIN = 'relay.pendingJoin';

function Header({ email }: { email?: string }) {
  const tr = useText();
  return (
    <header className="site-header">
      <Wordmark />
      <nav aria-label={tr("Main")} className="row">
        <a className="btn btn-small btn-quiet" href="/app/settings">{tr("Settings")}</a>
        {email ? <span className="muted small">{email}</span> : null}
        <SignOut />
      </nav>
    </header>
  );
}

function List({ user }: { user: { id: string; email: string } }) {
  const tr = useText();
  const { api } = useBackend();
  const [joining, setJoining] = useState(false);
  useEffect(() => {
    const follow = () => setJoining(location.hash === '#join');
    follow();
    window.addEventListener('hashchange',follow);
    return () => window.removeEventListener('hashchange',follow);
  }, []);
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [you, setYou] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const generation = useRef(0);
  const load = useCallback(async () => {
    const request = ++generation.current;
    const r = await api.listWorkspaces(user.id);
    if (generation.current !== request) return;
    if (r.ok) { setSpaces(r.data); setError(null); } else setError(r.error.message);
  }, [api, user.id]);
  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const timer = window.setInterval(resume, 30_000);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const r = await api.createWorkspace(name, you);
    setBusy(false);
    if (!r.ok) return setMsg(r.error.message);
    window.location.assign(`/app/${r.data}`);
  }
  async function join(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    // Accept the whole link or just the token.
    const input = link.trim();
    let token = tokenFromHash('#t=' + input);
    if (!token) {
      try {
        const url = new URL(input, location.origin);
        if (url.origin === location.origin && url.pathname === '/join' && !url.username && !url.password)
          token = tokenFromHash(url.hash);
      } catch { /* An invalid link stays local. */ }
    }
    if (!token) {
      setBusy(false);
      setMsg(tr('Paste a valid invitation for this Relay site or just its code.'));
      return;
    }
    const r = await api.redeemJoinLink(token, you);
    setBusy(false);
    if (!r.ok) return setMsg(r.error.message);
    window.location.assign(`/app/${r.data}`);
  }

  return (
    <>
      <div className="list-title"><h1>{tr("Your workspaces")}</h1><Commands spaces={spaces} /></div>
      {spaces && <RepoPicker spaces={spaces} />}
      {error ? <Notice tone="err" role="alert">{error} <button type="button" className="rowbtn" onClick={() => void load()}>{tr("Try again")}</button></Notice> : null}
      {spaces === null && !error ? <p role="status" className="muted">{tr("Loading…")}</p> : null}
      <div className="workspace-columns">
      <section className="space-index">
      {spaces && spaces.length === 0 ? <div className="blank-space"><Icon name="space" size={32}/><p>{tr("You are not in a workspace yet. Create one, or join with a link from the person who owns it.")}</p></div> : null}
      {spaces && spaces.length > 0 ? (
        <ul className="workspace-list" style={{ listStyle: 'none', padding: 0 }}>
          {spaces.map((s) => (
            <li key={s.id} className="card card-tight row between">
              <span className="space-label"><Icon name="space" /><a href={`/app/${s.id}`}><b>{s.name}</b></a> <span className="muted small">{tr("you are")} {s.displayName}, {s.role}</span></span>
              <a className="btn btn-small" href={`/app/${s.id}`}>{tr("Open")}</a>
            </li>
          ))}
        </ul>
      ) : null}
      </section>
      <div className="workspace-actions">
        <div className="space-tabs">
          <button aria-pressed={!joining} onClick={()=>{setJoining(false);setMsg(null);history.replaceState(null,'',location.pathname);}}><Icon name="plus"/>{tr('Create a workspace')}</button>
          <button aria-pressed={joining} onClick={()=>{setJoining(true);setMsg(null);history.replaceState(null,'',location.pathname+'#join');}}><Icon name="link"/>{tr('Join with a link')}</button>
        </div>
        {msg ? <Notice tone="err" role="alert">{msg}</Notice> : null}
        {!joining ? <form className="card stack" onSubmit={create} aria-labelledby="create-h">
          <h2 className="sr-only" id="create-h" style={{ fontSize: '1.1rem', margin: 0 }}><Icon name="plus"/>{tr("Create a workspace")}</h2>
          <label>{tr("Workspace name")}<br /><input type="text" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} style={{ width: '100%' }} /></label>
          <label>{tr("What should your team call you?")}<br /><input type="text" required maxLength={60} value={you} onChange={(e) => setYou(e.target.value)} style={{ width: '100%' }} /></label>
          <button type="submit" className="btn btn-accent" disabled={busy || !name.trim() || !you.trim()}>{tr("Create workspace")}</button>
          <p className="muted small" style={{ margin: 0 }}>{tr("You become its owner. Nothing is connected until you choose to.")}</p>
        </form> :
        <form id="join" className="card stack" onSubmit={join} aria-labelledby="join-h">
          <h2 className="sr-only" id="join-h" style={{ fontSize: '1.1rem', margin: 0 }}><Icon name="link"/>{tr("Join with a link")}</h2>
          <label>{tr("Join link")}<br /><input type="text" required value={link} onChange={(e) => setLink(e.target.value)} style={{ width: '100%' }} autoComplete="off" /></label>
          <label>{tr("What should your team call you?")}<br /><input type="text" required maxLength={60} value={you} onChange={(e) => setYou(e.target.value)} style={{ width: '100%' }} /></label>
          <button type="submit" className="btn" disabled={busy || !link.trim() || !you.trim()}>{tr("Join workspace")}</button>
          <p className="muted small" style={{ margin: 0 }}>{tr("Links expire and can be revoked. Relay never emails them: the owner sends you the link.")}</p>
        </form>}
      </div>
      </div>
    </>
  );
}

export function WorkspacesScreen() {
  return (
    <BackendProvider>
      <RequireSession next="/app">{(user) => (
        <div className="shell">
          <Header email={user.email} />
          <main id="main" tabIndex={-1} className="stack workspace-dashboard"><SignInHistory /><List key={user.id} user={user} /></main>
        </div>
      )}</RequireSession>
    </BackendProvider>
  );
}

// Only retain a fragment while the recipient signs in and completes the tutorial.
function forgetJoin() {
  try { sessionStorage.removeItem(PENDING_JOIN); } catch { /* Storage may be disabled. */ }
}

function stashJoinToken(): string | null {
  if (window.location.hash) {
    const token = tokenFromHash(window.location.hash);
    window.history.replaceState(null, '', '/join');
    forgetJoin();
    if (token) {
      try {
        sessionStorage.setItem(PENDING_JOIN, JSON.stringify({ token, until: Date.now() + 30 * 60_000 }));
      } catch { /* The open page can still use the fragment. */ }
    }
    return token;
  }
  try {
    const pending = JSON.parse(sessionStorage.getItem(PENDING_JOIN) ?? 'null');
    if (pending?.until > Date.now() && typeof pending.token === 'string') return tokenFromHash('#t=' + pending.token);
  } catch { /* An invalid or inaccessible entry is treated like a missing link. */ }
  forgetJoin();
  return null;
}

function Join({ user, token }: { user: { id: string; email: string }; token: string | null }) {
  const tr = useText();
  const { api } = useBackend();
  const [you, setYou] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { forgetJoin(); }, [token]);
  async function redeem(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setBusy(true); setMsg(null);
    const r = await api.redeemJoinLink(token, you);
    setBusy(false);
    if (!r.ok) return setMsg(r.error.message);
    window.location.assign(`/app/${r.data}`);
  }
  return (
    <>
      <h1>{tr("Join a workspace")}</h1>
      <p className="muted">{tr("Signed in as")} {user.email || 'your account'}.</p>
      {token === null ? <Notice tone="warn" role="status">{tr("Paste the link your workspace owner sent you on the")} <a href="/app#join">{tr("workspaces page")}</a>.</Notice> : null}
      {token ? (
        <form className="card stack" onSubmit={redeem} style={{ maxWidth: '28rem' }}>
          <label>{tr("What should your team call you?")}<br /><input type="text" required maxLength={60} value={you} onChange={(e) => setYou(e.target.value)} style={{ width: '100%' }} /></label>
        {msg ? <Notice tone="err" role="alert">{msg}</Notice> : null}
          <button type="submit" className="btn btn-accent" disabled={busy || !you.trim()}>{tr("Join workspace")}</button>
        </form>
      ) : null}
    </>
  );
}

export function JoinScreen() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const follow = () => setToken(stashJoinToken());
    follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  return (
    <BackendProvider>
      <RequireSession next={safeNext('/join')}>{(user) => (
        <div className="shell">
          <Header email={user.email} />
          <main id="main" tabIndex={-1} className="stack"><Join key={token} user={user} token={token} /></main>
        </div>
      )}</RequireSession>
    </BackendProvider>
  );
}
