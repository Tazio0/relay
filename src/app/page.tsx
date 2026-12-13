'use client';

import { SocialReturn } from '../features/live/SocialLogin.tsx';
import { QuickPreferences, useText } from '../features/preferences/Preferences.tsx';
import { Wordmark } from '../features/ui/primitives.tsx';

export default function Home() {
  const tr = useText();
  return (
    <div className="shell home">
      <SocialReturn />
      <header className="site-header">
        <Wordmark />
        <nav aria-label={tr("Main")}><QuickPreferences />
          <a className="btn btn-small btn-quiet" href="/connect">{tr("Repository access")}</a>
          <a className="btn btn-small btn-primary" href="/sign-in">{tr("Sign in")}</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <section className="hero" aria-labelledby="headline">
          <div>
            <p className="eyebrow">{tr("Release readiness")}</p>
            <h1 id="headline">{tr("What changed after we marked it done?")}</h1>
          </div>
          <div className="hero-intro">
            <p className="lead">{tr("Trace a change through your codebase, see which finished work needs another look and verify the commit you plan to ship.")}</p>
            <div className="btn-row">
              <a className="btn btn-accent" href="/sign-in?mode=sign-up">{tr("Create an account")}</a>
              <a className="btn btn-quiet" href="/sign-in?next=%2Fapp%23join">{tr("Join a workspace")}</a>
            </div>
            <p className="small muted">{tr("A short tutorial opens after your first sign-in. Replay it anytime in Settings.")}</p>
          </div>
        </section>
        <section aria-labelledby="workflow">
          <h2 id="workflow">{tr("From a change to a release")}</h2>
          <ol className="loop">
            <li><b>{tr("Connect your work")}</b><span className="muted">{tr("Choose a GitHub or GitLab repository or import a manifest that describes how your files and services fit together.")}</span></li>
            <li><b>{tr("Trace the impact")}</b><span className="muted">{tr("Follow dependency paths, review suggested links and agree on the tasks needed to address a change.")}</span></li>
            <li><b>{tr("Verify the revision")}</b><span className="muted">{tr("Check the workflow results and sign-offs for the exact commit and branch before releasing.")}</span></li>
          </ol>
        </section>
      </main>
      <footer className="site-footer row between">
        <span>{tr("Relay uses read-only repository access.")}</span>
        <a href="/import">{tr("Check a manifest locally")}</a>
      </footer>
    </div>
  );
}
