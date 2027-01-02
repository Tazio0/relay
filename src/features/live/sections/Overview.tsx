'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { STATE_WORDS } from '../../../domain/coverage.ts';
import { BranchBadge } from '../BranchInspector.tsx';
import { effectiveSources, memberName, releaseModel } from '../../../live/derive.ts';
import { Icon } from '../../ui/Icon.tsx';
import { StatePill } from '../../ui/primitives.tsx';
import { when, type Ctx } from '../common.tsx';

export function Overview({ c, startImport }: { c: Ctx; startImport: () => void; openTool: (tool: 'palette' | 'shortcuts') => void }) {
  const tr = useText();
  const { snap, analysis, openChanges } = c;
  const repos = effectiveSources(snap, c.now);
  const worst = repos.map((r) => r.summary);
  const empty = snap.resources.length === 0 && snap.repositories.length === 0;
  const approved = new Set(snap.plans.filter(p => p.status === 'approved').map(p => p.id));
  const currentTasks = snap.tasks.filter(t => approved.has(t.plan_id));
  const openTasks = currentTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const canImport = ['owner', 'lead'].includes(snap.me.role);

  return (
    <div className="overview">
      <div className="row between overview-title">
        <h2 id="section-heading" tabIndex={-1}>{tr("Overview")}</h2>
      </div>
      {snap.expiredAccess && <section className="card stack" role="status">
        <h3>{tr('Your repository access check expired.')}</h3>
        <p className="muted">{tr('Private details are hidden. Confirm access with your provider to see them again.')}</p>
        <div className="btn-row">
          <button type="button" className="btn btn-accent" onClick={() => c.go('repositories')}>{tr('Review repository access')}</button>
        </div>
      </section>}
      <div className="overview-columns">
      <div className="overview-primary">
        {!empty && <section className="card stack" aria-labelledby="ov-releases">
          <h3 id="ov-releases" style={{ marginTop: 0 }}>{tr("Releases")}</h3>
          {snap.releases.length === 0 ? <p className="muted">{tr("No release yet.")}</p> : (
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {snap.releases.map((r) => {
                const m = releaseModel(snap, r.id, analysis,c.now.getTime());
                return <li key={r.id}><b>{r.name}</b> {m && !m.restricted ? <><StatePill state={m.readiness.status} /> <span className="muted small">{m.readiness.headline}</span></> : <span className="muted small">some inputs are hidden from you</span>}</li>;
              })}
            </ul>
          )}
          <div className="btn-row"><button type="button" className="btn btn-small btn-accent" onClick={() => c.go('releases')}>{tr("Open releases")}</button></div>
        </section>}

      {empty && snap.expiredAccess ? null : empty ? (
        <section className="start-here">
          <Icon name="branch" size={29}/>
          <div>
            <h3>{tr('This workspace is empty.')}</h3>
            {canImport ? <>
              <p>{tr('Connect a repository or import a manifest to see which work a change affects.')}</p>
              <div className="btn-row">
                {snap.me.can_connect_repos && <button type="button" className="btn btn-accent" onClick={()=>c.go('repositories')}><Icon name="repo"/> {tr('Add a repository')}</button>}
                <button type="button" className="btn" onClick={startImport}><Icon name="file"/> {tr('Import manifest')}</button>
              </div>
            </> : <p>{tr('Ask a lead to connect a repository or import a manifest.')}</p>}
          </div>
        </section>
      ) : (
        <div className="card stack" aria-labelledby="ov-impact">
          <h3 id="ov-impact" style={{ margin: 0 }}>{tr("Needs checking again")}</h3>
          <p style={{ margin: 0 }} data-testid="live-impact-summary">{openChanges.length === 0 ? 'No changes in the last 14 days.' : analysis.summary}</p>
          {analysis.affected.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {analysis.affected.slice(0, 6).map((a) => (
                <li key={a.id}><b>{a.label}</b> <StatePill state={a.confidence} /> <span className="muted small">{a.reason}</span></li>
              ))}
            </ul>
          ) : null}
          {analysis.affected.length > 6 ? <p className="muted small" style={{ margin: 0 }}>{tr("and")} {analysis.affected.length - 6} {tr("more.")}</p> : null}
          <div className="btn-row"><button type="button" className="btn btn-small" onClick={() => c.go('impact')}>{tr("See the full impact")}</button><button type="button" className="btn btn-small" onClick={() => c.go('recovery')}>{tr("Recovery")}</button></div>
        </div>
      )}

      {c.selectedId && <nav className="overview-links" aria-label={tr('Repository tools')}>
        <button type="button" className="rowbtn" onClick={() => c.go('diagrams')}>{tr('View diagrams')}</button>
        <button type="button" className="rowbtn" onClick={() => c.go('pipelines')}>{tr('View pipelines')}</button>
        <button type="button" className="rowbtn" onClick={() => c.go('members')}>{tr('Team members')}</button>
      </nav>}
      {!!snap.monitors?.length && <section className="card stack readiness-panel" aria-label={tr('Branch readiness')}>
        <h3 className="row"><Icon name="branch"/>{tr('Branch readiness')}</h3>
        {snap.monitors.map(m=><div key={m.repository_id} className="row between readiness-row">
          <span className="mono small readiness-ref">{snap.repositories.find(r=>r.id===m.repository_id)?.full_name} / {m.branch}</span>
          <BranchBadge monitor={m} now={c.now}/>
        </div>)}
        <button className="rowbtn" type="button" onClick={()=>c.go('repositories')}>{tr('Inspect evidence')}</button>
      </section>}
      <section className="activity-stream" aria-labelledby="ov-activity">
        <h3 id="ov-activity" style={{ marginTop: 0 }}>{tr("Recent activity")}</h3>
        {snap.activity.length === 0 ? <p className="muted">{tr("Nothing yet.")}</p> : (
          <ul className="timeline">
            {snap.activity.slice(0, 5).map((a) => <li key={a.id}><time>{when(a.created_at)}</time> {a.summary} {a.actor ? <span className="muted small">{tr("by")} {memberName(snap, a.actor)}</span> : null}</li>)}
          </ul>
        )}
      </section>
      </div>
      <aside className="overview-aside">
        {repos.length > 0 && <section aria-labelledby="ov-sources">
          <h3 id="ov-sources" style={{ marginTop: 0 }}>{tr("Sources")}</h3>
          {repos.length === 0 ? <p className="muted">{tr("No repository is connected.")}</p> : (
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {repos.map((r) => <li key={r.repo.id}><span className="mono small">{r.repo.full_name}</span> <span title={STATE_WORDS[r.summary].label}>{STATE_WORDS[r.summary].shape} {STATE_WORDS[r.summary].label}</span></li>)}
            </ul>
          )}
          {worst.some((s) => s !== 'current') ? <p className="muted small">{tr("Something is not current. Open Repositories to see what and what to do.")}</p> : null}
        </section>}
        {!empty && <section aria-labelledby="ov-work">
          <h3 id="ov-work" style={{ marginTop: 0 }}>{tr("Recovery work")}</h3>
          <p style={{ margin: 0 }}>{openTasks} {tr("open")} {openTasks === 1 ? 'task' : 'tasks'}, {currentTasks.filter((t) => t.status === 'done').length} {tr("done.")}</p>
          <div className="btn-row"><button type="button" className="btn btn-small btn-quiet" onClick={() => c.go('workboard')}>{tr("Open the workboard")}</button></div>
        </section>}
        {empty&&snap.me.role==='owner'&&<button className="rowbtn" onClick={()=>c.go('members')}><Icon name="link"/>{tr('Invite teammates')}</button>}
      </aside>
      </div>
    </div>
  );
}
