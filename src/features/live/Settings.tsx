'use client';

import { useEffect, useState } from 'react';
import { Wordmark } from '../ui/primitives.tsx';
import { BackendProvider, RequireSession, SignOut } from './backend.tsx';
import { Tutorial } from './Tutorial.tsx';

function Settings({ email }: { email: string }) {
  const [replay, setReplay] = useState(false);
  const [workspace, setWorkspace] = useState('');
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('workspace');
    if (id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) setWorkspace(id);
  }, []);
  if (replay) return <Tutorial replay onExit={async () => {
    setReplay(false);
    requestAnimationFrame(() => document.getElementById('replay')?.focus());
    return true;
  }} />;
  return (
    <div className="shell">
      <header className="site-header">
        <Wordmark href="/app" />
        <nav aria-label="Main">
          {workspace ? <a className="btn btn-small btn-quiet" href={`/app/${workspace}`}>Back to workspace</a> : null}
          <a className="btn btn-small btn-quiet" href="/app">All workspaces</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="walkthrough">
        <h1>Settings</h1>
        <section className="preference">
          <div><h2>Account</h2><p className="muted">{email || 'Signed in'}</p></div>
          <SignOut />
        </section>
        <section className="preference">
          <div><h2>Getting started</h2><p className="muted">Review how to connect a repository, trace a change and check a release.</p></div>
          <button id="replay" className="btn btn-accent" onClick={() => setReplay(true)}>Replay tutorial</button>
        </section>
        <section className="preference">
          <div><h2>Repository access</h2><p className="muted">Review what Relay can read. Manage connections in each workspace under Repositories.</p></div>
          <a className="btn btn-quiet" href="/connect">GitHub access</a>
        </section>
      </main>
    </div>
  );
}

export function SettingsScreen() {
  return <BackendProvider><RequireSession next="/app/settings">{user => <Settings email={user.email} />}</RequireSession></BackendProvider>;
}
