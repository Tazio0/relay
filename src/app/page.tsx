import { GraphSvg } from '../features/graph/GraphSvg.tsx';
import { buildGraphData, pathFor } from '../features/demo/graphData.ts';
import { Wordmark, StatePill } from '../features/ui/primitives.tsx';
import { deriveModel, nameOf } from '../demo/model.ts';
import { RESOURCES, RELEASE_NAME, SAMPLE_LABEL } from '../demo/parcelroom.ts';
import { applyAction, initialState } from '../demo/state.ts';

export const dynamic = 'force-static';

// The preview is real output: the same engine and readiness code the demo runs, applied to the
// sample migration at build time. It is not a screenshot or a mock-up.
function previewModel() {
  const { state } = applyAction(initialState(), { type: 'apply-event', event: 'migration' }, { now: () => '2026-12-12T08:00:00Z' });
  return deriveModel(state);
}

const LOOP: [string, string][] = [
  ['Observe', 'Read the repository, the board and the checks. Read only.'],
  ['Understand', 'Build the map of what depends on what, with the evidence for each link.'],
  ['Propagate', 'Walk from a change to everything downstream, and say how sure each link is.'],
  ['Simulate', 'Ask "what if this changed?" without touching the real release.'],
  ['Coordinate', 'Turn the options into a plan with owners, estimates and tasks.'],
  ['Verify', 'Count only evidence for the exact revision. Nothing can be marked green by hand.'],
];

export default function Landing() {
  const m = previewModel();
  const data = buildGraphData(RESOURCES, m.dependencies, m.analysis, nameOf);
  const path = pathFor(m.analysis, 'release');
  return (
    <>
      <div className="shell">
        <header className="site-header">
          <Wordmark sub="Completion doesn't mean consistency." />
          <nav aria-label="Main">
            <a className="btn btn-small btn-quiet" href="/import">Try a manifest</a>
            <a className="btn btn-small btn-quiet" href="/sign-in">Sign in</a>
            <a className="btn btn-small btn-quiet" href="/connect">Connect repository</a>
          </nav>
        </header>

        <main id="main" tabIndex={-1}>
          <section className="hero" aria-labelledby="headline">
            <p className="eyebrow">Release readiness for software teams</p>
            <h1 id="headline">What changed after we marked it done?</h1>
            <p className="lead">
              Relay tells a software team which completed work needs checking again after a change, why it matters, who can help, and what evidence would make the release ready again.
            </p>
            <div className="btn-row" style={{ marginTop: '1rem' }}>
              <a className="btn btn-accent" href="/demo" style={{ fontSize: '1.1rem', padding: '0.7rem 1.4rem' }}>Try the demo</a>
              <a className="btn btn-quiet" href="/connect">Connect repository</a>
              <a className="btn btn-quiet" href="/sign-in">Sign in</a>
            </div>
            <p className="small muted" style={{ marginTop: '0.75rem' }}>No sign-up. The demo runs in your browser on a fictional project and takes about two minutes.</p>
          </section>

          <section className="card" aria-labelledby="preview-heading" style={{ marginTop: '0.5rem' }}>
            <div className="row between">
              <h2 id="preview-heading" style={{ margin: 0 }}>What Relay shows after a change</h2>
              <span className="sample-badge">{SAMPLE_LABEL}</span>
            </div>
            <p className="muted">
              {RELEASE_NAME}: every task on the board is done, then a migration renames a column. This is the engine&apos;s real output for that change.
            </p>
            <div className="row" style={{ margin: '0.5rem 0' }}>
              <StatePill state={m.readiness.status} />
              <span><b>{m.readiness.counts.gatesCurrent} of {m.readiness.counts.gatesTotal}</b> required checks are current for <span className="mono">{m.revision}</span></span>
              <span><b>{m.analysis.counts.affected} resources</b> need review ({m.analysis.counts.confirmed} confirmed, {m.analysis.counts.inferred} inferred)</span>
            </div>
            <div className="graph-box">
              <div className="graph-wide">
              <GraphSvg
                nodes={data.nodes}
                edges={data.edges}
                layout={data.layout}
                ariaLabel="Preview: the schema change reaches the Orders API, the checkout UI, the contract tests, the API documentation and the release. Brand assets are unaffected."
                pathNodes={path.nodes}
                pathEdges={path.edges}
                className="graph-static"
              />
              </div>
              <ol className="path-steps" aria-label="Resources reached by the change, nearest first">
                {m.analysis.affected.map((a) => (
                  <li key={a.id}>
                    <b>{a.label}</b>
                    <span className="muted small">
                      {' '}{a.confidence === 'confirmed' ? 'Confirmed link' : 'Inferred link'}, {a.hops} {a.hops === 1 ? 'step' : 'steps'} from the change
                    </span>
                  </li>
                ))}
                {m.analysis.excluded.filter((e) => e.reason === 'disconnected').map((e) => (
                  <li key={e.resourceId} className="muted"><b>{e.label}</b> <span className="small">Not affected: no links to the change</span></li>
                ))}
              </ol>
              <div className="legend">
                <span>Solid lines are confirmed links, dashed lines are inferred.</span>
                <span>The orange path is why Release v1.0 needs checking again.</span>
              </div>
            </div>
            <div className="btn-row" style={{ marginTop: '0.75rem' }}>
              <a className="btn btn-primary" href="/demo">Walk through it yourself</a>
            </div>
          </section>

          <section aria-labelledby="loop-heading" style={{ marginTop: '2.5rem' }}>
            <h2 id="loop-heading">How it works</h2>
            <ol className="loop">
              {LOOP.map(([name, text]) => (
                <li key={name}><b>{name}</b><span className="muted small">{text}</span></li>
              ))}
            </ol>
          </section>

          <section className="grid grid-2" style={{ marginTop: '2.5rem' }} aria-label="Principles">
            <div className="card">
              <h2>Explainable, not scored</h2>
              <p className="muted">Every answer comes from a rule you can read: a list of resources, the links between them, and the evidence for each link. The same inputs always give the same output. There is no model, no score and no guess presented as fact.</p>
            </div>
            <div className="card">
              <h2>Honest about what it does not know</h2>
              <p className="muted">Inferred links are labelled and can be confirmed or rejected. If an analysis cannot finish, Relay says so instead of reporting that nothing is affected. A resource with no links is reported as unmapped, never as safe.</p>
            </div>
          </section>
        </main>

        <footer className="site-footer">
          <p>
            Relay is open source under the MIT licence. Source: <a href="https://github.com/Tazio0/relay">github.com/Tazio0/relay</a>. Built by Tazio Petersen.
          </p>
          <p className="small">Parcelroom is a fictional project made up for this demo. Its names, people and revisions are not real.</p>
        </footer>
      </div>
    </>
  );
}
