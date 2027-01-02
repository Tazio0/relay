'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { Diagram as Drawing } from '../../domain/project.ts';
import { layoutGraph } from '../graph/layout.ts';

function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const clip = (s: string) => (Array.from(s).length > 28 ? Array.from(s).slice(0, 26).join('') + '…' : s);
function plantUml(d: Drawing) {
  const ids = new Map(d.nodes.map((n, i) => [n.id, 'N' + i]));
  const safe = (s: string) => s.replace(/[^\p{L}\p{N} ._()/+-]/gu, '_').slice(0, 170);
  return [
    '@startuml',
    'left to right direction',
    ...d.nodes.map((n, i) => {
      const name = '"' + safe(n.name) + '" as N' + i;
      if (n.kind === 'package') return 'package ' + name + ' {}';
      if (n.kind === 'component') return 'component ' + name;
      if (n.kind === 'step') return 'rectangle "' + safe(n.name) + ' - ' + safe(n.items[1] ?? '') + '" as N' + i;
      return 'class ' + name + ' {\n' + n.items.map((m) => '  ' + safe(m)).join('\n') + '\n}';
    }),
    ...d.edges
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map(
        (e) =>
          ids.get(e.from) +
          (e.kind === 'extends' ? ' --|> ' : ' --> ') +
          ids.get(e.to) +
          (e.kind === 'extends' ? '' : ' : ' + safe(e.kind)),
      ),
    '@enduml',
    '',
  ].join('\n');
}

export function mermaid(d: Drawing) {
  const ids = new Map(d.nodes.map((n, i) => [n.id, 'N' + i]));
  const safe = (s: string) => s.replace(/[{}[\]#"`]/g, '_').replace(/\r?\n/g, ' ').slice(0, 170);
  return [
    'classDiagram',
    ...d.nodes.map((n, i) => {
      if (n.kind === 'package') return `  class N${i}["${safe(n.name)}"] {\n    <<package>>\n  }`;
      if (n.kind === 'component') return `  class N${i}["${safe(n.name)}"]`;
      if (n.kind === 'step') return `  class N${i}["${safe(n.name)}"]`;
      const stereotype = ['interface', 'enum', 'annotation', 'record', 'abstract'].includes(n.kind)
        ? `    <<${n.kind}>>\n`
        : '';
      return `  class N${i}["${safe(n.name)}"] {\n${stereotype}${n.items.map((m) => '    ' + safe(m)).join('\n')}${n.items.length ? '' : ''}\n  }`;
    }),
    ...d.edges
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => {
        const arrow = e.kind === 'extends' ? '--|>' : e.kind === 'implements' ? '..|>' : '-->';
        return `  ${ids.get(e.from)} ${arrow} ${ids.get(e.to)}${e.kind !== 'extends' && e.kind !== 'implements' ? ' : ' + safe(e.kind) : ''}`;
      }),
  ].join('\n') + '\n';
}

export function Diagram({ drawing: d }: { drawing: Drawing }) {
  const svg = useRef<SVGSVGElement>(null);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const id = 'arrow' + useId().replace(/[^a-zA-Z0-9]/g, '');
  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = viewport.current;
    // In a tall package tree the root is halfway down the first column.
    if (!container || d.title !== 'UML packages') return;
    container.scrollTop = (container.scrollHeight - container.clientHeight) / 2;
    container.scrollLeft = 0;
  }, [d.title, d.note, zoom]);
  if (!d.nodes.length) return <p role="status">No matching declarations or files. {d.note}</p>;
  const height = 68 + Math.max(1, ...d.nodes.map((n) => Math.min(6, n.items.length))) * 18;
  const g = layoutGraph(
    d.nodes,
    d.edges.map((e, i) => ({ ...e, id: String(i) })),
    { nodeW: 240, nodeH: height, gapX: 90, padding: 32 },
  );
  if (!g.edges.length) {
    const cols = Math.min(4, Math.ceil(Math.sqrt(g.nodes.length)));
    g.nodes.forEach((n, i) => {
      n.x = 24 + (i % cols) * 260;
      n.y = 24 + Math.floor(i / cols) * (height + 24);
    });
    g.width = cols * 260 + 24;
    g.height = 24 + Math.ceil(g.nodes.length / cols) * (height + 24);
  }
  const w = g.width,
    h = g.height + 48;
  const nodes = new Map(d.nodes.map((n) => [n.id, n]));
  async function save(format: string) {
    if (!svg.current) return;
    const name = 'relay-' + d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.' + format;
    setError(false);
    if (format === 'puml') return download(new Blob([plantUml(d)], { type: 'text/plain' }), name);
    if (format === 'mmd') return download(new Blob([mermaid(d)], { type: 'text/plain;charset=utf-8' }), name);
    const image = svg.current.cloneNode(true) as SVGSVGElement;
    // Downloads have no access to the application's stylesheet. Freeze the current palette.
    const palette = getComputedStyle(svg.current);
    for (const element of image.querySelectorAll('[stroke], [fill]')) {
      for (const attr of ['stroke', 'fill']) {
        const variable = /^var\((--[a-z0-9]+)\)$/.exec(element.getAttribute(attr) ?? '');
        if (variable) element.setAttribute(attr, palette.getPropertyValue(variable[1]!).trim());
      }
    }
    image.setAttribute('width', String(w));
    image.setAttribute('height', String(h));
    const source = new Blob([new XMLSerializer().serializeToString(image)], {
      type: 'image/svg+xml;charset=utf-8',
    });
    if (format === 'svg') return download(source, name);
    const url = URL.createObjectURL(source);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas'),
        s = Math.min(2, 8000 / Math.max(w, h), Math.sqrt(14000000 / (w * h)));
      canvas.width = Math.ceil(w * s);
      canvas.height = Math.ceil(h * s);
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (blob) download(blob, name);
        else setError(true);
      }, 'image/png');
    } catch {
      setError(true);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return (
    <section className="diagram-box stack" aria-label={d.title}>
      <div className="row between">
        <strong>{d.title}</strong>
        <div className="btn-row">
          <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Diagram zoom">
            <option value={0}>Fit</option>
            {[0.5, 0.75, 1, 1.25, 1.5].map((v) => (
              <option key={v} value={v}>
                {v * 100}%
              </option>
            ))}
          </select>
          {['svg', 'png', 'puml', 'mmd'].map((f) => (
            <button type="button" key={f} className="btn btn-small" onClick={() => void save(f)}>
              Download {f === 'puml' ? 'PlantUML' : f === 'mmd' ? 'Mermaid' : f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      {error && <p role="alert">Could not export PNG. Download SVG instead.</p>}
      <p className="small muted">{d.note}</p>
      <div
        ref={viewport}
        className="diagram-scroll"
        data-fit={zoom === 0}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Give keyboard users a scroll target for wide drawings.
        tabIndex={0}
        role="region"
        aria-label="Scrollable diagram"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          ref={svg}
          role="img"
          aria-label={d.title + ' · ' + d.nodes.length + ' nodes, ' + g.edges.length + ' connections'}
          width={w * (zoom || 1)}
          height={h * (zoom || 1)}
          viewBox={'0 0 ' + w + ' ' + h}
          fontFamily="system-ui, sans-serif"
        >
          <title>{d.title}</title>
          <defs>
            <marker id={id} markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto">
              <path d="M1 1 L9 5 L1 9 Z" fill="var(--bg)" stroke="var(--fg)" />
            </marker>
          </defs>
          <rect width={w} height={h} fill="var(--bg)" />
          <text x="26" y="34" fill="var(--fg)" fontSize="17" fontWeight="600">
            {'relay  /  ' + d.title}
          </text>
          <g transform="translate(0,44)">
            {g.edges.map((e) => (
              <path
                key={e.id}
                d={e.path}
                fill="none"
                stroke="var(--fg)"
                strokeWidth="1.6"
                markerEnd={'url(#' + id + ')'}
              >
                <title>{d.edges[Number(e.id)]?.kind}</title>
              </path>
            ))}
            {g.nodes.map((n) => {
              const node = nodes.get(n.id)!;
              return (
                <g transform={'translate(' + n.x + ',' + n.y + ')'} key={n.id}>
                  <title>{node.name + ' · ' + node.items.join(', ')}</title>
                  <rect width={n.w} height={n.h} rx="5" stroke="var(--line2)" fill="var(--s2)" />
                  {node.kind === 'package' && <path d="M0 0v-8h54l8 8" fill="var(--s2)" stroke="var(--line2)" />}
                  <text x="12" y="18" fontSize="11" fill="var(--fg)">
                    {'«' + node.kind + '»'}
                  </text>
                  <text x="12" y="39" fontSize="13" fill="var(--fg)" fontWeight="600">
                    {clip(node.name)}
                  </text>
                  <path d="M0 51h240" stroke="var(--line2)" />
                  {node.items.slice(0, 6).map((m, i) => (
                    <text key={i} x="12" y={70 + i * 18} fill="var(--fg2)" fontFamily="monospace" fontSize="12">
                      {clip(m)}
                    </text>
                  ))}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <details className="diagram-outline">
        <summary>Text view · {d.nodes.length} nodes · {g.edges.length} connections</summary>
        <ul>
          {d.nodes.map(n => <li key={n.id}>
            <strong>{n.kind === 'package' && n.id !== '/' ? n.id : n.name}</strong>
            {n.items.length > 0 && ' · ' + n.items.join(', ')}
            {d.edges.filter(e => e.from === n.id && nodes.has(e.to)).map((e, i) =>
              <div key={i}>{e.kind} → {nodes.get(e.to)?.name}</div>)}
          </li>)}
        </ul>
      </details>
    </section>
  );
}
