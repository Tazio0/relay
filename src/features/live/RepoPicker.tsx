'use client';

import { useEffect, useState } from 'react';
import { uuid } from '../../live/nav.ts';
import { isListing, isProvider, names, providers, consentUrl, type Provider, type Listing, type Choice, type ProviderStatus } from '../../live/providers.ts';
import { useBackend } from './backend.tsx';
import { useText } from '../preferences/Preferences.tsx';
import { ProviderMark } from './SocialLogin.tsx';

type Space = { id: string; name: string; role: string; canConnect: boolean };
type PickerProps = { query?: URLSearchParams; spaces?: Space[]; workspace?: string; canConnect?: boolean };
const errors: Record<string,string> = {
  'selection-changed': 'The repository list changed. Refresh the list and choose a repository again.',
  'invalid-workspace': 'Could not confirm the new workspace. Check your workspace list before retrying.',
  security: 'Verify your email and set up two-step verification in Settings before managing access.',
  session: 'Your session expired. Sign in again.',
  role: 'You need permission to connect repositories in this workspace.',
  'rate-limit': 'The provider is busy. Try again in a few minutes.',
  configuration: 'Repository access is unavailable on this server.',
  'read-failed': 'Could not read this repository. Check your access and refresh the list.',
};

export async function providerRequest(provider: Provider, body: Record<string, unknown>, signal?: AbortSignal) {
  const r = await fetch('/api/providers/' + provider, { signal, method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  const result = await r.json().catch(() => null);
  if (r.status === 429) throw new Error('rate-limit');
  if (!r.ok) throw new Error(typeof result?.error === 'string' ? result.error : 'read-failed');
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('read-failed');
  return result;
}

export function RepositorySetup({ children }: { children: React.ReactNode }) {
  const { session, refreshSession } = useBackend();
  const t = useText();
  const [check, setCheck] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle');
  if (session.status !== 'signed-in') return null;
  const { emailVerified, twoFactorEnabled } = session.user;
  if (emailVerified && twoFactorEnabled) return <>{children}</>;
  const instructions = emailVerified
    ? 'Connecting a repository requires an authenticator in Relay, even if you sign in with GitHub.'
    : twoFactorEnabled
      ? 'Verify your email in Relay before connecting a repository.'
      : 'Verify your email in Relay, then set up an authenticator before connecting a repository.';

  async function checkStatus() {
    if (check === 'pending') return;
    setCheck('pending');
    try {
      await refreshSession();
      setCheck('done');
    } catch {
      setCheck('failed');
    }
  }

  return <div className="notice warn stack">
    <ol className="setup-steps" aria-label={t('Repository setup')}>
      <li>{t('Email verification')} <strong>{t(emailVerified ? 'Done' : 'Required')}</strong></li>
      <li>{t('Authenticator')} <strong>{t(twoFactorEnabled ? 'Done' : 'Required')}</strong></li>
    </ol>
    <p>{t(instructions)}</p>
    <a href="/app/settings?setup=repository" target="_blank" rel="noopener noreferrer">{t('Open security settings in a new tab')}</a>
    <p>{t('Return to this tab after setup to finish connecting.')}</p>
    <button type="button" className="btn btn-small" disabled={check === 'pending'} onClick={() => void checkStatus()}>{t('Check verification status')}</button>
    <span role="status">
      {check === 'pending' && t('Checking verification status…')}
      {check === 'done' && t('Setup is still incomplete. Follow the steps above, then check again.')}
      {check === 'failed' && t('Could not check verification status. Try again.')}
    </span>
  </div>;
}

export function RepoPicker(props: PickerProps) {
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [provider, setProvider] = useState<Provider | null>(null);
  const t = useText();
  useEffect(() => {
    let active = true;
    const wanted = (props.query ?? new URLSearchParams(location.search)).get('pick');
    if (isProvider(wanted)) setProvider(wanted);
    void fetch('/api/providers', {cache:'no-store'}).then(r => r.json()).then(h => { if (active) setStatus(h); })
      .catch(() => { if (active) setStatus({github:false}); });
    return () => { active=false; };
  }, [props.query]);
  if (!status || (!provider && !providers.some(p => status[p]))) return null;
  return <section className="card stack picker" aria-label={t('Choose a repository')}>
    <h2>{t('Choose a repository')}</h2>
    <div className="btn-row">{providers.map(p => <button type="button" key={p} className="btn btn-quiet" disabled={!status[p]}
      aria-pressed={p===provider} onClick={()=>setProvider(p)}><ProviderMark />{names[p]}</button>)}</div>
    {provider && (status[provider] ? <Browser key={provider} provider={provider} {...props}/> :
      <p role="status">{t('Repository access is unavailable on this server.')}</p>)}
  </section>;
}

function Browser({ provider, query, workspace, spaces, canConnect }: PickerProps & {provider: Provider}) {
  const t = useText();
  const { api, session } = useBackend();
  const [listing,setListing] = useState<Listing | null>(null);
  const [page,setPage] = useState(1);
  const [accountPage,setAccountPage] = useState(1);
  const [installation,setInstallation] = useState<number>();
  const [revision,setRevision] = useState(0);
  const [search,setSearch] = useState('');
  const [visibility,setVisibility] = useState('all');
  const [findNext,setFindNext] = useState(0);
  const [error,setError] = useState('');
  const [auth,setAuth] = useState(false);
  const [busy,setBusy] = useState(false);
  const [selected,select] = useState<Choice | null>(null);
  const [target,setTarget] = useState(workspace ?? '');
  const [name,setName] = useState('');
  const [display,setDisplay] = useState('');
  const [created,setCreated] = useState('');
  const eligible = spaces?.filter(s => s.canConnect && (s.role==='owner' || s.role==='lead')) ?? [];
  useEffect(() => {
    let active = true;
    setAuth(false); setListing(null); setError(''); select(null);
    void providerRequest(provider,{ action:'list',page,installation,accountPage }).then(data => {
      if (!active) return;
      if (isListing(data)) setListing(data);
      else setError('read-failed');
    }).catch(e => {
      if (!active) return;
      if (e instanceof Error && e.message === 'authorize') setAuth(true);
      else setError(e instanceof Error && e.message ? e.message : 'read-failed');
    });
    return () => {active=false;};
  },[provider,page,installation,accountPage,revision]);
  async function authorize() {
    setBusy(true); setError('');
    try {
      const data = await providerRequest(provider,{action:'authorize', workspace});
      const url = consentUrl(provider,data.url);
      if (url) { window.location.assign(url); return; }
    } catch { /* A failed attempt is retryable. */ }
    setBusy(false); setError('read-failed');
  }
  const blocked = workspace && !canConnect;
  const canSubmit = !busy && !blocked && session.status === 'signed-in' && session.user.emailVerified
    && session.user.twoFactorEnabled && Boolean(target || (name.trim() && display.trim()));
  async function add() {
    if (!selected || !listing || !canSubmit) return;
    setBusy(true); setError('');
    try {
      let id=target;
      if (!id) {
        const result = await api.createWorkspace(name.trim(),display.trim());
        if (!result.ok) { setError(result.error.code === 'invalid-workspace' ? 'invalid-workspace' : 'create'); return; }
        id=result.data;
        setCreated(id); setTarget(id);
      }
      if (!uuid.test(id)) throw new Error('create');
      const saved = await providerRequest(provider,{ action:'connect', workspace:id, page, installation:listing.installation, accountPage, id:selected.id });
      const params = new URLSearchParams({ tab: 'repositories', added: provider });
      if (typeof saved.id === 'string' && uuid.test(saved.id)) {
        params.set('inspect', saved.id);
        params.set('tab', 'diagrams');
      }
      if (saved.scan === 'retry') params.set('scan', 'retry');
      window.location.assign('/app/' + encodeURIComponent(id) + '?' + params.toString());
    } catch (e) {
      if (e instanceof Error && e.message === 'authorize') {select(null);setListing(null);setAuth(true);}
      else if (e instanceof Error && e.message === 'selection-changed') {
        select(null); setListing(null); setError('selection-changed');
      } else setError(e instanceof Error && e.message ? e.message : 'read-failed');
    } finally {setBusy(false);}
  }
  const repos = listing?.repos.filter(repo => (visibility==='all' || repo.visibility===visibility)
    && repo.name.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  // Keep results tied to a provider page so connection can revalidate the same selection.
  useEffect(()=>{
    if (!findNext) return;
    if (error || auth || repos.length || (listing && (!listing.more || page>=findNext))) { setFindNext(0); return; }
    if (listing) {setListing(null); setPage(n=>n+1);}
  },[findNext,listing,error,auth,repos.length,page]);
  const chooseAccount = (id?: number) => { setInstallation(id); setPage(1); };
  return <>
    {auth && <div className="stack">
      {(query ?? new URLSearchParams(location.search)).get('consent')==='failed' && <p role="alert">{t('Access was not granted. You can try again.')}</p>}
      <p className="muted">{t('Allow Relay to list repositories you can access through the GitHub App.')}</p>
      <button type="button" className="btn btn-accent" disabled={busy} onClick={()=>void authorize()}>{t('Allow access on')} {names[provider]}</button>
    </div>}
    {error && <div className="notice err" role="alert">{t(error==='create' ? 'Could not create the workspace. Check its name.' : errors[error] ?? errors['read-failed']!)}{' '}
      <button type="button" className="rowbtn" disabled={selected ? !canSubmit : busy}
        onClick={()=>selected ? void add() : setRevision(n=>n+1)}>{t('Try again')}</button></div>}
    {!listing && !error && !auth && <p role="status">{t('Loading repositories…')} {page}
      {findNext>0 && <button type="button" className="rowbtn" onClick={()=>setFindNext(0)}>Stop search</button>}</p>}
    {listing && <>
      {listing.accounts && listing.accounts.length>0 && <label>{t('Account')} <select disabled={busy} value={listing.installation} onChange={e=>chooseAccount(Number(e.target.value))}>
        {listing.accounts.map(a=><option key={a.id} value={a.id}>{a.login}</option>)}
      </select></label>}
      {(listing.moreAccounts || accountPage>1) && <div className="btn-row">{[-1,1].map(n=><button type="button" className="btn btn-small" key={n}
        disabled={busy || (n===1 ? !listing.moreAccounts : accountPage===1)} onClick={()=>{chooseAccount();setAccountPage(v=>v+n);}}>{t(n===1?'More accounts':'Previous accounts')}</button>)}</div>}
      <div className="row picker-search">
        <input disabled={busy} type="search" aria-label={t('Filter this page')} placeholder={t('Filter this page')} value={search} onChange={e=>{select(null);setError('');setSearch(e.target.value);}}/>
        <select disabled={busy} aria-label={t('Visibility')} value={visibility} onChange={e=>{select(null);setError('');setVisibility(e.target.value);}}>
          <option value="all">All visibility</option>{['public','internal','private'].map(v=><option key={v} value={v}>{t(v)}</option>)}
        </select>
        <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={()=>setRevision(n=>n+1)}>{t('Refresh list')}</button>
      </div>
      <div className="repo-list">{repos.map(repo=><button type="button" aria-pressed={selected?.id===repo.id} key={repo.id} disabled={busy} onClick={()=>{select(repo);setError('');setName(repo.name.split('/').at(-1)!.slice(0,80));}}>
        <span><b>{repo.name}</b><small>{repo.branch}</small></span><small>{t(repo.visibility)}</small></button>)}
        {!repos.length && <p role="status">{t('No repositories on this page.')}</p>}
      </div>
      <div className="btn-row">
        <small className="muted">Page {page}</small>
        {listing.more && !findNext && (search.trim() || visibility!=='all') && <button type="button" disabled={busy} className="btn btn-small"
          onClick={()=>{setListing(null);setPage(n=>n+1);setFindNext(page+5);}}>Search next 5 pages</button>}
        {listing.installUrl && <a className="btn btn-small btn-quiet" href={listing.installUrl} target="_blank" rel="noopener noreferrer">{t('Manage GitHub App access')}</a>}
        {page>1 && <button type="button" className="btn btn-small" disabled={busy} onClick={()=>setPage(v=>v-1)}>{t('Previous')}</button>}
        {listing.more && <button type="button" className="btn btn-small" disabled={busy} onClick={()=>setPage(v=>v+1)}>{t('Next page')}</button>}
      </div>
      {selected && <div className="stack picker-choice">
        <b>{selected.name}</b>
        {!workspace && <label>{t('Workspace')} <select value={target} disabled={busy} onChange={e=>setTarget(e.target.value)}>
          <option value="">{t('Create a workspace')}</option>
          {created && <option value={created}>{t('New workspace')}</option>}
          {eligible.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
        </select></label>}
        {!target && <>
          <label>{t('Workspace name')} <input disabled={busy} type="text" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
          <label>{t('What should your team call you?')} <input disabled={busy} type="text" maxLength={60} value={display} onChange={e=>setDisplay(e.target.value)}/></label>
        </>}
        {blocked ? <p>{t('Use Confirm my own access on GitHub below.')}</p> : <RepositorySetup>
          <button type="button" className="btn btn-accent" disabled={!canSubmit} onClick={()=>void add()}>
            {t(busy ? 'Working…' : target ? 'Connect repository' : 'Create workspace and connect')}
          </button></RepositorySetup>}
      </div>}
    </>}
  </>;
}
