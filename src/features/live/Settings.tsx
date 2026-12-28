'use client';

import { Commands } from './Commands.tsx';
import { Appearance, useText } from '../preferences/Preferences.tsx';
import { useEffect, useState } from 'react';
import { Wordmark } from '../ui/primitives.tsx';
import { BackendProvider, RequireSession, SignOut, useBackend } from './backend.tsx';
import { Devices } from './Devices.tsx';
import { LoginMethods } from './SocialLogin.tsx';
import { Tutorial } from './Tutorial.tsx';

function Settings({ email }: { email: string }) {
  const tr = useText();
  const { session } = useBackend();
  const setupMessage = session.status === 'signed-in' && !session.user.emailVerified
    ? 'Choose “Send verification email” below, then follow the link in your inbox.'
    : 'After saving your backup codes, return to the repository tab to finish connecting.';
  const [replay, setReplay] = useState(false);
  const [setup, setSetup] = useState(false);
  const [workspace, setWorkspace] = useState('');
  useEffect(() => {
    setSetup(new URLSearchParams(location.search).get("setup") === "repository");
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
        <nav aria-label={tr("Main")}><Commands settings />
          {workspace ? <a className="btn btn-small btn-quiet" href={`/app/${workspace}`}>{tr("Back to workspace")}</a> : null}
          <a className="btn btn-small btn-quiet" href="/app">{tr("All workspaces")}</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="walkthrough settings-page">
        <h1>{tr("Settings")}</h1>
        {setup ? <p>{tr(setupMessage)}</p> : <Appearance />}
        <Devices />
        <LoginMethods />
        {setup && <Appearance />}
        {workspace && <section className="preference">
          <div><h2>{tr('AI assistant')}</h2><p className="muted">{tr('Ask with your API key or connect an MCP agent for this workspace.')}</p></div>
          <a className="btn" href={`/app/${workspace}?assistant=open`}>{tr('Open assistant')}</a>
        </section>}
        {workspace && <section className="preference">
          <div><h2>{tr('Notifications')}</h2><p className="muted">{tr('Choose events and repositories for this workspace.')}</p></div>
          <a className="btn" href={`/app/${workspace}?inbox=settings`}>{tr('Notification settings')}</a>
        </section>}
        <section className="preference">
          <div><h2>{tr("Account")}</h2><p className="muted">{email || 'Signed in'}</p></div>
          <SignOut />
        </section>
        <section className="preference">
          <div><h2>{tr("Getting started")}</h2><p className="muted">{tr("Review how to connect a repository, trace a change and check a release.")}</p></div>
          <button id="replay" className="btn btn-accent" onClick={() => setReplay(true)}>{tr("Replay tutorial")}</button>
        </section>
        <section className="preference">
          <div><h2>{tr("Repository access")}</h2><p className="muted">{tr("Review what Relay can read. Manage connections in each workspace under Repositories.")}</p></div>
          <a className="btn btn-quiet" href="/connect">{tr("Repository access")}</a>
        </section>
      </main>
    </div>
  );
}

export function SettingsScreen() {
  return <BackendProvider><RequireSession next="/app/settings">{user => <Settings email={user.email} />}</RequireSession></BackendProvider>;
}
