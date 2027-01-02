'use client';

import { useText } from '../preferences/Preferences.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { analyze } from '../../domain/analysis.ts';
import { LIMITS, manifestToGraph, mapChangedPaths, parseManifest } from '../../domain/manifest.ts';
import { StatePill, TableWrap } from '../ui/primitives.tsx';
import { ParcelroomChecks } from './ParcelroomChecks.tsx';

const examples = [
  ['Database change', 'db/migrations/rename.sql'],
  ['API change', 'src/orders/total.ts'],
  ['Unmapped file', 'unmapped/example.txt'],
] as const;
const migration = examples[0][1];

export function ManifestImport({ example = '' }: { example?: string }) {
  const reading = useRef(0);
  const tr = useText();
  const [text, setText] = useState(example);
  const [walking, setWalking] = useState(!!example);
  const [paths, setPaths] = useState<string>(example ? migration : '');
  const [showSource, setShowSource] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fileNote, setFileNote] = useState('');
  const [checked, setChecked] = useState(!!example);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const result = useMemo(() => (checked ? parseManifest(text) : null), [checked, text]);
  const mapping = useMemo(() => (result && result.ok ? mapChangedPaths(result.manifest, paths.split('\n')) : null), [result, paths]);
  const singlePath = mapping && !mapping.tooMany && !mapping.rejected.length && !mapping.unmapped.length && mapping.mapped.length === 1
    ? mapping.mapped[0]?.path : undefined;
  const graph = useMemo(() => result?.ok ? manifestToGraph(result.manifest) : null, [result]);
  const labels = useMemo(() => new Map(graph?.resources.map(r => [r.id, r.label])), [graph]);
  const analysis = useMemo(() => {
    if (!graph || !mapping) return null;
    return analyze({
      resources: graph.resources,
      dependencies: graph.dependencies,
      changes: mapping.roots.length
        ? [{ id: 'imported', origin: 'manifest-import', summary: 'Changed paths you entered', type: 'unknown', resources: mapping.roots, unmapped: mapping.unmapped, head: 'imported', observedAt: new Date().toISOString(), coverage: mapping.tooMany || mapping.rejected.length || mapping.unmapped.length ? 'limited' : 'complete' }]
        : [],
    });
  }, [graph, mapping]);

  return (
    <div className={walking ? 'stack parcelroom-example' : 'stack manifest-checker'} data-ready={ready ? 'true' : 'false'}>
      {walking ? (
        <div className="sample-intro">
          <div className="sample-lead">
            <div className="branch-label"><span>{tr('Fictional example')}</span> / Parcelroom</div>
            <h1>{tr('Which commit was green?')}</h1>
            <p>{tr('The team signed off. Then a developer renamed a database column. See who needs to review the change and which checks still count.')}</p>
            <div className="btn-row">
              {result?.ok && <a className="btn btn-accent" href="#p-heading">{tr('View the impact')}</a>}
              <a href="/import">{tr('Start with an empty manifest')}</a>
            </div>
          </div>
          {graph?.policy && (singlePath === migration ? <ParcelroomChecks policy={graph.policy} /> : (
            <div className="sample-checks">
              <h2>{tr('Custom paths')}</h2>
              <p className="muted">{tr('The simulated checks only cover the original database change. Explore the impact of your paths below.')}</p>
              <button type="button" className="btn btn-quiet" onClick={() => setPaths(migration)}>{tr('Restore the database change')}</button>
            </div>
          ))}
        </div>
      ) : <h1>{tr('Check a manifest')}</h1>}

      {walking && <button type="button" className="rowbtn" aria-controls="source" aria-expanded={showSource} disabled={loading}
        onClick={() => setShowSource(!showSource)}>{showSource ? tr('Hide manifest') : tr('Show manifest')}</button>}
      <div id="source" className="stack" hidden={walking && !showSource}>
        <p className="muted">A <code>.relay.json</code> manifest lists your project’s resources and how they depend on each other. Paste it or choose a file, then enter the paths that changed. Relay checks everything in this tab. It never uploads the file, runs its contents or opens links inside it.</p>
        <section className="card" aria-labelledby="m-heading">
          <h2 id="m-heading">{tr("1. The manifest")}</h2>
          <div className="btn-row" style={{ marginBottom: '0.5rem' }}>
            <label className="btn btn-small btn-quiet" style={{ cursor: 'pointer' }}>
              {tr("Choose a file")}
              <input
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={async (e) => {
                  const input = e.currentTarget;
                  const f = input.files?.[0];
                  if (!f) return;
                  input.value = '';
                  const request = ++reading.current;
                  setChecked(false);
                  if (f.size > LIMITS.bytes) {
                    setLoading(false);
                    setFileNote(`That file is ${Math.round(f.size / 1024)} KiB. The limit is ${LIMITS.bytes / 1024} KiB. The text below is unchanged.`);
                    return;
                  }
                  setLoading(true);
                  setFileNote('Reading file…');
                  try {
                    const content = await f.text();
                    if (reading.current !== request) return;
                    setWalking(false);
                    setText(content);
                    setPaths('');
                    setFileNote(`Read ${f.name} in your browser.`);
                    setChecked(true);
                  } catch {
                    if (reading.current === request) setFileNote('Could not read this file. Choose it again or paste the manifest.');
                  } finally {
                    if (reading.current === request) setLoading(false);
                  }
                }}
              />
            </label>
          </div>
          <label htmlFor="manifest-text" className="small muted">{tr("Manifest JSON")}</label>
          <textarea id="manifest-text" value={text} onChange={(e) => {
            reading.current++;
            setLoading(false);
            if (walking) { setWalking(false); setPaths(''); }
            setFileNote('');
            setText(e.target.value);
            setChecked(false);
          }} spellCheck={false} rows={12} placeholder='{ "relay": 1, "project": "…", "resources": […] }' />
          <div className="btn-row" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="btn btn-primary" onClick={() => { setFileNote(''); setChecked(true); }} disabled={loading || !text.trim()}>{tr("Check the manifest")}</button>
            <span role="status" className="small muted">{fileNote}</span>
          </div>
        </section>

        {result ? (
          <section className="card" aria-labelledby="v-heading" aria-live="polite">
            <h2 id="v-heading">{tr("2. Check")}</h2>
            {result.ok ? (
              <p className="notice ok" role="status"><b>{tr("Valid.")}</b> {result.manifest.resources.length} resources, {result.manifest.dependencies.length} {tr("dependencies")}{result.manifest.gates.length ? `, ${result.manifest.gates.length} required checks` : ''}.</p>
            ) : (
              <div className="notice err" role="alert">
                <b>{result.errors.length} problem{result.errors.length === 1 ? '' : 's'} to fix.</b>
                <ul className="tight">
                  {result.errors.map((e, i) => <li key={i}><span className="mono">{tr("line")} {e.line}, column {e.column}</span> {e.path !== '(root)' ? <span className="mono faint">{e.path}</span> : null}: {e.message}</li>)}
                </ul>
              </div>
            )}
            {result.warnings.length ? (
              <details>
                <summary>{result.warnings.length} {tr("warning")}{result.warnings.length === 1 ? '' : 's'}</summary>
                <ul className="tight">{result.warnings.map((w, i) => <li key={i}><span className="mono">{tr("line")} {w.line}</span>: {w.message}</li>)}</ul>
              </details>
            ) : null}
          </section>
        ) : null}
      </div>

      {result && result.ok ? (
        <section className="card" aria-labelledby="p-heading">
          <h2 id="p-heading" tabIndex={-1}>{walking ? tr('What needs review?') : tr('3. What changed?')}</h2>
          {walking && <div className="btn-row sample-paths" role="group" aria-label={tr('Example changes')}>
            {examples.map(([label, path]) => (
              <button key={path} type="button" className="btn btn-small" aria-pressed={(singlePath ?? paths.trim()) === path}
                onClick={() => setPaths(path)}>{tr(label)}</button>
            ))}
          </div>}
          <label htmlFor="changed-paths" className="small muted">Changed file paths, one per line (up to {LIMITS.changedPaths})</label>
          <textarea id="changed-paths" value={paths} onChange={(e) => setPaths(e.target.value)} spellCheck={false} rows={walking ? 2 : 5} />
          {mapping && analysis ? (
            <div className="stack" style={{ marginTop: '0.75rem' }}>
              <p role="status"><b>{!paths.trim() ? tr('Enter a changed file path to see its impact.')
                : !mapping.roots.length
                ? tr('Impact is unknown. No usable path matched a resource.')
                : analysis.summary}</b></p>
              {mapping.unmapped.length ? <p className="notice warn">Not mapped to any resource ({mapping.unmapped.length}): <span className="mono">{mapping.unmapped.slice(0, 20).join(', ')}</span>{mapping.unmapped.length > 20 ? '…' : ''}. These cannot be reported as safe: add a path pattern to the manifest.</p> : null}
              {mapping.rejected.length ? <p className="notice err">Ignored as unusable ({mapping.rejected.length}): <span className="mono">{mapping.rejected.slice(0, 10).join(', ')}</span>. Paths must be relative to the repository root.</p> : null}
              {mapping.tooMany ? <p className="notice err">Only the first {LIMITS.changedPaths} paths were read.</p> : null}
              {analysis.affected.length ? (
                <TableWrap label="Resources that need review (scrolls sideways)">
                  <table className="impact-results">
                    <caption className="sr-only">{tr("Resources that need review")}</caption>
                    <thead><tr><th scope="col">{tr("Resource")}</th><th scope="col">{tr("Evidence")}</th><th scope="col">{tr("Owner")}</th><th scope="col">{tr("Reach")}</th><th scope="col">{tr("Path")}</th></tr></thead>
                    <tbody>
                      {analysis.affected.map((a) => (
                        <tr key={a.id}>
                          <th scope="row">{a.label}</th>
                          <td><StatePill state={a.confidence} /></td>
                          <td data-label={tr("Owner")}>{a.owner ?? '—'}</td>
                          <td data-label={tr("Reach")}>{a.direct ? 'Direct' : `${a.hops} steps`}</td>
                          <td className="small">{a.path.map((id) => labels.get(id) ?? id).join(' → ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ) : null}
              <p className="small faint">{tr("Examined")} {analysis.examinedEdges} relationships. {walking ? tr('This example runs in your browser. No repository is connected.') : 'Connect a repository in a workspace to check real release evidence.'}</p>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
