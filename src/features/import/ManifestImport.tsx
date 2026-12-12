'use client';

import { useEffect, useMemo, useState } from 'react';
import { analyze } from '../../domain/analysis.ts';
import { LIMITS, manifestToGraph, mapChangedPaths, parseManifest } from '../../domain/manifest.ts';
import { StatePill, TableWrap } from '../ui/primitives.tsx';

type Example = { id: string; label: string; text: string; paths: string };

export function ManifestImport({ examples }: { examples: Example[] }) {
  const [text, setText] = useState('');
  const [paths, setPaths] = useState('');
  const [fileNote, setFileNote] = useState('');
  const [checked, setChecked] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const result = useMemo(() => (checked ? parseManifest(text) : null), [checked, text]);
  const mapping = useMemo(() => (result && result.ok ? mapChangedPaths(result.manifest, paths.split('\n')) : null), [result, paths]);
  const analysis = useMemo(() => {
    if (!result || !result.ok || !mapping) return null;
    const g = manifestToGraph(result.manifest);
    return {
      graph: g,
      analysis: analyze({
        resources: g.resources,
        dependencies: g.dependencies,
        changes: mapping.roots.length
          ? [{ id: 'imported', origin: 'manifest-import', summary: 'Changed paths you entered', type: 'unknown', resources: mapping.roots, unmapped: mapping.unmapped, head: 'imported', observedAt: '2026-01-01T00:00:00Z', coverage: 'complete' }]
          : [],
      }),
    };
  }, [result, mapping]);

  return (
    <div className="stack" data-ready={ready ? 'true' : 'false'}>
      <h1>Try a manifest</h1>
      <p className="muted">A <code>.relay.json</code> manifest lists the resources in your project and the links between them. Paste one, or load an example, add the files that changed, and Relay shows what would need checking. Everything runs in this browser tab. Nothing is uploaded, nothing is executed, and no address in the file is ever fetched.</p>

      <section className="card" aria-labelledby="m-heading">
        <h2 id="m-heading">1. The manifest</h2>
        <div className="btn-row" style={{ marginBottom: '0.5rem' }}>
          {examples.map((e) => (
            <button key={e.id} type="button" className="btn btn-small btn-quiet" onClick={() => { setText(e.text); setPaths(e.paths); setChecked(true); setFileNote(''); }}>
              Load example: {e.label}
            </button>
          ))}
          <label className="btn btn-small btn-quiet" style={{ cursor: 'pointer' }}>
            Choose a file
            <input
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > LIMITS.bytes) {
                  setFileNote(`That file is ${Math.round(f.size / 1024)} KiB. The limit is ${LIMITS.bytes / 1024} KiB.`);
                  return;
                }
                setText(await f.text());
                setFileNote(`Read ${f.name} in your browser.`);
                setChecked(true);
              }}
            />
          </label>
        </div>
        <label htmlFor="manifest-text" className="small muted">Manifest JSON</label>
        <textarea id="manifest-text" value={text} onChange={(e) => { setText(e.target.value); setChecked(false); }} spellCheck={false} rows={12} placeholder='{ "relay": 1, "project": "…", "resources": […] }' />
        <div className="btn-row" style={{ marginTop: '0.5rem' }}>
          <button type="button" className="btn btn-primary" onClick={() => setChecked(true)} disabled={!text.trim()}>Check the manifest</button>
          <span role="status" className="small muted">{fileNote}</span>
        </div>
      </section>

      {result ? (
        <section className="card" aria-labelledby="v-heading" aria-live="polite">
          <h2 id="v-heading">2. Check</h2>
          {result.ok ? (
            <p className="notice ok" role="status"><b>Valid.</b> {result.manifest.resources.length} resources, {result.manifest.dependencies.length} dependencies{result.manifest.gates.length ? `, ${result.manifest.gates.length} required checks` : ''}.</p>
          ) : (
            <div className="notice err" role="alert">
              <b>{result.errors.length} problem{result.errors.length === 1 ? '' : 's'} to fix.</b>
              <ul className="tight">
                {result.errors.map((e, i) => <li key={i}><span className="mono">line {e.line}, column {e.column}</span> {e.path !== '(root)' ? <span className="mono faint">{e.path}</span> : null}: {e.message}</li>)}
              </ul>
            </div>
          )}
          {result.warnings.length ? (
            <details>
              <summary>{result.warnings.length} warning{result.warnings.length === 1 ? '' : 's'}</summary>
              <ul className="tight">{result.warnings.map((w, i) => <li key={i}><span className="mono">line {w.line}</span>: {w.message}</li>)}</ul>
            </details>
          ) : null}
        </section>
      ) : null}

      {result && result.ok ? (
        <section className="card" aria-labelledby="p-heading">
          <h2 id="p-heading">3. What changed?</h2>
          <label htmlFor="changed-paths" className="small muted">Changed file paths, one per line (up to {LIMITS.changedPaths})</label>
          <textarea id="changed-paths" value={paths} onChange={(e) => setPaths(e.target.value)} spellCheck={false} rows={5} placeholder="src/orders/serializer.ts" />
          {mapping && analysis ? (
            <div className="stack" style={{ marginTop: '0.75rem' }} aria-live="polite">
              <p role="status"><b>{analysis.analysis.summary}</b></p>
              {mapping.unmapped.length ? <p className="notice warn">Not mapped to any resource ({mapping.unmapped.length}): <span className="mono">{mapping.unmapped.slice(0, 20).join(', ')}</span>{mapping.unmapped.length > 20 ? '…' : ''}. These cannot be reported as safe: add a path pattern to the manifest.</p> : null}
              {mapping.rejected.length ? <p className="notice err">Ignored as unusable ({mapping.rejected.length}): <span className="mono">{mapping.rejected.slice(0, 10).join(', ')}</span>. Paths must be relative to the repository root.</p> : null}
              {mapping.tooMany ? <p className="notice err">Only the first {LIMITS.changedPaths} paths were read.</p> : null}
              {analysis.analysis.affected.length ? (
                <TableWrap label="Resources that need review (scrolls sideways)">
                  <table>
                    <caption className="sr-only">Resources that need review</caption>
                    <thead><tr><th scope="col">Resource</th><th scope="col">Evidence</th><th scope="col">Reach</th><th scope="col">Path</th></tr></thead>
                    <tbody>
                      {analysis.analysis.affected.map((a) => (
                        <tr key={a.id}>
                          <th scope="row" style={{ textTransform: 'none', letterSpacing: 0, fontSize: '0.95rem', background: 'transparent', color: 'var(--ink)' }}>{a.label}</th>
                          <td><StatePill state={a.confidence} /></td>
                          <td>{a.direct ? 'Direct' : `${a.hops} steps`}</td>
                          <td className="small">{a.path.map((id) => analysis.graph.resources.find((r) => r.id === id)?.label ?? id).join(' → ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ) : null}
              <p className="small faint">Examined {analysis.analysis.examinedEdges} relationships. Without a connected repository there is no release candidate or evidence, so this page can show impact but never says a release is ready.</p>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
