'use client';

import { LanguageSelect, useText } from '../features/preferences/Preferences.tsx';
import { Wordmark } from '../features/ui/primitives.tsx';
import { Icon } from '../features/ui/Icon.tsx';
import { Trace } from '../features/ui/Trace.tsx';

export default function Home() {
  const t = useText();
  return (
    <div className="shell home">
      <header className="site-header">
        <Wordmark />
        <nav aria-label={t('Main')}>
          <a className="nav-text" href="/connect">{t('Repository access')}</a>
          <a className="btn btn-small" href="/sign-in">{t('Sign in')}</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <div className="landing-copy">
          <div className="branch-label"><Icon name="branch" size={16}/>{t('Release readiness')}</div>
          <h1>{t('What changed after we marked it done?')}</h1>
          <p>{t('Connect a GitHub repository to see its structure, follow a change through your project and check which tests and approvals still apply.')}</p>
          <div className="btn-row">
            <a className="btn btn-accent" href="/import?example=parcelroom">{t('Try without signing in')} <Icon name="arrow"/></a>
            <a className="btn btn-quiet" href="/sign-in?mode=sign-up">{t('Create an account')}</a>
          </div>
        </div>
        <Trace />
      </main>
      <footer className="site-footer row between">
        <a href="/sign-in?next=%2Fapp%23join"><Icon name="space" size={16}/>{t('Join a workspace')}</a>
        <a href="/import"><Icon name="file" size={15}/>{t('Check a manifest locally')} <Icon name="arrow" size={14}/></a>
        <LanguageSelect />
      </footer>
    </div>
  );
}
