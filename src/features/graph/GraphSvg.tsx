import type { Ref } from 'react';
import type { Layout } from './layout.ts';

export type NodeState = 'changed' | 'affected-confirmed' | 'affected-inferred' | 'excluded' | 'neutral';

export type GraphNodeView = { id: string; label: string; kind: string; state: NodeState; stateLabel: string; ownerLabel?: string };
export type GraphEdgeView = { id: string; from: string; to: string; confidence: 'confirmed' | 'inferred'; active: boolean; evidence: string };

export type GraphSvgProps = {
  nodes: readonly GraphNodeView[];
  edges: readonly GraphEdgeView[];
  layout: Layout;
  ariaLabel: string;
  selectedNode?: string | null;
  selectedEdge?: string | null;
  pathNodes?: ReadonlySet<string>;
  pathEdges?: ReadonlySet<string>;
  matchIds?: ReadonlySet<string> | null;
  /** Roving tab stop: only this node is in the tab order. Omit to make every node tabbable. */
  focusId?: string | null;
  interactive?: boolean;
  viewBox?: string;
  svgRef?: Ref<SVGSVGElement>;
  onSelectNode?: (id: string) => void;
  /** Called when a node receives keyboard focus, so arrow-key navigation starts from the focused node. */
  onFocusNode?: (id: string) => void;
  onSelectEdge?: (id: string) => void;
  className?: string;
};

/**
 * Presentational only: no hooks and no state, so it renders on the server for the landing page
 * and inside the interactive view alike. Selection, zoom and keyboard live in GraphView.
 */
export function GraphSvg(p: GraphSvgProps) {
  const nodeById = new Map(p.nodes.map((n) => [n.id, n]));
  const edgeById = new Map(p.edges.map((e) => [e.id, e]));
  const hasPath = !!p.pathNodes && p.pathNodes.size > 0;
  const interactive = p.interactive ?? false;
  return (
    <svg
      ref={p.svgRef}
      className={`graph-svg ${p.className ?? ''}`}
      viewBox={p.viewBox ?? `0 0 ${p.layout.width} ${p.layout.height}`}
      role={interactive ? 'group' : 'img'}
      aria-label={p.ariaLabel}
      preserveAspectRatio="xMidYMid meet"
      style={{ aspectRatio: `${p.layout.width} / ${p.layout.height}` }}
      data-testid="graph-svg"
    >
      <defs>
        {/* Long text is cut off by this clip, not shortened with an ellipsis, so the text in the page is always
            the full name that a screen reader announces (a shortened visible label would not match it). */}
        <clipPath id="node-text-clip"><rect x={4} y={0} width={(p.layout.nodes[0]?.w ?? 176) - 12} height={p.layout.nodes[0]?.h ?? 60} /></clipPath>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 10 5 0 10z" fill="context-stroke" />
        </marker>
      </defs>
      <g>
        {p.layout.edges.map((le) => {
          const e = edgeById.get(le.id);
          if (!e) return null;
          const onPath = !!p.pathEdges?.has(e.id);
          const cls = ['edge', e.confidence, onPath ? 'on-path' : '', hasPath && !onPath ? 'dim' : '', e.active ? '' : 'inactive', p.selectedEdge === e.id ? 'selected' : ''].filter(Boolean).join(' ');
          return (
            <g key={e.id} data-edge={e.id}>
              <path className={cls} d={le.path} markerEnd="url(#arrow)" />
              {interactive ? (
                <path
                  className="edge-hit"
                  d={le.path}
                  role="button"
                  tabIndex={-1}
                  aria-label={`Relationship: ${nodeById.get(e.from)?.label ?? e.from} to ${nodeById.get(e.to)?.label ?? e.to}, ${e.confidence}`}
                  onClick={() => p.onSelectEdge?.(e.id)}
                />
              ) : null}
            </g>
          );
        })}
      </g>
      <g>
        {p.layout.nodes.map((ln) => {
          const n = nodeById.get(ln.id);
          if (!n) return null;
          const onPath = !!p.pathNodes?.has(n.id);
          const matched = p.matchIds ? p.matchIds.has(n.id) : true;
          const cls = ['node', n.state, onPath ? 'on-path' : '', hasPath && !onPath ? 'dim' : '', p.selectedNode === n.id ? 'selected' : '', matched ? '' : 'dim'].filter(Boolean).join(' ');
          const common = { className: cls, transform: `translate(${ln.x} ${ln.y})`, 'data-node': n.id } as const;
          const body = (
            <>
              <rect width={ln.w} height={ln.h} rx={8} />
              {/* One text element with absolutely positioned lines. The spaces between the tspans do not
                  show, but they keep the visible text equal to the accessible name ("kind label state"). */}
              <text clipPath="url(#node-text-clip)">
                <tspan className="kind" x={10} y={16}>{n.kind}</tspan>{' '}
                <tspan className="label" x={10} y={34}>{n.label}</tspan>{' '}
                <tspan className="state" x={10} y={51}>{`${n.stateLabel}${n.ownerLabel ? ` · ${n.ownerLabel}` : ''}`}</tspan>
              </text>
            </>
          );
          return interactive ? (
            <g
              key={n.id}
              {...common}
              role="button"
              tabIndex={p.focusId === undefined || p.focusId === null ? 0 : p.focusId === n.id ? 0 : -1}
              aria-pressed={p.selectedNode === n.id}
              aria-label={`${n.kind}, ${n.label}, ${n.stateLabel}${n.ownerLabel ? ` · ${n.ownerLabel}` : ''}`}
              onClick={() => p.onSelectNode?.(n.id)}
              onFocus={() => p.onFocusNode?.(n.id)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  p.onSelectNode?.(n.id);
                }
              }}
            >
              {body}
            </g>
          ) : (
            <g key={n.id} {...common}>{body}</g>
          );
        })}
      </g>
    </svg>
  );
}
