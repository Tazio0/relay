'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { STATE_WORDS } from '../../../domain/coverage.ts';
import { effectiveSources, memberName, releaseModel } from '../../../live/derive.ts';
import { StatePill } from '../../ui/primitives.tsx';
import { when, type Ctx } from '../common.tsx';

export function Overview({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap, analysis, openChanges } = c;
  const repos = effectiveSources(snap, c.now);
  const worst = repos.map((r) => r.summary);
  const empty = snap.resources.length === 0 && snap.repositories.length === 0;
  const approved = new Set(snap.plans.filter(p => p.status === 'approved').map(p => p.id));
  const currentTasks = snap.tasks.filter(t => approved.has(t.plan_id));
  const openTasks = currentTasks.filter((t) => t.status === 'todo' || t.status === 'doing').length;
  const lead = snap.me.role === 'owner' || snap.me.role === 'lead';

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("What changed after we marked it done?")}</h2>
      {empty ? (
        <div className="card stack">
          <p style={{ margin: 0 }}>{tr("This workspace is empty. Relay can only say what to check again once it knows what depends on what.")}</p>
          <ul className="muted" style={{ margin: 0 }}>
            <li>{lead ? <button type="button" className="rowbtn" onClick={() => c.go('repositories')}>{tr("Connect a repository or import a manifest")}</button> : tr('Ask a lead to connect a repository or import a manifest.')}</li>
          </ul>
        </div>
      ) : (
        <div className="card stack" aria-labelledby="ov-impact">
          <h3 id="ov-impact" style={{ margin: 0 }}>{tr("Needs checking again")}</h3>
          <p style={{ margin: 0 }} data-testid="live-impact-summary">{openChanges.length === 0 ? 'No changes in the last 14 days.' : analysis.summary}</p>
          {analysis.affected.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {analysis.affected.slice(0, 6).map((a) => (
                <li key={a.id}><b>{a.label}</b> <StatePill state={a.confidence === 'confirmed' ? tr('confirmed') : tr('inferred')} /> <span className="muted small">{a.reason}</span></li>
              ))}
            </ul>
          ) : null}
          {analysis.affected.length > 6 ? <p className="muted small" style={{ margin: 0 }}>{tr("and")} {analysis.affected.length - 6} {tr("more.")}</p> : null}
          <div className="btn-row"><button type="button" className="btn btn-small" onClick={() => c.go('impact')}>{tr("See the full impact")}</button></div>
        </div>
      )}

      <div className="grid grid-3">
        <section className="card" aria-labelledby="ov-sources">
          <h3 id="ov-sources" style={{ marginTop: 0 }}>{tr("Sources")}</h3>
          {repos.length === 0 ? <p className="muted">{tr("No repository is connected.")}</p> : (
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {repos.map((r) => <li key={r.repo.id}><span className="mono small">{r.repo.full_name}</span> <span title={STATE_WORDS[r.summary].label}>{STATE_WORDS[r.summary].shape} {STATE_WORDS[r.summary].label}</span></li>)}
            </ul>
          )}
          {worst.some((s) => s !== 'current') ? <p className="muted small">{tr("Something is not current. Open Repositories to see what and what to do.")}</p> : null}
        </section>
        <section className="card" aria-labelledby="ov-releases">
          <h3 id="ov-releases" style={{ marginTop: 0 }}>{tr("Releases")}</h3>
          {snap.releases.length === 0 ? <p className="muted">{tr("No release yet.")}</p> : (
            <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
              {snap.releases.map((r) => {
                const m = releaseModel(snap, r.id, analysis);
                return <li key={r.id}><b>{r.name}</b> {m && !m.restricted ? <StatePill state={m.readiness.status} /> : <span className="muted small">some inputs are hidden from you</span>}</li>;
              })}
            </ul>
          )}
          <div className="btn-row"><button type="button" className="btn btn-small btn-quiet" onClick={() => c.go('releases')}>{tr("Open releases")}</button></div>
        </section>
        <section className="card" aria-labelledby="ov-work">
          <h3 id="ov-work" style={{ marginTop: 0 }}>{tr("Recovery work")}</h3>
          <p style={{ margin: 0 }}>{openTasks} {tr("open")} {openTasks === 1 ? 'task' : 'tasks'}, {currentTasks.filter((t) => t.status === 'done').length} {tr("done.")}</p>
          <div className="btn-row"><button type="button" className="btn btn-small btn-quiet" onClick={() => c.go('workboard')}>{tr("Open the workboard")}</button></div>
        </section>
      </div>

      <section className="card" aria-labelledby="ov-activity">
        <h3 id="ov-activity" style={{ marginTop: 0 }}>{tr("Recent activity")}</h3>
        {snap.activity.length === 0 ? <p className="muted">{tr("Nothing yet.")}</p> : (
          <ul className="timeline">
            {snap.activity.slice(0, 10).map((a) => <li key={a.id}><time>{when(a.created_at)}</time> {a.summary} {a.actor ? <span className="muted small">{tr("by")} {memberName(snap, a.actor)}</span> : null}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}
