import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyze } from '../../src/domain/analysis.ts';
import { activeDependencies } from '../../src/domain/graph.ts';
import { analyzeImpact } from '../../src/engine/impact.ts';
import { boundedSelection, layoutGraph } from '../../src/features/graph/layout.ts';
import { buildLargeGraph, summarise, timeRuns } from './largeGraph.ts';

// Thresholds are deliberately generous (they catch accidental quadratic behaviour, not small
// differences between machines). The measured numbers live in docs/evidence/large-graph-profile.md.
const G = buildLargeGraph();
const RUNS = 5;

describe('large graph: 2,000 resources, 6,000 edges', () => {
  it('builds exactly the graph the profile describes, deterministically', () => {
    assert.equal(G.resources.length, 2000);
    assert.equal(G.dependencies.length, 6000);
    assert.equal(new Set(G.dependencies.map((d) => `${d.prerequisite}>${d.dependent}`)).size, 6000, 'no duplicate edges');
    const again = buildLargeGraph();
    assert.deepEqual(again.dependencies.slice(0, 50), G.dependencies.slice(0, 50));
    assert.ok(G.dependencies.some((d) => d.confidence === 'inferred') && G.dependencies.some((d) => d.confidence === 'confirmed'));
  });

  it('the engine finishes inside the default 10,000-edge budget and is deterministic', () => {
    const roots = G.changes[0]!.resources;
    const { result, ms } = timeRuns(RUNS, () => analyzeImpact(G.resources, G.dependencies, roots));
    assert.equal(result.complete, true);
    assert.ok(result.examinedEdges <= 6000 * 2, 'each (resource, confidence) state is expanded at most once');
    assert.ok(result.affected.length > 200, `a meaningful part of the graph is reached (${result.affected.length})`);
    const again = analyzeImpact(G.resources, G.dependencies, roots);
    assert.deepEqual(again.affected.map((a) => [a.id, a.confidence]), result.affected.map((a) => [a.id, a.confidence]));
    assert.ok(summarise(ms).median < 1000, `median ${summarise(ms).median} ms`);
  });

  it('the domain analysis (paths, reasons, exclusions) is fast enough and complete', () => {
    const { result, ms } = timeRuns(RUNS, () => analyze({ resources: G.resources, dependencies: G.dependencies, changes: G.changes }));
    assert.equal(result.outcome, 'affected');
    assert.ok(result.complete);
    assert.ok(result.affected.every((a) => a.path[0] !== undefined && a.steps.length === a.hops));
    assert.ok(summarise(ms).median < 2000, `median ${summarise(ms).median} ms`);
  });

  it('lays out the whole graph, with cycles, without failing, and a bounded view quickly', () => {
    const nodes = G.resources.map((r) => ({ id: r.id }));
    const edges = G.dependencies.map((d) => ({ id: d.id, from: d.prerequisite, to: d.dependent }));
    const full = timeRuns(3, () => layoutGraph(nodes, edges));
    assert.equal(full.result.nodes.length, 2000);
    assert.ok(full.result.edges.some((e) => e.back), 'cycles are drawn as back edges');
    assert.ok(full.result.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)));
    assert.ok(summarise(full.ms).median < 8000, `median ${summarise(full.ms).median} ms`);

    const analysis = analyze({ resources: G.resources, dependencies: G.dependencies, changes: G.changes });
    const sel = boundedSelection(analysis.roots, analysis.affected.map((a) => a.id), 120);
    assert.equal(sel.shown.length, 120);
    assert.ok(sel.hidden > 0, 'what is not drawn is counted, never silently dropped');
    const keep = new Set(sel.shown);
    const bounded = timeRuns(RUNS, () => layoutGraph(sel.shown.map((id) => ({ id })), edges.filter((e) => keep.has(e.from) && keep.has(e.to))));
    assert.ok(summarise(bounded.ms).median < 500, `median ${summarise(bounded.ms).median} ms`);
  });

  it('an interrupted or budget-limited analysis says it is incomplete and never reports "nothing affected"', () => {
    let polls = 0;
    const cut = analyze({ resources: G.resources, dependencies: G.dependencies, changes: G.changes, shouldStop: () => ++polls >= 2 });
    assert.equal(cut.complete, false);
    assert.equal(cut.outcome, 'incomplete');
    assert.ok(polls >= 2);
    const tiny = analyze({ resources: G.resources, dependencies: G.dependencies, changes: G.changes, maxEdges: 300 });
    assert.equal(tiny.outcome, 'incomplete');
    assert.ok(tiny.examinedEdges <= 300);
    const engine = analyzeImpact(G.resources, G.dependencies, G.changes[0]!.resources, 300);
    assert.equal(engine.complete, false);
    // Inactive edges are not traversed, and say why.
    const retired = G.dependencies.map((d, i) => (i < 3000 ? { ...d, review: { status: 'retired' as const } } : d));
    assert.equal(activeDependencies(retired).inactive.length, 3000);
  });
});
