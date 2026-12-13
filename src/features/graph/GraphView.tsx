'use client';

import { useText } from '../preferences/Preferences.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GraphSvg } from './GraphSvg.tsx';
import type { GraphEdgeView, GraphNodeView } from './GraphSvg.tsx';
import type { Layout } from './layout.ts';

export type GraphViewProps = {
  nodes: readonly GraphNodeView[];
  edges: readonly GraphEdgeView[];
  layout: Layout;
  ariaLabel: string;
  selectedNode: string | null;
  selectedEdge: string | null;
  pathNodes: ReadonlySet<string>;
  pathEdges: ReadonlySet<string>;
  hiddenCount?: number;
  onSelectNode: (id: string | null) => void;
  onSelectEdge: (id: string | null) => void;
};

const MIN = 0.4;
const MAX = 3;

export function GraphView(p: GraphViewProps) {
  const tr = useText();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [scale, setScale] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [query, setQuery] = useState('');
  const [focusId, setFocusId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const { width, height } = p.layout;
  const vbW = width / scale;
  const vbH = height / scale;
  const viewBox = `${pan.x} ${pan.y} ${vbW} ${vbH}`;

  const zoomTo = useCallback(
    (next: number) => {
      const target = Math.min(MAX, Math.max(MIN, next));
      setPan((cur) => {
        const cx = cur.x + width / scale / 2;
        const cy = cur.y + height / scale / 2;
        return { x: cx - width / target / 2, y: cy - height / target / 2 };
      });
      setScale(target);
    },
    [height, scale, width],
  );
  const fit = useCallback(() => {
    setScale(1);
    setPan({ x: 0, y: 0 });
  }, []);

  // Ctrl/Cmd + wheel zooms; a plain wheel still scrolls the page.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      zoomTo(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scale, zoomTo]);

  const matchIds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    return new Set(p.nodes.filter((n) => n.label.toLowerCase().includes(q) || n.kind.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)).map((n) => n.id));
  }, [p.nodes, query]);

  const placed = useMemo(() => new Map(p.layout.nodes.map((n) => [n.id, n])), [p.layout.nodes]);
  const successors = useMemo(() => {
    const m = new Map<string, string[]>();
    const pred = new Map<string, string[]>();
    for (const e of p.edges) {
      (m.get(e.from) ?? m.set(e.from, []).get(e.from)!).push(e.to);
      (pred.get(e.to) ?? pred.set(e.to, []).get(e.to)!).push(e.from);
    }
    return { out: m, inn: pred };
  }, [p.edges]);

  const moveFocus = (id: string) => {
    setFocusId(id);
    requestAnimationFrame(() => svgRef.current?.querySelector<SVGGElement>(`[data-node="${CSS.escape(id)}"]`)?.focus());
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const current = focusId ?? p.selectedNode ?? p.layout.nodes[0]?.id ?? null;
    const target = e.target as Element;
    if (target.tagName === 'INPUT') return;
    if (e.key === '+' || e.key === '=') return void (e.preventDefault(), zoomTo(scale * 1.2));
    if (e.key === '-') return void (e.preventDefault(), zoomTo(scale / 1.2));
    if (e.key === '0') return void (e.preventDefault(), fit());
    if (e.key === 'Escape') return void (p.onSelectNode(null), p.onSelectEdge(null));
    if (!current || !placed.has(current)) return;
    const here = placed.get(current)!;
    const sameLayer = p.layout.nodes.filter((n) => n.layer === here.layer).sort((a, b) => a.y - b.y);
    let next: string | undefined;
    if (e.key === 'ArrowDown') next = sameLayer[sameLayer.findIndex((n) => n.id === current) + 1]?.id;
    else if (e.key === 'ArrowUp') next = sameLayer[sameLayer.findIndex((n) => n.id === current) - 1]?.id;
    else if (e.key === 'ArrowRight') next = (successors.out.get(current) ?? [])[0] ?? p.layout.nodes.filter((n) => n.layer === here.layer + 1).sort((a, b) => Math.abs(a.y - here.y) - Math.abs(b.y - here.y))[0]?.id;
    else if (e.key === 'ArrowLeft') next = (successors.inn.get(current) ?? [])[0] ?? p.layout.nodes.filter((n) => n.layer === here.layer - 1).sort((a, b) => Math.abs(a.y - here.y) - Math.abs(b.y - here.y))[0]?.id;
    else return;
    e.preventDefault();
    if (next) moveFocus(next);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('[data-node], .edge-hit')) return;
    drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    setPanning(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = svgRef.current;
    if (!d || !el) return;
    const rect = el.getBoundingClientRect();
    const k = Math.max(vbW / rect.width, vbH / rect.height);
    setPan({ x: d.px - (e.clientX - d.x) * k, y: d.py - (e.clientY - d.y) * k });
  };
  const endDrag = () => {
    drag.current = null;
    setPanning(false);
  };

  return (
    // Keyboard events from the focusable nodes bubble to this wrapper, which handles arrow navigation.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="graph-box" onKeyDown={onKeyDown}>
      <div className="graph-toolbar" role="toolbar" aria-label={tr("Graph controls")}>
        <button type="button" className="btn btn-small btn-quiet" onClick={() => zoomTo(scale * 1.25)} aria-label={tr("Zoom in")}>+</button>
        <button type="button" className="btn btn-small btn-quiet" onClick={() => zoomTo(scale / 1.25)} aria-label={tr("Zoom out")}>−</button>
        <button type="button" className="btn btn-small btn-quiet" onClick={fit}>{tr("Fit")}</button>
        <label className="sr-only" htmlFor="graph-search">{tr("Search resources")}</label>
        <input
          id="graph-search"
          type="search"
          placeholder={tr("Search resources")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matchIds && matchIds.size > 0) {
              e.preventDefault();
              const first = p.layout.nodes.find((n) => matchIds.has(n.id));
              if (first) moveFocus(first.id);
            }
          }}
        />
        <span className="small muted" aria-live="polite">{matchIds ? `${matchIds.size} match${matchIds.size === 1 ? '' : 'es'}` : `${p.nodes.length} resources`}</span>
        {p.hiddenCount ? <span className="small muted">{p.hiddenCount} more not drawn. See the list.</span> : null}
      </div>
      <div
        className="graph-scroll"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <GraphSvg
          svgRef={svgRef}
          nodes={p.nodes}
          edges={p.edges}
          layout={p.layout}
          ariaLabel={p.ariaLabel}
          selectedNode={p.selectedNode}
          selectedEdge={p.selectedEdge}
          pathNodes={p.pathNodes}
          pathEdges={p.pathEdges}
          matchIds={matchIds}
          focusId={focusId ?? p.selectedNode ?? p.layout.nodes[0]?.id ?? null}
          interactive
          viewBox={viewBox}
          onSelectNode={(id) => {
            setFocusId(id);
            p.onSelectNode(p.selectedNode === id ? null : id);
          }}
          onFocusNode={setFocusId}
          onSelectEdge={(id) => p.onSelectEdge(p.selectedEdge === id ? null : id)}
          className={panning ? 'panning' : ''}
        />
      </div>
      <div className="legend" aria-label={tr("Legend")}>
        <span><svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" stroke="currentColor" strokeWidth="2" /></svg> {tr("confirmed link")}</span>
        <span><svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray="6 5" /></svg> {tr("inferred link")}</span>
        <span><svg width="26" height="8" aria-hidden="true"><line x1="0" y1="4" x2="26" y2="4" stroke="var(--accent)" strokeWidth="3.5" /></svg> {tr("path to the selected resource")}</span>
        <span className="faint">Arrow keys move between resources, Enter selects, Esc clears, + and − zoom, 0 fits.</span>
      </div>
    </div>
  );
}
