# Large-graph profile

Measured by `node scripts/profile-large-graph.ts`. Each row is one warm-up run (not counted) followed by the number of timed runs shown.

## Environment

- Node v22.23.5, linux x64, 2 logical CPUs (Intel(R) Xeon(R) Processor @ 2.10GHz)
- Measured on 2026-12-12 in the Claude Code cloud workspace used to build the project: a shared container, so absolute times vary between runs; a laptop or CI runner will differ.
- Graph: 2,000 resources, 6,000 dependencies (about one third inferred, about 1 in 50 pointing backwards so cycles exist), 20 isolated resources, 5 changed resources. Generated deterministically by `tests/perf/largeGraph.ts` (seed 20261212).

## Timings (milliseconds)

| Operation | Runs | Min | Median | Max | Result |
|---|---:|---:|---:|---:|---|
| Impact engine, `analyzeImpact` (default 10,000-edge budget) | 11 | 6.4 | 8.9 | 23.7 | 1861 affected, 8800 edges examined, complete |
| Domain analysis, `analyze` (paths, reasons, exclusions) | 11 | 36.1 | 39.1 | 53.7 | outcome `affected`, 1861 affected |
| Layout of the whole graph, `layoutGraph` (2,000 nodes, 6,000 edges) | 11 | 18.4 | 21.3 | 29.1 | 1012 layers, 1614 back edges |
| Layout of the bounded view the screen draws (120 nodes) | 11 | 0.8 | 0.8 | 6.1 | 1746 more resources are counted, not drawn |
| Analysis interrupted after two stop checks | 11 | 25.7 | 28.5 | 48 | outcome `incomplete`, complete: false |

An interrupted or budget-limited analysis returns `incomplete`. It never reports "nothing affected"; the test `tests/perf/large-graph.test.ts` asserts that.
