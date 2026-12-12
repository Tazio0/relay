import type { Metadata } from 'next';
import { Wordmark } from '../../features/ui/primitives.tsx';

export const metadata: Metadata = { title: 'Sign in' };
export const dynamic = 'force-static';

export default function SignInPage() {
  return (
    <div className="shell">
      <header className="site-header"><Wordmark /><nav aria-label="Main"><a className="btn btn-small btn-quiet" href="/demo">Try the demo</a></nav></header>
      <main id="main" tabIndex={-1} className="stack">
        <h1>Sign in</h1>
        <div className="notice warn" role="status">Accounts are not set up in this deployment yet. The demo needs no account.</div>
        <div className="btn-row"><a className="btn btn-accent" href="/demo">Try the demo</a></div>
      </main>
    </div>
  );
}
