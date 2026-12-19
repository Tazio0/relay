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

type Declaration = Shape & { parent?: string; implemented?: string[]; associations?: string[] };

function javaClean(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\r\n]/g, ' '))
    .replace(/\/\/[^\r\n]*/g, (m) => ' '.repeat(m.length))
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, (m) => ' '.repeat(m.length));
}

function braceAt(text: string, open: number): number {
  let depth = 0;
  for (let i = 0; i <= open; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}') depth--;
  }
  return depth;
}

function javaVisibility(line: string): string {
  if (/\bprivate\b/.test(line)) return '-';
  if (/\bprotected\b/.test(line)) return '#';
  if (/^\s*(?:public\s+)?(?:static\s+)?(?:[\w<>,?.[\]]+\s+)+[A-Za-z_$]\w*\s*\(/.test(line)) return '+';
  return /^\s*public\b/.test(line) ? '+' : '~';
}

// Conservative Java declaration scanner for UML. It never executes source or emits bodies/literals.
export function declarations(code: string, path: string): Declaration[] {
  if (/\.java$/i.test(path)) {
    const found: Declaration[] = [];
    const clean = javaClean(code);
    const re =
      /(?:^|\n)\s*(?:@[A-Za-z_$][\w$]*(?:\([^;]*?\))?\s*)*(?:(?:public|protected|private|abstract|final|sealed|static)\s+)*(class|interface|enum|record|@interface)\s+([A-Za-z_$][\w$]*)(?:<[^>{}]+>)?([^{};]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(clean)) && found.length < 24) {
      const declaration = m[0];
      const name = m[2]!;
      const header = m[3] ?? '';
      const openOffset = clean.indexOf('{', re.lastIndex - m[0].length);
      if (openOffset < 0) continue;
      if (braceAt(clean, openOffset - 1) !== 0) continue;
      let depth = 1;
      let close = openOffset + 1;
      for (; close < clean.length && depth > 0; close++) {
        if (clean[close] === '{') depth++;
        if (clean[close] === '}') depth--;
      }
      if (depth !== 0) continue;
      const body = clean.slice(openOffset + 1, close - 1);
      const kind =
        m[1] === '@interface'
          ? 'annotation'
          : /\babstract\s+class\b/.test(declaration)
            ? 'abstract'
            : m[1]!;
      const items: string[] = [];
      const implemented = [...header.matchAll(/\bimplements\s+([^{]+)/gi)][0]?.[1]
        ?.split(',')
        .map((x) => x.trim().split(/\s+/)[0]!.replace(/[<].*$/, '').replace(/\s.*$/, ''))
        .filter(Boolean) ?? [];
      const parent = [...header.matchAll(/\bextends\s+([A-Za-z_$][\w$.]*)/gi)][0]?.[1];
      if (kind === 'enum') {
        const constants = body
          .split('\n')
          .join(' ')
          .split(';')[0]!
          .split(',')
          .map((x) => x.trim().replace(/\(.*$/, '').replace(/^\w+\s+/, ''))
          .filter((x) => /^[A-Z][A-Z0-9_]*$/.test(x));
        items.push(...constants.slice(0, 6));
      } else if (kind === 'record') {
        const components = header.match(/^\s*\(([^)]*)\)/)?.[1];
        if (components) {
          items.push(...components.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 6).map((x) => x + ''));
        }
      } else {
        const memberBody = body
          .replace(/\b(?:if|for|while|switch|try|catch)\s*\([^{}]*\)\s*\{[^{}]*\}/gs, ' ')
          .replace(/\{[^{}]*\}/g, ' ');
        for (const raw of memberBody.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)) {
          if (items.length >= 6) break;
          if (/^(?:public|protected|private|static|final|abstract|synchronized|native|default|transient|volatile|\s)/.test(raw) === false) continue;
          const line = raw.replace(/;$/, '').trim();
          const method = /^((?:public|protected|private)\s+)?(?:(?:static|final|abstract|synchronized|native|default)\s+)*(?:<[^>]+>\s+)?([^(){};]+)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/.exec(line);
          if (method) {
            const visibility = javaVisibility(line);
            const member = visibility + ' ' + (method[3] === name ? method[3]! : method[3]! + '(') +
              (method[3] === name ? '(' + (method[4] ?? '').replace(/\s+/g, ' ') + ')' : '') +
              (method[3] === name ? '' : ')');
            if (!items.includes(member)) items.push(member);
            continue;
          }
          const field = /^((?:public|protected|private)\s+)?(?:(?:static|final|transient|volatile)\s+)*([^(){};]+)\s+([A-Za-z_$][\w$]*)\s*$/.exec(line);
          if (field) {
            const type = field[2]!.trim();
            const visibility = javaVisibility(line);
            const member = visibility + ' ' + field[3]! + ' : ' + type;
            if (!items.includes(member)) items.push(member);
          }
        }
      }
      found.push({
        id: path + '#' + name,
        name,
        kind,
        items,
        parent,
        implemented,
        associations: [],
      });
    }
    return found;
  }

  const found: Declaration[] = [];
  let active: Declaration | undefined;
  let indent = 0;
  for (const line of code.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/)) {
    if (line.length > 600 || !line.trim() || /^\s*(?:\/\/|#)/.test(line)) continue;
    const text = line.trim();
    const pos = line.search(/\S/);
    if (pos <= indent) active = undefined;
    const m =
      /^(?:(?:export|default|public|private|abstract|final|sealed|internal|open|data|pub|declare|static|partial)\s+)*(class|interface|record|struct|enum|type)\s+(\w+)(?:<[^>]+>)?(?:\s*(?:extends\s+|implements\s+|:\s*|\()(\w+))?/.exec(text);
    if (m) {
      if (found.length >= 24) break;
      indent = pos;
      active = { id: path + '#' + m[2], name: m[2]!, kind: m[1]!, items: [], parent: m[3] };
      found.push(active);
    } else if (active && active.items.length < 6) {
      const method =
        /^(?:(?:public|private|protected|static|readonly|override|async|def|function|func|fn|abstract|final|suspend|fun|get|set)\s+)*(?:[\w<>,?.[\]]+\s+)?([A-Za-z_$][\w$]*)\s*(?:\??\s*[:=;]|\()/.exec(text);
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
    const declaration = n as Declaration;
    const outgoing: { from: string; to: string; kind: string }[] = [];
    if (declaration.parent) {
      const parent = nodes.find((p) => p.name === declaration.parent && p.id !== n.id);
      if (parent) outgoing.push({ from: n.id, to: parent.id, kind: 'extends' });
    }
    for (const interfaceName of declaration.implemented ?? []) {
      const implemented = nodes.find((p) => p.name === interfaceName && p.id !== n.id);
      if (implemented) outgoing.push({ from: n.id, to: implemented.id, kind: 'implements' });
    }
    for (const associationName of declaration.associations ?? []) {
      const associated = nodes.find((p) => p.name === associationName && p.id !== n.id);
      if (associated) outgoing.push({ from: n.id, to: associated.id, kind: 'association' });
    }
    return outgoing;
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

export function moduleDependenciesFromContents(
  files: readonly { path: string; content: string }[],
  head: string,
): Diagram {
  const modules = files.slice(0, 32).map((file) => ({
    id: file.path,
    name: dirname(file.path) || '/',
    kind: 'module',
    items: [file.path.split('/').at(-1) ?? file.path],
  }));
  const nodes = [...new Map(modules.map((module) => [module.name, {
    id: module.name,
    name: module.name,
    kind: 'package',
    items: modules.filter((item) => item.name === module.name).map((item) => item.items[0]!).slice(0, 6),
  }])).values()].slice(0, 32);
  const ids = new Set(nodes.map((node) => node.id));
  const edges: Diagram['edges'] = [];
  for (const file of files.slice(0, 32)) {
    const from = dirname(file.path) || '/';
    for (const match of file.content.matchAll(/(?:from\s+|require\()['"]([.][^'"]+|[@][^'"]+)['"]/g)) {
      const target = match[1]!.replace(/^[.]+\//, '');
      const candidate = nodes.find((node) => target.startsWith(node.name.replace(/^\//, '')) || node.name.endsWith(target));
      if (candidate && ids.has(candidate.id) && candidate.id !== from) {
        edges.push({ from, to: candidate.id, kind: 'imports' });
      }
    }
  }
  const uniqueEdges = [...new Map(edges.map((edge) => [edge.from + '>' + edge.to, edge])).values()];
  const cyclic = new Set(uniqueEdges.filter((edge) => uniqueEdges.some((other) => other.from === edge.to && other.to === edge.from)).flatMap((edge) => [edge.from, edge.to]));
  return {
    title: 'Module dependencies',
    nodes,
    edges: uniqueEdges,
    note: head.slice(0, 10) + ' · Static import inference. ' +
      (cyclic.size ? 'Circular dependencies detected between ' + [...cyclic].join(', ') + '. ' : '') +
      'Partial view; package boundaries and external dependencies are not executed.',
  };
}

export function databaseErFromContents(files: readonly { path: string; content: string }[], head: string): Diagram {
  const nodes: Shape[] = [];
  const edges: Diagram['edges'] = [];
  for (const file of files.slice(0, 32)) {
    for (const match of file.content.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?["`]?([a-zA-Z0-9_]+)/gi)) {
      const table = match[1]!;
      const section = file.content.slice(match.index, file.content.indexOf(';', match.index));
      const columns = [...section.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*)\s+(?:uuid|text|integer|bigint|boolean|timestamptz|jsonb|varchar|numeric)\b/gi)]
        .map((column) => column[1]!)
        .filter((column) => !['create', 'table', 'references'].includes(column.toLowerCase()))
        .slice(0, 6);
      nodes.push({ id: table, name: table, kind: 'entity', items: columns });
      for (const reference of section.matchAll(/references\s+(?:public\.)?([a-zA-Z0-9_]+)/gi)) {
        edges.push({ from: table, to: reference[1]!, kind: 'references' });
      }
    }
  }
  return {
    title: 'Database ER',
    nodes: [...new Map(nodes.map((node) => [node.name, node])).values()].slice(0, 32),
    edges: edges.filter((edge) => nodes.some((node) => node.name === edge.to)),
    note: head.slice(0, 10) + ' · SQL/Prisma/Drizzle-compatible static inference. No database is executed.',
  };
}

export function apiServiceMapFromContents(files: readonly { path: string; content: string }[], head: string): Diagram {
  const nodes: Shape[] = [{ id: 'client', name: 'Client', kind: 'component', items: ['browser / MCP'] }];
  const edges: Diagram['edges'] = [];
  for (const file of files.slice(0, 32)) {
    for (const match of file.content.matchAll(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+([/][A-Za-z0-9{}:_.?/-]+)/gi)) {
      const route = match[1]!;
      const id = 'route:' + route;
      if (!nodes.some((node) => node.id === id)) nodes.push({ id, name: route, kind: 'api', items: [match[0].split(/\s+/)[0]!] });
      edges.push({ from: 'client', to: id, kind: 'calls' });
    }
  }
  return {
    title: 'API/service relationships',
    nodes: nodes.slice(0, 32),
    edges,
    note: head.slice(0, 10) + ' · Route strings inferred statically. It does not verify a live endpoint.',
  };
}

export function sequenceFlowFromApi(files: readonly { path: string; content: string }[], head: string): Diagram {
  const nodes: Shape[] = [
    { id: 'user', name: 'User', kind: 'actor', items: ['request'] },
    { id: 'relay', name: 'Relay', kind: 'component', items: ['handler'] },
  ];
  const edges: Diagram['edges'] = [{ from: 'user', to: 'relay', kind: 'potential request' }];
  for (const file of files.slice(0, 32)) {
    for (const match of file.content.matchAll(/(?:fetch|axios|rpc)\s*\(?\s*['"`]?([/A-Za-z0-9_.?-]+)/gi)) {
      const service = match[1]!;
      const id = 'service:' + service;
      if (!nodes.some((node) => node.id === id)) nodes.push({ id, name: service, kind: 'service', items: ['inferred call'] });
      edges.push({ from: 'relay', to: id, kind: 'potential call' });
    }
  }
  return {
    title: 'Sequence (potential flow)',
    nodes: nodes.slice(0, 32),
    edges,
    note: head.slice(0, 10) + ' · Statically inferred potential sequence. It is not runtime trace evidence.',
  };
}

export function systemArchitecture(head: string): Diagram {
  const nodes: Shape[] = [
    { id: 'browser', name: 'Browser', kind: 'component', items: ['Next.js UI'] },
    { id: 'app', name: 'Relay application', kind: 'component', items: ['Next.js server'] },
    { id: 'provider', name: 'Repository providers', kind: 'component', items: ['GitHub / GitLab'] },
    { id: 'db', name: 'PostgreSQL', kind: 'component', items: ['Amplify Data API'] },
  ];
  return {
    title: 'System architecture',
    nodes,
    edges: [
      { from: 'browser', to: 'app', kind: 'HTTP' },
      { from: 'app', to: 'provider', kind: 'authorized reads / webhooks' },
      { from: 'app', to: 'db', kind: 'Data API / RLS' },
    ],
    note: head.slice(0, 10) + ' · Architectural view grounded in the Relay runtime.',
  };
}
