// Pure layered layout for the dependency graph, left to right: prerequisites on the left,
// dependents on the right. Deterministic for the same input, linear-ish in graph size, and
// safe with cycles, self-loops and disconnected nodes.

import { compareText } from '../../domain/util.ts';

export type LayoutNode = { id: string; label?: string };
export type LayoutEdge = { id: string; from: string; to: string };

export type PlacedNode = { id: string; x: number; y: number; w: number; h: number; layer: number; order: number };
export type PlacedEdge = { id: string; from: string; to: string; path: string; /** true if the edge points backwards (part of a cycle) */ back: boolean; mid: { x: number; y: number } };

export type Layout = { nodes: PlacedNode[]; edges: PlacedEdge[]; width: number; height: number; layers: number };

export type LayoutOptions = { nodeW?: number; nodeH?: number; gapX?: number; gapY?: number; padding?: number; sweeps?: number };

export function layoutGraph(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], options: LayoutOptions = {}): Layout {
  const nodeW = options.nodeW ?? 176;
  const nodeH = options.nodeH ?? 60;
  const gapX = options.gapX ?? 72;
  const gapY = options.gapY ?? 28;
  const pad = options.padding ?? 24;
  const sweeps = options.sweeps ?? 4;

  const ids = [...new Set(nodes.map((n) => n.id))].sort(compareText);
  const known = new Set(ids);
  const out = new Map<string, string[]>();
  for (const id of ids) out.set(id, []);
  const usable = edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to);
  for (const e of [...usable].sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.id, b.id))) out.get(e.from)!.push(e.to);

  // 1. Break cycles with an iterative depth-first search; back edges are reversed for layering only.
  const color = new Map<string, 0 | 1 | 2>();
  const backEdges = new Set<string>();
  for (const root of ids) {
    if (color.get(root)) continue;
    const stack: { id: string; i: number }[] = [{ id: root, i: 0 }];
    color.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const next = out.get(top.id)!;
      if (top.i < next.length) {
        const to = next[top.i++]!;
        const c = color.get(to) ?? 0;
        if (c === 0) {
          color.set(to, 1);
          stack.push({ id: to, i: 0 });
        } else if (c === 1) backEdges.add(`${top.id}\u0000${to}`);
      } else {
        color.set(top.id, 2);
        stack.pop();
      }
    }
  }

  // 2. Longest-path layering over the acyclic edge set (Kahn's algorithm).
  const acyclic = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const id of ids) {
    acyclic.set(id, []);
    indegree.set(id, 0);
  }
  for (const [from, tos] of out) {
    for (const to of tos) {
      if (backEdges.has(`${from}\u0000${to}`)) continue;
      acyclic.get(from)!.push(to);
      indegree.set(to, (indegree.get(to) ?? 0) + 1);
    }
  }
  const layerOf = new Map<string, number>();
  const queue = ids.filter((id) => indegree.get(id) === 0);
  for (const id of queue) layerOf.set(id, 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const to of acyclic.get(id)!) {
      layerOf.set(to, Math.max(layerOf.get(to) ?? 0, layerOf.get(id)! + 1));
      indegree.set(to, indegree.get(to)! - 1);
      if (indegree.get(to) === 0) queue.push(to);
    }
  }
  const layerCount = ids.length === 0 ? 0 : Math.max(...ids.map((id) => layerOf.get(id) ?? 0)) + 1;
  const layers: string[][] = Array.from({ length: layerCount }, () => []);
  for (const id of ids) layers[layerOf.get(id) ?? 0]!.push(id);

  // 3. Order within layers by the barycenter of neighbours, a few alternating sweeps.
  const preds = new Map<string, string[]>();
  for (const id of ids) preds.set(id, []);
  for (const [from, tos] of acyclic) for (const to of tos) preds.get(to)!.push(from);
  const position = new Map<string, number>();
  const reindex = () => layers.forEach((layer) => layer.forEach((id, i) => position.set(id, i)));
  reindex();
  const bary = (id: string, neighbours: string[]) => (neighbours.length ? neighbours.reduce((s, n) => s + position.get(n)!, 0) / neighbours.length : position.get(id)!);
  for (let s = 0; s < sweeps; s++) {
    const forward = s % 2 === 0;
    const range = forward ? layers.map((_, i) => i).slice(1) : layers.map((_, i) => i).slice(0, -1).reverse();
    for (const li of range) {
      const layer = layers[li]!;
      const key = new Map(layer.map((id) => [id, bary(id, forward ? preds.get(id)! : acyclic.get(id)!)]));
      layer.sort((a, b) => key.get(a)! - key.get(b)! || compareText(a, b));
      layer.forEach((id, i) => position.set(id, i));
    }
  }

  // 4. Coordinates: columns left to right, each column centred on the tallest one.
  const tallest = Math.max(1, ...layers.map((l) => l.length));
  const colHeight = tallest * nodeH + (tallest - 1) * gapY;
  const placed = new Map<string, PlacedNode>();
  layers.forEach((layer, li) => {
    const h = layer.length * nodeH + (layer.length - 1) * gapY;
    const top = pad + (colHeight - h) / 2;
    layer.forEach((id, oi) => placed.set(id, { id, x: pad + li * (nodeW + gapX), y: top + oi * (nodeH + gapY), w: nodeW, h: nodeH, layer: li, order: oi }));
  });

  const placedEdges: PlacedEdge[] = [...usable]
    .sort((a, b) => compareText(a.id, b.id))
    .map((e) => {
      const a = placed.get(e.from)!;
      const b = placed.get(e.to)!;
      const back = backEdges.has(`${e.from}\u0000${e.to}`);
      const x1 = a.x + a.w;
      const y1 = a.y + a.h / 2;
      const x2 = b.x;
      const y2 = b.y + b.h / 2;
      const dx = Math.max(24, Math.abs(x2 - x1) / 2);
      const path = back
        ? `M ${x1} ${y1} C ${x1 + 40} ${y1 - nodeH}, ${x2 - 40} ${y2 - nodeH}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      return { id: e.id, from: e.from, to: e.to, path, back, mid: { x: (x1 + x2) / 2, y: (y1 + y2) / 2 } };
    });

  return {
    nodes: ids.map((id) => placed.get(id)!),
    edges: placedEdges,
    width: pad * 2 + Math.max(1, layerCount) * nodeW + Math.max(0, layerCount - 1) * gapX,
    height: pad * 2 + colHeight,
    layers: layerCount,
  };
}

/**
 * Keep the drawing bounded: the changed resources, then affected resources nearest first, up
 * to `max` nodes. Everything dropped is counted so the screen can say "N more, see the list".
 */
export function boundedSelection(priority: readonly string[], all: readonly string[], max: number): { shown: string[]; hidden: number } {
  const seen = new Set<string>();
  const shown: string[] = [];
  for (const id of [...priority, ...all]) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (shown.length < max) shown.push(id);
  }
  return { shown, hidden: seen.size - shown.length };
}
