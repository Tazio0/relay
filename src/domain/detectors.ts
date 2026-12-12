// Heuristic detectors. They read file contents that were already fetched (a repository
// snapshot) and propose relationships. Everything they produce starts as `inferred`: a
// person must confirm it before it counts as confirmed evidence. They run no code and make
// no requests, and every one of them is bounded.

import { globMatches, normalizePath } from './glob.ts';
import { edgeId } from './graph.ts';
import type { Manifest } from './manifest.ts';
import type { DomainDependency } from './types.ts';
import { compareText } from './util.ts';

export const DETECTOR_LIMITS = { files: 5000, bytesPerFile: 512 * 1024, totalBytes: 20 * 1024 * 1024, relations: 20000, routes: 500, identifiers: 200 } as const;

export type SourceFile = { path: string; content: string };

/** A relationship between two files: `to` depends on `from`. */
export type Relation = { from: string; to: string; kind: string; detector: string; line: number; evidence: string };

export type DetectorReport = {
  relations: Relation[];
  filesRead: number;
  /** Files skipped, with the reason. Never silently dropped. */
  skipped: { path: string; reason: string }[];
  /** Imports that could not be resolved to a file in the snapshot (bare packages, aliases). */
  unresolved: number;
  truncated: boolean;
};

function usable(files: readonly SourceFile[]): { files: SourceFile[]; skipped: DetectorReport['skipped']; truncated: boolean } {
  const out: SourceFile[] = [];
  const skipped: DetectorReport['skipped'] = [];
  let total = 0;
  let truncated = false;
  const seen = new Set<string>();
  for (const f of [...files].sort((a, b) => compareText(a.path, b.path))) {
    const path = normalizePath(f.path);
    if (path === null) { skipped.push({ path: f.path.slice(0, 200), reason: 'unusable path' }); continue; }
    if (seen.has(path)) continue;
    seen.add(path);
    if (out.length >= DETECTOR_LIMITS.files) { truncated = true; skipped.push({ path, reason: `more than ${DETECTOR_LIMITS.files} files` }); continue; }
    if (f.content.length > DETECTOR_LIMITS.bytesPerFile) { skipped.push({ path, reason: 'file is larger than 512 KiB' }); continue; }
    if (f.content.includes('\u0000')) { skipped.push({ path, reason: 'binary file' }); continue; }
    total += f.content.length;
    if (total > DETECTOR_LIMITS.totalBytes) { truncated = true; skipped.push({ path, reason: 'total size limit reached' }); continue; }
    out.push({ path, content: f.content });
  }
  return { files: out, skipped, truncated };
}

// ---------------------------------------------------------------------------
// 1. Local TypeScript / JavaScript imports
// ---------------------------------------------------------------------------

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json'];
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;

function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

function resolveRelative(fromPath: string, specifier: string, known: ReadonlySet<string>): string | null {
  const parts = dirname(fromPath) === '' ? [] : dirname(fromPath).split('/');
  for (const seg of specifier.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null; // would leave the repository
      parts.pop();
    } else parts.push(seg);
  }
  const base = parts.join('/');
  const candidates = [base];
  // TypeScript allows "./x.js" to mean "./x.ts".
  const stripped = base.replace(/\.(?:[cm]?js|jsx)$/, '');
  if (stripped !== base) for (const ext of ['.ts', '.tsx', '.mts', '.cts']) candidates.push(stripped + ext);
  for (const ext of EXTENSIONS) candidates.push(base + ext);
  for (const ext of EXTENSIONS) candidates.push(`${base}/index${ext}`);
  return candidates.find((c) => known.has(c)) ?? null;
}

/** Local relative imports between files that are in the snapshot. Bare packages are not followed. */
export function detectImports(input: readonly SourceFile[]): DetectorReport {
  const { files, skipped, truncated } = usable(input);
  const known = new Set(files.map((f) => f.path));
  const relations: Relation[] = [];
  let unresolved = 0;
  const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"])([^'"\n]{1,300})\1/;
  for (const file of files) {
    if (!CODE_FILE.test(file.path)) continue;
    let inBlock = false;
    const lines = file.content.split('\n');
    for (let n = 0; n < lines.length; n++) {
      let line = lines[n]!;
      if (inBlock) {
        const end = line.indexOf('*/');
        if (end === -1) continue;
        line = line.slice(end + 2);
        inBlock = false;
      }
      // Drop block comments that open and close on this line, then note one that stays open.
      line = line.replace(/\/\*.*?\*\//g, ' ');
      const open = line.indexOf('/*');
      if (open !== -1) { line = line.slice(0, open); inBlock = true; }
      if (/^\s*\/\//.test(line)) continue;
      const m = specifier.exec(line);
      if (!m) continue;
      const spec = m[2]!;
      if (!spec.startsWith('./') && !spec.startsWith('../')) { unresolved++; continue; }
      const target = resolveRelative(file.path, spec, known);
      if (!target) { unresolved++; continue; }
      if (target === file.path) continue;
      if (relations.length >= DETECTOR_LIMITS.relations) return { relations, filesRead: files.length, skipped, unresolved, truncated: true };
      relations.push({ from: target, to: file.path, kind: 'imports', detector: 'imports', line: n + 1, evidence: `${file.path}:${n + 1} imports ${target}` });
    }
  }
  return { relations: dedupe(relations), filesRead: files.length, skipped, unresolved, truncated };
}

// ---------------------------------------------------------------------------
// 2. Exact references to API routes and operation ids
// ---------------------------------------------------------------------------

export type ApiRoute = { path: string; operationId?: string };

/** Pull route paths and operation ids out of an OpenAPI document written as JSON or YAML. */
export function extractApiRoutes(specText: string): ApiRoute[] {
  const routes: ApiRoute[] = [];
  const seen = new Set<string>();
  const add = (path: string, operationId?: string) => {
    if (path.length < 3 || path === '/' || seen.has(path)) return;
    seen.add(path);
    routes.push(operationId ? { path, operationId } : { path });
  };
  let current: string | null = null;
  for (const line of specText.split('\n')) {
    const y = /^ {0,4}['"]?(\/[A-Za-z0-9_\-{}./:]*)['"]?:\s*$/.exec(line);
    const j = /^\s*"(\/[A-Za-z0-9_\-{}./:]*)"\s*:\s*\{/.exec(line);
    const p = y?.[1] ?? j?.[1];
    if (p) { current = p; add(p); continue; }
    const op = /\boperationId['"]?\s*:\s*['"]?([A-Za-z_][A-Za-z0-9_.-]{2,})['"]?/.exec(line);
    if (op && current) {
      const existing = routes.find((r) => r.path === current);
      if (existing && !existing.operationId) existing.operationId = op[1]!;
    }
    if (routes.length >= DETECTOR_LIMITS.routes) break;
  }
  return routes;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Files that mention a route path or operation id from the spec exactly. */
export function detectRouteReferences(specPath: string, specText: string, input: readonly SourceFile[]): DetectorReport {
  const { files, skipped, truncated } = usable(input);
  const routes = extractApiRoutes(specText);
  const relations: Relation[] = [];
  const patterns = routes.flatMap((r) => [
    { label: r.path, re: new RegExp(`(?<![A-Za-z0-9_/{}.-])${escapeRegex(r.path)}(?![A-Za-z0-9_{}-])`) },
    ...(r.operationId ? [{ label: r.operationId, re: new RegExp(`(?<![A-Za-z0-9_])${escapeRegex(r.operationId)}(?![A-Za-z0-9_])`) }] : []),
  ]);
  for (const file of files) {
    if (file.path === specPath) continue;
    const lines = file.content.split('\n');
    const reported = new Set<string>();
    for (let n = 0; n < lines.length && reported.size < 3; n++) {
      for (const p of patterns) {
        if (reported.has(p.label) || !p.re.test(lines[n]!)) continue;
        reported.add(p.label);
        if (relations.length >= DETECTOR_LIMITS.relations) return { relations, filesRead: files.length, skipped, unresolved: 0, truncated: true };
        relations.push({ from: specPath, to: file.path, kind: 'references', detector: 'route-reference', line: n + 1, evidence: `${file.path}:${n + 1} references ${p.label}` });
      }
    }
  }
  return { relations: dedupe(relations), filesRead: files.length, skipped, unresolved: 0, truncated };
}

// ---------------------------------------------------------------------------
// 3. Objects changed by a SQL migration
// ---------------------------------------------------------------------------

/** Table and column names a migration renames, adds, drops or alters. */
export function extractMigrationObjects(sql: string): string[] {
  const names = new Set<string>();
  const clean = sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const ident = '"?([A-Za-z_][A-Za-z0-9_]*)"?';
  const patterns = [
    new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?(?:\\w+\\.)?${ident}`, 'gi'),
    new RegExp(`\\bCREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:\\w+\\.)?${ident}`, 'gi'),
    new RegExp(`\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:\\w+\\.)?${ident}`, 'gi'),
    new RegExp(`\\bRENAME\\s+COLUMN\\s+${ident}\\s+TO\\s+${ident}`, 'gi'),
    new RegExp(`\\b(?:ADD|DROP|ALTER)\\s+COLUMN\\s+(?:IF\\s+(?:NOT\\s+)?EXISTS\\s+)?${ident}`, 'gi'),
    new RegExp(`\\bRENAME\\s+TO\\s+${ident}`, 'gi'),
  ];
  for (const re of patterns) {
    for (const m of clean.matchAll(re)) {
      for (const g of m.slice(1)) if (g && g.length >= 4) names.add(g);
      if (names.size >= DETECTOR_LIMITS.identifiers) return [...names].sort(compareText);
    }
  }
  return [...names].sort(compareText);
}

/** Files that mention an object a migration changes, by exact whole-word match. */
export function detectMigrationReferences(migrationPath: string, migrationSql: string, input: readonly SourceFile[]): DetectorReport & { objects: string[] } {
  const objects = extractMigrationObjects(migrationSql);
  const { files, skipped, truncated } = usable(input);
  const relations: Relation[] = [];
  if (objects.length) {
    const re = new RegExp(`(?<![A-Za-z0-9_])(${objects.map(escapeRegex).join('|')})(?![A-Za-z0-9_])`);
    for (const file of files) {
      if (file.path === migrationPath || file.path.endsWith('.sql')) continue;
      const lines = file.content.split('\n');
      for (let n = 0; n < lines.length; n++) {
        const m = re.exec(lines[n]!);
        if (!m) continue;
        if (relations.length >= DETECTOR_LIMITS.relations) return { relations, filesRead: files.length, skipped, unresolved: 0, truncated: true, objects };
        relations.push({ from: migrationPath, to: file.path, kind: 'references', detector: 'migration-object', line: n + 1, evidence: `${file.path}:${n + 1} mentions ${m[1]}, changed by ${migrationPath}` });
        break; // one line of evidence per file is enough
      }
    }
  }
  return { relations: dedupe(relations), filesRead: files.length, skipped, unresolved: 0, truncated, objects };
}

function dedupe(relations: Relation[]): Relation[] {
  const seen = new Set<string>();
  const out: Relation[] = [];
  for (const r of [...relations].sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to) || a.line - b.line)) {
    const key = `${r.from}\u0000${r.to}\u0000${r.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

// ---------------------------------------------------------------------------
// From files to resources
// ---------------------------------------------------------------------------

/** Lift file relationships to resource relationships using the manifest's path patterns. Inferred only. */
export function relationsToEdges(relations: readonly Relation[], manifest: Manifest): DomainDependency[] {
  const owners = (path: string) => manifest.resources.filter((r) => r.paths.some((p) => globMatches(p, path))).map((r) => r.id);
  const out = new Map<string, DomainDependency>();
  for (const rel of relations) {
    for (const from of owners(rel.from)) {
      for (const to of owners(rel.to)) {
        if (from === to) continue;
        const id = edgeId(from, to, rel.kind);
        if (out.has(id)) continue;
        out.set(id, {
          id,
          prerequisite: from,
          dependent: to,
          kind: rel.kind,
          evidence: rel.evidence,
          confidence: 'inferred',
          source: `detector:${rel.detector}`,
          locator: `${rel.to}:${rel.line}`,
          review: { status: 'unreviewed' },
        });
      }
    }
  }
  return [...out.values()].sort((a, b) => compareText(a.id, b.id));
}
