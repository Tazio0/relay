import { Wordmark } from '../features/ui/primitives.tsx';

export default function Home() {
  return (
    <div className="shell home">
      <header className="site-header">
        <Wordmark />
        <nav aria-label="Main">
          <a className="btn btn-small btn-quiet" href="/connect">GitHub access</a>
          <a className="btn btn-small btn-primary" href="/sign-in">Sign in</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <section className="hero" aria-labelledby="headline">
          <div>
            <p className="eyebrow">Release readiness</p>
            <h1 id="headline">What changed after we marked it done?</h1>
          </div>
          <div className="hero-intro">
            <p className="lead">Trace a change through your codebase, see which finished work needs another look and verify the commit you plan to ship.</p>
            <div className="btn-row">
              <a className="btn btn-accent" href="/sign-in?mode=sign-up">Create an account</a>
              <a className="btn btn-quiet" href="/sign-in?next=%2Fapp%23join">Join a workspace</a>
            </div>
            <p className="small muted">A short tutorial opens after your first sign-in. Replay it anytime in Settings.</p>
          </div>
        </section>
        <section aria-labelledby="workflow">
          <h2 id="workflow">From a change to a release</h2>
          <ol className="loop">
            <li><b>Connect your work</b><span className="muted">Choose a GitHub repository or import a manifest that describes how your files and services fit together.</span></li>
            <li><b>Trace the impact</b><span className="muted">Follow dependency paths, review suggested links and agree on the tasks needed to address a change.</span></li>
            <li><b>Verify the revision</b><span className="muted">Check the workflow results and sign-offs for the exact commit and branch before releasing.</span></li>
          </ol>
        </section>
      </main>
      <footer className="site-footer row between">
        <span>Relay uses read-only GitHub access.</span>
        <a href="/import">Check a manifest locally</a>
      </footer>
    </div>
  );
}
