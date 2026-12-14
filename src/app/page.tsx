'use client';

import { SocialReturn } from '../features/live/SocialLogin.tsx';
import { QuickPreferences, useText } from '../features/preferences/Preferences.tsx';
import { Wordmark } from '../features/ui/primitives.tsx';
import { Icon } from '../features/ui/Icon.tsx';
import { Trace } from '../features/ui/Trace.tsx';

export default function Home() {
  const t = useText();
  return (
    <div className="shell home">
      <SocialReturn />
      <header className="site-header">
        <Wordmark />
        <nav aria-label={t('Main')}>
          <a className="nav-text" href="/connect">{t('Repository access')}</a>
          <QuickPreferences />
          <a className="btn btn-small" href="/sign-in">{t('Sign in')}</a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <div className="landing-copy">
          <div className="branch-label"><Icon name="branch" size={16}/>{t('Release readiness')}</div>
          <h1>{t('What changed after we marked it done?')}</h1>
          <p>{t('A late commit can put finished work back in question. Trace what it affects and check which approvals still hold before you ship.')}</p>
          <div className="btn-row">
            <a className="btn btn-accent" href="/sign-in?mode=sign-up">{t('Create an account')} <Icon name="arrow"/></a>
            <a className="btn btn-quiet" href="/sign-in?next=%2Fapp%23join">{t('Join a workspace')}</a>
          </div>
        </div>
        <Trace />
      </main>
      <footer className="site-footer row between">
        <span><Icon name="shield" size={16}/>{t('Relay uses read-only repository access.')}</span>
        <a href="/import"><Icon name="file" size={15}/>{t('Check a manifest locally')} <Icon name="arrow" size={14}/></a>
      </footer>
    </div>
  );
}
