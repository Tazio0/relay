// Measures the engine, the domain analysis and the layout on the 2,000-resource / 6,000-edge
// profile graph and prints a Markdown report. Usage:
//   node scripts/profile-large-graph.ts [runs] [output-file]
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { analyze } from '../src/domain/analysis.ts';
import { analyzeImpact } from '../src/engine/impact.ts';
import { boundedSelection, layoutGraph } from '../src/features/graph/layout.ts';
import { buildLargeGraph, summarise, timeRuns } from '../tests/perf/largeGraph.ts';

const runs = Math.max(3, Number(process.argv[2] ?? 11) || 11);
const out = process.argv[3];
const G = buildLargeGraph();
const roots = G.changes[0]!.resources;
const nodes = G.resources.map((r) => ({ id: r.id }));
const edges = G.dependencies.map((d) => ({ id: d.id, from: d.prerequisite, to: d.dependent }));

const engine = timeRuns(runs, () => analyzeImpact(G.resources, G.dependencies, roots));
const domain = timeRuns(runs, () => analyze({ resources: G.resources, dependencies: G.dependencies, changes: G.changes }));
const full = timeRuns(runs, () => layoutGraph(nodes, edges));
const sel = boundedSelection(domain.result.roots, domain.result.affected.map((a) => a.id), 120);
const keep = new Set(sel.shown);
const bounded = timeRuns(runs, () => layoutGraph(sel.shown.map((id) => ({ id })), edges.filter((e) => keep.has(e.from) && keep.has(e.to))));
let polls = 0;
const interrupted = timeRuns(runs, () => { polls = 0; return analyze({ resources: G.resources, dependencies: G.dependencies, changes: G.changes, shouldStop: () => ++polls >= 2 }); });

const cpus = os.cpus();
const row = (name: string, t: ReturnType<typeof timeRuns>, note: string) => {
  const s = summarise(t.ms);
  return `| ${name} | ${s.runs} | ${s.min} | ${s.median} | ${s.max} | ${note} |`;
};
const md = [
  '# Large-graph profile',
  '',
  'Measured by `node scripts/profile-large-graph.ts`. Each row is one warm-up run (not counted) followed by the number of timed runs shown.',
  '',
  '## Environment',
  '',
  `- Node ${process.version}, ${os.platform()} ${os.arch()}, ${cpus.length} logical CPUs (${cpus[0]?.model.replace(/\s+/g, ' ').trim() ?? 'unknown model'})`,
  `- Measured on ${new Date().toISOString().slice(0, 10)} in the Claude Code cloud workspace used to build the project: a shared container, so absolute times vary between runs; a laptop or CI runner will differ.`,
  '- Graph: 2,000 resources, 6,000 dependencies (about one third inferred, about 1 in 50 pointing backwards so cycles exist), 20 isolated resources, 5 changed resources. Generated deterministically by `tests/perf/largeGraph.ts` (seed 20261212).',
  '',
  '## Timings (milliseconds)',
  '',
  '| Operation | Runs | Min | Median | Max | Result |',
  '|---|---:|---:|---:|---:|---|',
  row('Impact engine, `analyzeImpact` (default 10,000-edge budget)', engine, `${engine.result.affected.length} affected, ${engine.result.examinedEdges} edges examined, complete`),
  row('Domain analysis, `analyze` (paths, reasons, exclusions)', domain, `outcome \`${domain.result.outcome}\`, ${domain.result.affected.length} affected`),
  row('Layout of the whole graph, `layoutGraph` (2,000 nodes, 6,000 edges)', full, `${full.result.layers} layers, ${full.result.edges.filter((e) => e.back).length} back edges`),
  row('Layout of the bounded view the screen draws (120 nodes)', bounded, `${sel.hidden} more resources are counted, not drawn`),
  row('Analysis interrupted after two stop checks', interrupted, `outcome \`${interrupted.result.outcome}\`, complete: ${interrupted.result.complete}`),
  '',
  'An interrupted or budget-limited analysis returns `incomplete`. It never reports "nothing affected"; the test `tests/perf/large-graph.test.ts` asserts that.',
  '',
].join('\n');
if (out) writeFileSync(out, md);
console.log(md);
