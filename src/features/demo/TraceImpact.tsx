'use client';

import { useMemo, useState } from 'react';
import type { Analysis } from '../../domain/analysis.ts';
import { whoCanHelp } from '../../domain/recovery.ts';
import { simulate, nameOf, labelOf } from '../../demo/model.ts';
import { DEPENDENCIES, PEOPLE, RESOURCES } from '../../demo/parcelroom.ts';
import { GraphView } from '../graph/GraphView.tsx';
import { StatePill, TableWrap } from '../ui/primitives.tsx';
import { buildGraphData, pathFor } from './graphData.ts';
import type { SectionProps } from './types.ts';

export function ImpactTable({ analysis, selectedId, onSelect }: { analysis: Analysis; selectedId: string | null; onSelect: (id: string) => void }) {
  if (analysis.affected.length === 0) {
    return <p className="notice" role="status">{analysis.summary}</p>;
  }
  return (
    <TableWrap label="Resources that need review, nearest first (scrolls sideways)">
      <table>
        <caption className="sr-only">Resources that need review, nearest first</caption>
        <thead>
          <tr><th scope="col">Resource</th><th scope="col">Evidence</th><th scope="col">Reach</th><th scope="col">Owner</th><th scope="col">Why it needs review</th></tr>
        </thead>
        <tbody>
          {analysis.affected.map((a) => (
            <tr key={a.id} data-selected={selectedId === a.id} className="selectable">
              <th scope="row" style={{ textTransform: 'none', letterSpacing: 0, fontSize: '0.95rem', background: 'transparent', color: 'var(--ink)' }}>
                <button type="button" className="rowbtn" onClick={() => onSelect(a.id)} aria-pressed={selectedId === a.id}>{a.label}</button>
              </th>
              <td><StatePill state={a.confidence} /></td>
              <td>{a.direct ? 'Direct' : `${a.hops} steps`}</td>
              <td>{nameOf(a.owner)}</td>
              <td>{a.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

export function TraceSection({ state, model, dispatch, go }: SectionProps) {
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [simRoot, setSimRoot] = useState<string>('');
  const [mode, setMode] = useState<'graph' | 'list'>('graph');

  const sim = useMemo(() => (simRoot ? simulate(state, simRoot) : null), [state, simRoot]);
  const analysis: Analysis = sim ?? model.analysis;
  const data = useMemo(() => buildGraphData(RESOURCES, model.dependencies, analysis, nameOf), [model.dependencies, analysis]);
  const path = useMemo(() => pathFor(analysis, selectedNode), [analysis, selectedNode]);

  const node = selectedNode ? RESOURCES.find((r) => r.id === selectedNode) ?? null : null;
  const affected = selectedNode ? analysis.affected.find((a) => a.id === selectedNode) ?? null : null;
  const excluded = selectedNode ? analysis.excluded.find((e) => e.resourceId === selectedNode) ?? null : null;
  const edge = selectedEdge ? model.dependencies.find((d) => d.id === selectedEdge) ?? null : null;
  const edgeDecisions = edge ? state.decisions.filter((d) => d.edgeId === edge.id) : [];

  const select = (id: string | null) => {
    setSelectedNode(id);
    setSelectedEdge(null);
  };

  return (
    <div className="stack">
      <h1 id="section-heading" tabIndex={-1}>Dependency graph</h1>
      <p className="muted" role="status">
        {sim ? <><StatePill state="hypothetical" /> If <b>{labelOf(simRoot)}</b> changed, {sim.counts.affected === 0 ? 'nothing in the mapped graph would need checking' : `${sim.counts.affected} resources would need checking`}. This does not change your release.</> : analysis.summary}
      </p>

      <div className="row">
        <label htmlFor="sim-root" className="small">What if a different resource changed?</label>
        <select id="sim-root" value={simRoot} onChange={(e) => { setSimRoot(e.target.value); select(null); }}>
          <option value="">Use the real change</option>
          {RESOURCES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        {sim ? <button type="button" className="btn btn-small btn-quiet" onClick={() => setSimRoot('')}>Clear hypothetical</button> : null}
        <div className="btn-row" role="group" aria-label="View">
          <button type="button" className={`btn btn-small ${mode === 'graph' ? 'btn-primary' : 'btn-quiet'}`} aria-pressed={mode === 'graph'} onClick={() => setMode('graph')}>Graph</button>
          <button type="button" className={`btn btn-small ${mode === 'list' ? 'btn-primary' : 'btn-quiet'}`} aria-pressed={mode === 'list'} onClick={() => setMode('list')}>List</button>
        </div>
      </div>

      {mode === 'graph' ? (
        <GraphView
          nodes={data.nodes}
          edges={data.edges}
          layout={data.layout}
          ariaLabel={`Dependency graph with ${data.nodes.length} resources. Prerequisites are on the left, dependents on the right.`}
          selectedNode={selectedNode}
          selectedEdge={selectedEdge}
          pathNodes={path.nodes}
          pathEdges={path.edges}
          onSelectNode={select}
          onSelectEdge={(id) => { setSelectedEdge(id); setSelectedNode(null); }}
        />
      ) : null}

      <section className="card" aria-labelledby="detail-heading" aria-live="polite">
        <h2 id="detail-heading">{edge ? 'Relationship' : node ? node.label : 'Select a resource or a link'}</h2>
        {!node && !edge ? (
          <p className="muted">Click a resource to see why it is, or is not, on the list. Click a line to inspect a relationship. Try Release v1.0, API documentation and Brand assets.</p>
        ) : null}

        {edge ? (
          <div className="stack">
            <p><b>{labelOf(edge.prerequisite)}</b> → <b>{labelOf(edge.dependent)}</b>: {edge.evidence}</p>
            <dl className="kv small">
              <dt>Status</dt>
              <dd><StatePill state={edge.review.status === 'confirmed' ? 'confirmed' : edge.review.status === 'rejected' || edge.review.status === 'retired' ? 'excluded' : edge.confidence} label={edge.review.status === 'rejected' ? 'Rejected' : edge.review.status === 'retired' ? 'Retired' : undefined} /></dd>
              <dt>Source</dt><dd>{edge.source}{edge.locator ? ` (${edge.locator})` : ''}</dd>
              <dt>Meaning</dt><dd>A change to {labelOf(edge.prerequisite)} can mean {labelOf(edge.dependent)} needs checking again.</dd>
            </dl>
            {edge.confidence === 'inferred' && edge.review.status === 'unreviewed' ? (
              <p className="muted">This link was inferred, not declared. A person should confirm or reject it. Confirming it makes {labelOf(edge.dependent)} a confirmed dependent. Rejecting it removes {labelOf(edge.dependent)} from the list unless another path leads there.</p>
            ) : null}
            <div className="btn-row">
              {edge.review.status === 'unreviewed' && edge.confidence === 'inferred' ? (
                <>
                  <button type="button" className="btn btn-small btn-primary" onClick={() => dispatch({ type: 'decide-edge', edgeId: edge.id, action: 'confirm' })}>Confirm relationship</button>
                  <button type="button" className="btn btn-small" onClick={() => dispatch({ type: 'decide-edge', edgeId: edge.id, action: 'reject', reason: 'Rejected in the sample workspace.' })}>Reject relationship</button>
                </>
              ) : null}
              {edge.review.status !== 'unreviewed' ? (
                <button type="button" className="btn btn-small" onClick={() => dispatch({ type: 'decide-edge', edgeId: edge.id, action: 'restore' })}>Undo decision</button>
              ) : null}
              <button type="button" className="btn btn-small btn-quiet" onClick={() => setSelectedEdge(null)}>Close</button>
            </div>
            {edgeDecisions.length ? (
              <details>
                <summary>Decision history ({edgeDecisions.length})</summary>
                <ul className="tight">{edgeDecisions.map((d, i) => <li key={i}>{nameOf(d.by)} chose to {d.action} at {d.at.replace('T', ' ').replace('Z', ' UTC')}.</li>)}</ul>
              </details>
            ) : null}
          </div>
        ) : null}

        {node && affected ? (
          <div className="stack">
            <div className="row">
              <StatePill state={affected.confidence} />
              <span className="tag">{affected.direct ? 'Direct dependent' : `${affected.hops} steps from the change`}</span>
              <span className="tag">{node.kind}</span>
              {sim ? <StatePill state="hypothetical" /> : null}
            </div>
            <p>{sim ? 'It would need checking' : 'It needs checking'} because of this path, from the changed resource to {node.label}:</p>
            <ol className="tight">
              {affected.steps.map((s, i) => (
                <li key={i}>
                  <b>{labelOf(s.from)}</b> → <b>{labelOf(s.to)}</b>: {s.evidence} <StatePill state={s.confidence} />
                  {s.edgeId ? <> <button type="button" className="rowbtn small" onClick={() => { setSelectedEdge(s.edgeId!); setSelectedNode(null); }}>Inspect</button></> : null}
                </li>
              ))}
            </ol>
            {affected.confidence === 'inferred' ? <p className="muted">Evidence is weaker here: at least one link on the path is inferred, so the whole path is inferred. Confirm the link to strengthen it, or reject it if it is wrong.</p> : <p className="muted">Every link on this path is confirmed.</p>}
            <p className="small">Owner: <b>{nameOf(affected.owner)}</b>.{' '}
              {(() => {
                const h = whoCanHelp(affected.id, RESOURCES, DEPENDENCIES, PEOPLE);
                return h.helpers.length ? <>Could help: {h.helpers.slice(0, 3).map((x) => `${nameOf(x.personId)} (${x.reason.toLowerCase()})`).join('; ')}.</> : h.note;
              })()}
            </p>
          </div>
        ) : null}

        {node && !affected ? (
          <div className="stack">
            {excluded ? (
              <>
                <div className="row"><StatePill state={excluded.reason === 'changed-root' ? 'changed' : 'excluded'} /><span className="tag">{node.kind}</span></div>
                <p>{excluded.detail}</p>
              </>
            ) : analysis.roots.length === 0 ? (
              <p>Nothing has changed, so nothing is marked. {node.label} is part of the mapped graph.</p>
            ) : (
              <p>{node.label} is part of the changed set.</p>
            )}
            {excluded && excluded.reason === 'disconnected' ? <p className="muted">This is a statement about the mapped graph, not a guarantee. Add a link if something does depend on it.</p> : null}
          </div>
        ) : null}
        <div className="btn-row" style={{ marginTop: '0.75rem' }}>
          <button type="button" className="btn btn-primary" onClick={() => go('recovery')} disabled={model.analysis.outcome !== 'affected' && model.analysis.outcome !== 'incomplete'}>Decide what to do</button>
          <button type="button" className="btn btn-quiet" onClick={() => go('impact')}>Open the impact list</button>
        </div>
      </section>

      {mode === 'list' ? <ImpactTable analysis={analysis} selectedId={selectedNode} onSelect={select} /> : null}
    </div>
  );
}

export function ImpactSection({ state, model, go, elapsedMs }: SectionProps & { elapsedMs: number | null }) {
  const [selected, setSelected] = useState<string | null>(null);
  const a = model.analysis;
  return (
    <div className="stack">
      <h1 id="section-heading" tabIndex={-1}>Impact</h1>
      <p role="status">{a.summary}</p>
      <ul className="plain row" aria-label="Counts">
        <li><span className="tag">{a.counts.affected} need review</span></li>
        <li><span className="tag">{a.counts.confirmed} confirmed</span></li>
        <li><span className="tag">{a.counts.inferred} inferred</span></li>
        <li><span className="tag">{a.counts.direct} direct</span></li>
        <li><span className="tag">{a.counts.transitive} indirect</span></li>
      </ul>
      <ImpactTable analysis={a} selectedId={selected} onSelect={(id) => { setSelected(id); go('graph'); }} />
      {a.roots.length > 0 ? (
        <section className="card" aria-labelledby="excl-heading">
          <h2 id="excl-heading">Not on the list, and why</h2>
          {a.excluded.length === 0 ? <p className="muted">Every resource is on the list.</p> : (
            <ul className="plain">
              {a.excluded.map((e) => <li key={e.resourceId}><StatePill state={e.reason === 'changed-root' ? 'changed' : 'excluded'} /> {e.detail}</li>)}
            </ul>
          )}
        </section>
      ) : null}
      <details className="card">
        <summary>How this was computed</summary>
        <dl className="kv small">
          <dt>Changed</dt><dd>{a.rootLabels.length ? a.rootLabels.join(', ') : 'Nothing'}</dd>
          <dt>Examined</dt><dd>{a.examinedEdges} relationships (budget {a.edgeBudget})</dd>
          <dt>Finished</dt><dd>{a.complete ? 'Yes' : `No (${a.stoppedBy})`}</dd>
          <dt>Time</dt><dd>{elapsedMs === null ? 'Measuring…' : `${elapsedMs} ms in this browser`}</dd>
          <dt>Algorithm</dt><dd className="mono">{a.algorithmVersion}</dd>
          <dt>Graph version</dt><dd className="mono">{a.graphFingerprint}</dd>
          <dt>Analysis</dt><dd className="mono">{a.key}</dd>
        </dl>
        <p className="muted small">Dependencies are walked from prerequisite to dependent. A path is confirmed only if every link on it is confirmed. The same inputs always give the same answer, and nothing is scored by a model.</p>
      </details>
      {state.changes.length === 0 ? <p className="muted">Apply the sample migration on the overview to see a real result.</p> : null}
    </div>
  );
}
