'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { useMemo, useState, type FormEvent } from 'react';
import type { Analysis } from '../../../domain/analysis.ts';
import { whoCanHelp } from '../../../domain/recovery.ts';
import { analyzeLive, memberName, people } from '../../../live/derive.ts';
import type { ChangeRow } from '../../../live/types.ts';
import { buildGraphData, pathFor } from '../../graph/graphData.ts';
import { boundedSelection } from '../../graph/layout.ts';
import { Diagram } from '../Diagram.tsx';
import { GraphView } from '../../graph/GraphView.tsx';
import { StatePill, TableWrap } from '../../ui/primitives.tsx';
import { Field, type Ctx } from '../common.tsx';

const MAX_SHOWN = 150;

function ImpactTable({ analysis, c, onSelect, selectedId }: { analysis: Analysis; c: Ctx; onSelect: (id: string) => void; selectedId: string | null }) {
  const tr = useText();
  if (analysis.affected.length === 0) return <p className="notice" role="status">{analysis.summary}</p>;
  return (
    <TableWrap label={tr("Resources that need review, nearest first (scrolls sideways)")}>
      <table>
        <caption className="sr-only">{tr("Resources that need review, nearest first")}</caption>
        <thead><tr><th scope="col">{tr("Resource")}</th><th scope="col">{tr("Evidence")}</th><th scope="col">{tr("Reach")}</th><th scope="col">{tr("Owner")}</th><th scope="col">{tr("Why it needs review")}</th></tr></thead>
        <tbody>
          {analysis.affected.map((a) => (
            <tr key={a.id} data-selected={selectedId === a.id} className="selectable">
              <th scope="row" style={{ textTransform: 'none', letterSpacing: 0, fontSize: '0.95rem', background: 'transparent', color: 'var(--ink)' }}>
                <button type="button" className="rowbtn" onClick={() => onSelect(a.id)} aria-pressed={selectedId === a.id}>{a.label}</button>
              </th>
              <td><StatePill state={a.confidence} /></td>
              <td className="impact-reach">{a.direct ? 'Direct' : `${a.hops} steps`}</td>
              <td className="impact-owner">{memberName(c.snap, a.owner)}</td>
              <td>{a.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export function GraphSection({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap, model } = c;
  const lead = snap.me.role === 'owner' || snap.me.role === 'lead';
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [simRoot, setSimRoot] = useState('');
  const [mode, setMode] = useState<'graph' | 'list'>('graph');

  const sim = useMemo<Analysis | null>(() => {
    if (!simRoot) return null;
    const fake: ChangeRow = { id: 'hypothetical', repository_id: null, fact_key: 'hypothetical', kind: 'manual', ref: null, head_sha: null, summary: 'Hypothetical change', resource_ids: [simRoot], occurred_at: c.now.toISOString() };
    return analyzeLive(snap, [fake]).analysis;
  }, [simRoot, snap, c.now]);
  const analysis = sim ?? c.analysis;

  const shown = useMemo(() => {
    const priority = [...analysis.roots, ...analysis.affected.map((a) => a.id)];
    return boundedSelection(priority, model.resources.map((r) => r.id).sort(), MAX_SHOWN);
  }, [analysis, model.resources]);
  const data = useMemo(() => {
    const keep = new Set(shown.shown);
    return buildGraphData(model.resources.filter((r) => keep.has(r.id)), model.dependencies.filter((d) => keep.has(d.prerequisite) && keep.has(d.dependent)), analysis, (id) => memberName(snap, id));
  }, [model, shown, analysis, snap]);
  const path = useMemo(() => pathFor(analysis, selectedNode), [analysis, selectedNode]);

  const label = (id: string) => model.resources.find((r) => r.id === id)?.label ?? 'a resource you cannot see';
  const node = selectedNode ? model.resources.find((r) => r.id === selectedNode) ?? null : null;
  const affected = selectedNode ? analysis.affected.find((a) => a.id === selectedNode) ?? null : null;
  const excluded = selectedNode ? analysis.excluded.find((e) => e.resourceId === selectedNode) ?? null : null;
  const edge = selectedEdge ? model.dependencies.find((d) => d.id === selectedEdge) ?? null : null;
  const edgeRow = selectedEdge ? snap.dependencies.find((d) => d.id === selectedEdge) ?? null : null;
  const select = (id: string | null) => { setSelectedNode(id); setSelectedEdge(null); };

  if (model.resources.length === 0) {
    return <div className="stack"><h2 id="section-heading" tabIndex={-1}>{tr("Dependency graph")}</h2><p className="notice" role="status">{tr("There is nothing to draw yet. Connect a repository, or add resources from a manifest, on the Repositories screen.")}</p></div>;
  }

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Dependency graph")}</h2>
      <p className="muted" role="status">
        {sim ? <><StatePill state="hypothetical" /> If <b>{label(simRoot)}</b> changed, {sim.counts.affected === 0 ? 'nothing in the mapped graph would need checking' : `${sim.counts.affected} resources would need checking`}. This does not change any release.</> : analysis.summary}
      </p>
      {model.hiddenLinks > 0 ? <p className="muted small">{model.hiddenLinks} {model.hiddenLinks === 1 ? 'link is' : 'links are'} not drawn because {model.hiddenLinks === 1 ? 'an end of it is' : 'an end of each is'} archived or hidden from you.</p> : null}
      {snap.truncated.length ? <p className="notice warn" role="status">Relay loaded only part of {snap.truncated.join(', ')}. What is not shown is unknown, not unaffected.</p> : null}

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <label htmlFor="live-sim" className="small">{tr("What if a different resource changed?")}</label>
        <select id="live-sim" value={simRoot} onChange={(e) => { setSimRoot(e.target.value); select(null); }}>
          <option value="">{tr("Use the real changes")}</option>
          {model.resources.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        {sim ? <button type="button" className="btn btn-small btn-quiet" onClick={() => setSimRoot('')}>{tr("Clear hypothetical")}</button> : null}
        <div className="btn-row" role="group" aria-label={tr("View")}>
          <button type="button" className={`btn btn-small ${mode === 'graph' ? 'btn-primary' : 'btn-quiet'}`} aria-pressed={mode === 'graph'} onClick={() => setMode('graph')}>{tr("Graph")}</button>
          <button type="button" className={`btn btn-small ${mode === 'list' ? 'btn-primary' : 'btn-quiet'}`} aria-pressed={mode === 'list'} onClick={() => setMode('list')}>{tr("List")}</button>
        </div>
      </div>
      {shown.hidden > 0 && mode === 'graph' ? <p className="muted small" role="status">{tr("Showing")} {shown.shown.length} {tr("of")} {model.resources.length} resources: the changed and affected ones first. The list view has all of them.</p> : null}

      <details>
        <summary>Download component diagram</summary>
        <Diagram drawing={{title:'Workspace components',
          nodes:model.resources.slice(0,50).map(r=>({id:r.id,name:r.label,kind:'component',items:[r.kind]})),
          edges:model.dependencies.map(link=>({from:link.prerequisite,to:link.dependent,kind:'supports'})),
          note:'Prerequisites point to dependent components. '+(model.resources.length>50?'First 50 visible resources.':'Visible resources only.')}}/>
      </details>
      {mode === 'graph' ? (
        <GraphView
          nodes={data.nodes} edges={data.edges} layout={data.layout}
          ariaLabel={`Dependency graph with ${data.nodes.length} resources. Prerequisites are on the left, dependents on the right.`}
          selectedNode={selectedNode} selectedEdge={selectedEdge} pathNodes={path.nodes} pathEdges={path.edges}
          hiddenCount={shown.hidden} onSelectNode={select} onSelectEdge={(id) => { setSelectedEdge(id); setSelectedNode(null); }}
        />
      ) : <ImpactTable analysis={analysis} c={c} selectedId={selectedNode} onSelect={select} />}

      <section className="card" aria-labelledby="live-detail" aria-live="polite">
        <h3 id="live-detail" style={{ marginTop: 0 }}>{edge ? 'Relationship' : node ? node.label : 'Select a resource or a link'}</h3>
        {!node && !edge ? <p className="muted">Click a resource to see why it is, or is not, on the list. Click a line to inspect a relationship.</p> : null}
        {edge && edgeRow ? (
          <div className="stack">
            <p><b>{label(edge.prerequisite)}</b> → <b>{label(edge.dependent)}</b>: {edge.evidence}</p>
            <dl className="kv small">
              <dt>{tr("Status")}</dt><dd><StatePill state={edge.review.status === 'confirmed' ? 'confirmed' : edge.review.status === 'rejected' || edge.review.status === 'retired' ? 'excluded' : edge.confidence} label={edge.review.status === 'rejected' ? 'Rejected' : edge.review.status === 'retired' ? 'Retired' : undefined} /></dd>
              <dt>{tr("Meaning")}</dt><dd>A change to {label(edge.prerequisite)} can mean {label(edge.dependent)} needs checking again.</dd>
            </dl>
            {lead ? (
              <div className="btn-row">
                {edgeRow.status === 'active' && edgeRow.confidence === 'inferred' || edgeRow.status === 'proposed' ? <button type="button" className="btn btn-small btn-primary" disabled={c.busy} onClick={() => void c.act('Relationship confirmed.', c.api.reviewDependency(edgeRow.id, edgeRow.version, 'active', 'confirmed'))}>{tr("Confirm relationship")}</button> : null}
                {edgeRow.status === 'active' || edgeRow.status === 'proposed' ? <button type="button" className="btn btn-small" disabled={c.busy} onClick={() => void c.act('Relationship rejected.', c.api.reviewDependency(edgeRow.id, edgeRow.version, 'rejected'))}>{tr("Reject relationship")}</button> : null}
                {edgeRow.status === 'rejected' || edgeRow.status === 'retired' ? <button type="button" className="btn btn-small" disabled={c.busy} onClick={() => void c.act('Relationship restored.', c.api.reviewDependency(edgeRow.id, edgeRow.version, 'active'))}>{tr("Restore relationship")}</button> : null}
                <button type="button" className="btn btn-small btn-quiet" onClick={() => setSelectedEdge(null)}>{tr("Close")}</button>
              </div>
            ) : <p className="muted small">{tr("Leads and owners review relationships.")}</p>}
          </div>
        ) : null}
        {node && affected ? (
          <div className="stack">
            <div className="row"><StatePill state={affected.confidence} /><span className="tag">{affected.direct ? 'Direct dependent' : `${affected.hops} steps from the change`}</span><span className="tag">{node.kind}</span></div>
            <p>{sim ? 'It would need checking' : 'It needs checking'} because of this path:</p>
            <ol className="tight">
              {affected.steps.map((s, i) => (
                <li key={i}><b>{label(s.from)}</b> → <b>{label(s.to)}</b>: {s.evidence} <StatePill state={s.confidence} />
                  {s.edgeId ? <> <button type="button" className="rowbtn small" onClick={() => { setSelectedEdge(s.edgeId!); setSelectedNode(null); }}>{tr("Inspect")}</button></> : null}</li>
              ))}
            </ol>
            <p className="muted">{affected.confidence === 'inferred' ? 'At least one link on the path is inferred, so the whole path is inferred. Confirm the link, or reject it if it is wrong.' : 'Every link on this path is confirmed.'}</p>
            <p className="small">{tr("Owner:")} <b>{memberName(snap, affected.owner)}</b>.{' '}
              {(() => {
                const h = whoCanHelp(affected.id, model.resources, model.dependencies, people(snap));
                return h.helpers.length ? <>{tr("Could help:")} {h.helpers.slice(0, 3).map((x) => `${memberName(snap, x.personId)} (${x.reason.toLowerCase()})`).join('; ')}.</> : h.note;
              })()}
            </p>
          </div>
        ) : null}
        {node && !affected ? (
          <p>{excluded ? excluded.detail : analysis.roots.length === 0 ? `Nothing has changed, so nothing is marked. ${node.label} is part of the mapped graph.` : `${node.label} is part of the changed set.`}</p>
        ) : null}
        <div className="btn-row" style={{ marginTop: '0.75rem' }}>
          <button type="button" className="btn btn-primary" onClick={() => c.go('recovery')} disabled={c.analysis.outcome !== 'affected' && c.analysis.outcome !== 'incomplete'}>{tr("Decide what to do")}</button>
          <button type="button" className="btn btn-quiet" onClick={() => c.go('impact')}>{tr("Open the impact list")}</button>
        </div>
      </section>
    </div>
  );
}

export function ImpactSection({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap, openChanges } = c;
  const lead = snap.me.role === 'owner' || snap.me.role === 'lead';
  const [off, setOff] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [summary, setSummary] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = useMemo(() => openChanges.filter((ch) => !off.has(ch.id)), [openChanges, off]);
  const result = useMemo(() => {
    const t0 = performance.now();
    const out = analyzeLive(snap, chosen);
    return { ...out, ms: Math.max(0, Math.round((performance.now() - t0) * 10) / 10) };
  }, [snap, chosen]);
  const a = result.analysis;
  async function record(e: FormEvent) {
    e.preventDefault();
    await c.act('Change recorded.', c.api.recordManualChange(snap.workspace.id, summary, picked), () => { setSummary(''); setPicked([]); });
  }

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Impact")}</h2>
      <p role="status" data-testid="live-impact-summary-detail">{chosen.length === 0 ? (openChanges.length ? 'No change is selected.' : 'No changes in the last 14 days.') : a.summary}</p>
      <section className="card stack" aria-labelledby="chg-h">
        <h3 id="chg-h" style={{ margin: 0 }}>{tr("Changes from the last 14 days")}</h3>
        {openChanges.length === 0 ? <p className="muted">{tr("Nothing yet. Changes arrive from connected repositories, or a lead can record one by hand below.")}</p> : (
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {openChanges.map((ch) => (
              <li key={ch.id}>
                <label className="check">
                  <input type="checkbox" checked={!off.has(ch.id)} onChange={() => setOff((s) => { const n = new Set(s); if (n.has(ch.id)) n.delete(ch.id); else n.add(ch.id); return n; })} />
                  <span>{ch.summary ?? ch.kind} <span className="muted small">({ch.kind}, {ch.occurred_at.slice(0, 10)}{ch.resource_ids.length === 0 ? ', touched nothing Relay has mapped' : ''})</span></span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ul className="plain row" aria-label={tr("Counts")}>
        <li><span className="tag">{a.counts.affected} {tr("need review")}</span></li>
        <li><span className="tag">{a.counts.confirmed} {tr("confirmed")}</span></li>
        <li><span className="tag">{a.counts.inferred} {tr("inferred")}</span></li>
        <li><span className="tag">{a.counts.direct} {tr("direct")}</span></li>
        <li><span className="tag">{a.counts.transitive} {tr("indirect")}</span></li>
      </ul>
      <ImpactTable analysis={a} c={c} selectedId={selected} onSelect={(id) => { setSelected(id); c.go('graph'); }} />
      {a.unmapped.length ? <p className="notice warn" role="status">{a.unmapped.length} {tr("changed")} {a.unmapped.length === 1 ? 'item' : 'items'} could not be mapped to a resource, so they are listed here and not dropped: {a.unmapped.slice(0, 5).join('; ')}.</p> : null}
      {a.roots.length > 0 ? (
        <section className="card" aria-labelledby="excl-h">
          <h3 id="excl-h" style={{ marginTop: 0 }}>{tr("Not on the list, and why")}</h3>
          {a.excluded.length === 0 ? <p className="muted">{tr("Every resource is on the list.")}</p> : (
            <ul className="plain">{a.excluded.slice(0, 40).map((e) => <li key={e.resourceId}><StatePill state={e.reason === 'changed-root' ? 'changed' : 'excluded'} /> {e.detail}</li>)}</ul>
          )}
          {a.excluded.length > 40 ? <p className="muted small">{tr("and")} {a.excluded.length - 40} {tr("more.")}</p> : null}
        </section>
      ) : null}
      <details className="card">
        <summary>{tr("How this was computed")}</summary>
        <dl className="kv small">
          <dt>{tr("Changed")}</dt><dd>{a.rootLabels.length ? a.rootLabels.join(', ') : 'Nothing'}</dd>
          <dt>{tr("Examined")}</dt><dd>{a.examinedEdges} relationships (budget {a.edgeBudget})</dd>
          <dt>{tr("Finished")}</dt><dd>{a.complete ? 'Yes' : `No (${a.stoppedBy === 'none' ? 'part of the graph was not loaded' : a.stoppedBy})`}</dd>
          <dt>{tr("Time")}</dt><dd>{result.ms} ms in this browser</dd>
          <dt>{tr("Algorithm")}</dt><dd className="mono">{a.algorithmVersion}</dd>
          <dt>{tr("Analysis")}</dt><dd className="mono">{a.key}</dd>
        </dl>
        <p className="muted small">Dependencies are walked from prerequisite to dependent. A path is confirmed only if every link on it is confirmed. The same inputs always give the same answer, and nothing is scored by a model.</p>
      </details>
      {lead ? (
        <form className="card stack" onSubmit={record} aria-labelledby="manual-h">
          <h3 id="manual-h" style={{ margin: 0 }}>{tr("Record a change by hand")}</h3>
          <p className="muted" style={{ margin: 0 }}>For something Relay cannot see, such as a change made outside a connected repository.</p>
          <Field label={tr("What changed")}><input type="text" maxLength={280} value={summary} onChange={(e) => setSummary(e.target.value)} style={{ width: '100%' }} /></Field>
          <Field label={tr("Which resources changed")} hint={tr("(hold Ctrl or Cmd to pick several)")}>
            <select multiple size={Math.min(8, Math.max(3, snap.resources.length))} value={picked} onChange={(e) => setPicked([...e.target.selectedOptions].map((o) => o.value))} style={{ width: '100%' }}>
              {snap.resources.filter((r) => r.archived_at === null).map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </Field>
          <div className="btn-row"><button type="submit" className="btn btn-accent" disabled={c.busy || !summary.trim() || picked.length === 0}>{tr("Record change")}</button></div>
        </form>
      ) : <p className="muted small">{tr("Leads and owners can record a change by hand.")}</p>}
    </div>
  );
}
