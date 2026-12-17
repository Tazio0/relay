import { validHead } from '../domain/branch.ts';
import type { Diagram, Shape, Tree } from '../domain/project.ts';
import { basePath, row } from './branchEvidence.ts';
import type { Choice, Provider } from '../live/providers.ts';
import type { Read } from './providerRepos.ts';

const source = /\.(?:[jt]sx?|mjs|py|java|cs|kt|php|rb|cpp|hpp|swift|dart|go|rs)$/i;
const generated = /(^|\/)(?:node_modules|vendor|dist|build|coverage|\.next|target|__pycache__)\//i;
const dirname = (path: string) => path.split('/').slice(0, -1).join('/');
export function folders(tree: Tree, scope = '') {
  const paths = new Set<string>();
  function add(path: string) {
    if (!path || generated.test(path + '/')) return;
    const parts = path.split('/');
    for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join('/'));
  }
  // Keep the active folder and its parents reachable when the provider pages a subtree.
  if (
    scope &&
    (tree.files.some((f) => f.path.startsWith(scope + '/')) ||
      tree.directories?.some((d) => d.startsWith(scope + '/')))
  )
    add(scope);
  const candidates = [...(tree.directories ?? []), ...tree.files.map((f) => dirname(f.path))];
  for (const dir of candidates.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))) {
    add(dir);
    if (paths.size >= 250) break;
  }
  return [...paths].slice(0, 250);
}
export function packages(tree: Tree, scope: string): Diagram {
  const names = new Map<string, string[]>();
  const edges: Diagram['edges'] = [];
  const prefix = scope ? scope + '/' : '';
  function add(path: string, directory: boolean) {
    if (!path.startsWith(prefix) || generated.test(directory ? path + '/' : path)) return;
    const parts = path.slice(prefix.length).split('/');
    const file = directory ? null : parts.pop()!;
    let parent = '';
    for (let i = 0; i <= Math.min(parts.length, 2); i++) {
      const id = parts.slice(0, i).join('/') || '/';
      if (!names.has(id)) {
        names.set(id, []);
        if (parent) edges.push({ from: parent, to: id, kind: 'contains' });
      }
      if (file) names.get(id)!.push(file);
      parent = id;
    }
  }
  for (const dir of tree.directories ?? []) add(dir, true);
  for (const file of tree.files) add(file.path, false);
  const nodes = [...names]
    .sort(([a], [b]) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, 32)
    .map(([id, files]) => ({
      id,
      name: id === '/' ? scope || '/' : id.split('/').at(-1)!,
      kind: 'package',
      items: [
        files.length
          ? files.length + (files.length === 1 ? ' file' : ' files') + (tree.limited ? ' seen' : '')
          : 'Folder',
        ...files.filter((p) => source.test(p)).slice(0, 2),
      ],
    }));
  const kept = new Set(nodes.map((n) => n.id));
  return {
    title: 'UML packages',
    nodes,
    edges: edges.filter((e) => kept.has(e.from) && kept.has(e.to)),
    note:
      tree.head.slice(0, 10) +
      ' · Folder containment, two levels. ' +
      (tree.limited || names.size > nodes.length
        ? 'Partial view. Choose a folder for more detail.'
        : 'Generated folders excluded.'),
  };
}

type Declaration = Shape & { parent?: string };
// Conservative declaration scanner. Never execute source or return method bodies, literals or comments.
export function declarations(code: string, path: string): Declaration[] {
  const found: Declaration[] = [];
  let active: Declaration | undefined;
  let indent = 0;
  for (const line of code.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/)) {
    if (line.length > 600 || !line.trim() || /^\s*(?:\/\/|#)/.test(line)) continue;
    const text = line.trim();
    const pos = line.search(/\S/);
    if (pos <= indent) active = undefined;
    const m =
      /^(?:(?:export|default|public|private|abstract|final|sealed|internal|open|data|pub|declare|static|partial)\s+)*(class|interface|record|struct|enum|type)\s+(\w+)(?:<[^>]+>)?(?:\s*(?:extends\s+|implements\s+|:\s*|\()(\w+))?/.exec(
        text,
      );
    if (m) {
      if (found.length >= 24) break;
      indent = pos;
      active = { id: path + '#' + m[2], name: m[2]!, kind: m[1]!, items: [], parent: m[3] };
      found.push(active);
    } else if (active && active.items.length < 6) {
      const method =
        /^(?:(?:public|private|protected|static|readonly|override|async|def|function|func|fn|abstract|final|suspend|fun|get|set)\s+)*(?:[\w<>,?.[\]]+\s+)?([A-Za-z_$][\w$]*)\s*(?:\??\s*[:=;]|\()/.exec(
          text,
        );
      if (method && !/^(if|for|switch|while|catch|return|throw|const|let|var|new|super|this)\b/.test(text)) {
        const field = method[1] + (method[0].endsWith('(') ? '()' : '');
        if (!active.items.includes(field)) active.items.push(field);
      }
    }
  }
  return found;
}

export async function classes(
  tree: Tree,
  scope: string,
  provider: Provider,
  repo: Choice,
  read: Read,
): Promise<Diagram> {
  const files = tree.files.filter(
    (f) =>
      (!scope || f.path.startsWith(scope + '/')) &&
      !generated.test(f.path) &&
      source.test(f.path) &&
      !/(?:^|\/)(?:tests?|__tests__)\//.test(f.path) &&
      !/\.(?:min|test|spec|d)\.[jt]sx?$/.test(f.path),
  );
  const chosen = files.filter((f) => f.size === null || f.size < 96000).slice(0, 18);
  const found: Declaration[] = [];
  let inspected = 0;
  const base = basePath(provider, repo) + (provider === 'github' ? '/git/blobs/' : '/repository/blobs/');
  for (let start = 0; start < chosen.length; start += 3) {
    const batch = await Promise.all(
      chosen.slice(start, start + 3).map(async (f) => {
        if (!validHead(f.sha)) throw new Error('selection');
        const file = row(await read(base + f.sha));
        if (file.encoding !== 'base64' || typeof file.content !== 'string' || file.content.length > 132000)
          return [];
        const raw = Buffer.from(file.content, 'base64');
        if (raw.length > 96000 || raw.includes(0)) return [];
        inspected++;
        return declarations(raw.toString('utf8'), f.path);
      }),
    );
    found.push(...batch.flat());
  }
  const unique = [...new Map(found.map((d) => [d.id, d])).values()];
  const nodes = unique.slice(0, 32);
  const edges = nodes.flatMap((n) => {
    const matches = nodes.filter((p) => n.parent === p.name && p.id !== n.id);
    return matches.length === 1 ? [{ from: n.id, to: matches[0]!.id, kind: 'extends' }] : [];
  });
  return {
    title: 'UML classes',
    nodes,
    edges,
    note:
      tree.head.slice(0, 10) +
      ' · Inferred from ' +
      inspected +
      ' of ' +
      files.length +
      ' eligible files. Up to 18 files, 32 types and six members per type. Select a folder to narrow the scan.',
  };
}
