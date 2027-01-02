'use client';

export default function WorkspaceError({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="stack">
      <h1>Relay couldn’t show this page</h1>
      <p role="alert">Try loading the page again. If you just saved a change, check its status before repeating it.</p>
      <div className="btn-row">
        <button type="button" className="btn" onClick={reset}>Try again</button>
        <a className="btn btn-quiet" href="/app">Back to workspaces</a>
      </div>
    </main>
  );
}
