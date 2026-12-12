// The reviewed `.relay.json` manifest (version 1). It is data only: it is parsed and checked,
// never executed, and nothing in it is fetched. Declared links start as confirmed because a
// person reviewed the file; everything detected from code starts as inferred (see detectors.ts).

import { globMatches, normalizePath, patternProblem } from './glob.ts';
import { parseJson } from './json.ts';
import { validatePolicy } from './readiness.ts';
import { edgeId } from './graph.ts';
import type { Confidence, DomainDependency, DomainResource, Gate, GateKind, Policy, ResourceKind } from './types.ts';
import { compareText, hasControlChars } from './util.ts';

export const MANIFEST_VERSION = 1;
export const MANIFEST_FILE = '.relay.json';

export const LIMITS = {
  bytes: 256 * 1024,
  resources: 1000,
  dependencies: 5000,
  gates: 20,
  patternsPerResource: 20,
  label: 120,
  evidence: 200,
  project: 80,
  changedPaths: 5000,
} as const;

export const RESOURCE_KINDS: readonly ResourceKind[] = [
  'file', 'component', 'migration', 'api', 'consumer', 'test', 'workflow', 'docs', 'wiki', 'issue', 'pull-request', 'board-item', 'milestone', 'release',
];
const GATE_KINDS: readonly GateKind[] = ['check', 'recorded', 'manual'];
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const KIND = /^[a-z][a-z-]{0,30}$/;

export type Issue = { severity: 'error' | 'warning'; path: string; message: string; line: number; column: number };

export type ManifestResource = { id: string; label: string; kind: ResourceKind; paths: string[]; owner?: string };
export type ManifestDependency = { from: string; to: string; evidence: string; kind: string; confidence: Confidence };
export type Manifest = {
  relay: 1;
  project: string;
  resources: ManifestResource[];
  dependencies: ManifestDependency[];
  gates: Gate[];
  advisoryKinds: ResourceKind[];
};

export type ManifestResult = { ok: true; manifest: Manifest; warnings: Issue[] } | { ok: false; errors: Issue[]; warnings: Issue[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseManifest(text: string): ManifestResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const fail = (): ManifestResult => ({ ok: false, errors, warnings });

  if (typeof text !== 'string') {
    errors.push({ severity: 'error', path: '', message: 'The manifest must be text.', line: 1, column: 1 });
    return fail();
  }
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > LIMITS.bytes) {
    errors.push({ severity: 'error', path: '', message: `The manifest is ${Math.round(bytes / 1024)} KiB; the limit is ${LIMITS.bytes / 1024} KiB.`, line: 1, column: 1 });
    return fail();
  }
  const parsed = parseJson(text);
  if (!parsed.ok) {
    errors.push({ severity: 'error', path: '', message: `Not valid JSON: ${parsed.error.message}.`, line: parsed.error.line, column: parsed.error.column });
    return fail();
  }
  const { value, positions } = parsed;
  const at = (path: string, key = false) => positions.get(key ? `${path}#key` : path) ?? positions.get(path) ?? { line: 1, column: 1 };
  const err = (path: string, message: string, key = false) => errors.push({ severity: 'error', path: path || '(root)', message, ...at(path, key) });
  const warn = (path: string, message: string) => warnings.push({ severity: 'warning', path: path || '(root)', message, ...at(path) });

  if (!isObject(value)) {
    err('', 'The manifest must be a JSON object.');
    return fail();
  }
  const known = new Set(['$schema', 'relay', 'project', 'resources', 'dependencies', 'gates', 'advisoryKinds']);
  for (const key of Object.keys(value)) if (!known.has(key)) err(`/${key}`, `Unknown property "${key}". Allowed: ${[...known].filter((k) => k !== '$schema').join(', ')}.`, true);

  if (value.relay !== MANIFEST_VERSION) err('/relay', `"relay" must be ${MANIFEST_VERSION} (the manifest format version).`);
  const project = value.project;
  if (typeof project !== 'string' || project.trim().length === 0 || project.length > LIMITS.project) err('/project', `"project" must be a name of 1 to ${LIMITS.project} characters.`);
  if (typeof value.$schema !== 'undefined' && typeof value.$schema !== 'string') err('/$schema', '"$schema" must be a string.');

  // Resources
  const resources: ManifestResource[] = [];
  const ids = new Set<string>();
  if (!Array.isArray(value.resources)) err('/resources', '"resources" must be a list.');
  else {
    if (value.resources.length === 0) err('/resources', 'List at least one resource.');
    if (value.resources.length > LIMITS.resources) err('/resources', `At most ${LIMITS.resources} resources are allowed; this has ${value.resources.length}.`);
    value.resources.slice(0, LIMITS.resources).forEach((raw: unknown, i: number) => {
      const p = `/resources/${i}`;
      if (!isObject(raw)) return err(p, 'A resource must be an object.');
      for (const key of Object.keys(raw)) if (!['id', 'label', 'kind', 'paths', 'owner'].includes(key)) err(`${p}/${key}`, `Unknown property "${key}" on a resource.`, true);
      const id = raw.id;
      if (typeof id !== 'string' || !ID.test(id)) err(`${p}/id`, 'A resource "id" is 1 to 64 lowercase letters, digits, ".", "_" or "-", starting with a letter or digit.');
      else if (ids.has(id)) err(`${p}/id`, `Duplicate resource id "${id}".`);
      else ids.add(id);
      const label = raw.label;
      if (typeof label !== 'string' || label.trim().length === 0 || label.length > LIMITS.label || hasControlChars(label)) err(`${p}/label`, `"label" must be 1 to ${LIMITS.label} characters of plain text.`);
      const kind = raw.kind;
      if (typeof kind !== 'string' || !RESOURCE_KINDS.includes(kind as ResourceKind)) err(`${p}/kind`, `"kind" must be one of: ${RESOURCE_KINDS.join(', ')}.`);
      const paths: string[] = [];
      if (raw.paths !== undefined) {
        if (!Array.isArray(raw.paths)) err(`${p}/paths`, '"paths" must be a list of patterns.');
        else {
          if (raw.paths.length > LIMITS.patternsPerResource) err(`${p}/paths`, `At most ${LIMITS.patternsPerResource} path patterns per resource.`);
          raw.paths.slice(0, LIMITS.patternsPerResource).forEach((pat: unknown, j: number) => {
            if (typeof pat !== 'string') return err(`${p}/paths/${j}`, 'A path pattern must be text.');
            const problem = patternProblem(pat);
            if (problem) err(`${p}/paths/${j}`, problem);
            else paths.push(pat);
          });
        }
      }
      const owner = raw.owner;
      if (owner !== undefined && (typeof owner !== 'string' || !ID.test(owner))) err(`${p}/owner`, '"owner" is a person id like "alice" (lowercase letters, digits, ".", "_", "-").');
      if (typeof id === 'string' && typeof label === 'string' && typeof kind === 'string') {
        resources.push({ id, label: label.trim(), kind: kind as ResourceKind, paths, ...(typeof owner === 'string' ? { owner } : {}) });
      }
    });
  }

  // Dependencies
  const dependencies: ManifestDependency[] = [];
  const pairs = new Set<string>();
  if (value.dependencies !== undefined && !Array.isArray(value.dependencies)) err('/dependencies', '"dependencies" must be a list.');
  else if (Array.isArray(value.dependencies)) {
    if (value.dependencies.length > LIMITS.dependencies) err('/dependencies', `At most ${LIMITS.dependencies} dependencies are allowed; this has ${value.dependencies.length}.`);
    value.dependencies.slice(0, LIMITS.dependencies).forEach((raw: unknown, i: number) => {
      const p = `/dependencies/${i}`;
      if (!isObject(raw)) return err(p, 'A dependency must be an object.');
      for (const key of Object.keys(raw)) if (!['from', 'to', 'evidence', 'kind', 'confidence'].includes(key)) err(`${p}/${key}`, `Unknown property "${key}" on a dependency.`, true);
      const { from, to, evidence } = raw;
      let valid = true;
      const bad = (path: string, message: string) => {
        valid = false;
        err(path, message);
      };
      if (typeof from !== 'string' || !ids.has(from)) bad(`${p}/from`, typeof from === 'string' ? `"from" names "${from}", which is not a listed resource.` : '"from" must name a resource id.');
      if (typeof to !== 'string' || !ids.has(to)) bad(`${p}/to`, typeof to === 'string' ? `"to" names "${to}", which is not a listed resource.` : '"to" must name a resource id.');
      if (typeof from === 'string' && from === to) bad(`${p}/to`, 'A resource cannot depend on itself.');
      if (typeof evidence !== 'string' || evidence.trim().length === 0 || evidence.length > LIMITS.evidence || hasControlChars(evidence)) bad(`${p}/evidence`, `"evidence" must explain the link in 1 to ${LIMITS.evidence} characters.`);
      const kind = raw.kind === undefined ? 'declares' : raw.kind;
      if (typeof kind !== 'string' || !KIND.test(kind)) bad(`${p}/kind`, '"kind" is a short lowercase word such as "declares", "consumes" or "covers".');
      const confidence = raw.confidence === undefined ? 'confirmed' : raw.confidence;
      if (confidence !== 'confirmed' && confidence !== 'inferred') bad(`${p}/confidence`, '"confidence" must be "confirmed" or "inferred".');
      if (valid && typeof from === 'string' && typeof to === 'string' && typeof evidence === 'string' && typeof kind === 'string') {
        const key = `${from}\u0000${to}\u0000${kind}`;
        if (pairs.has(key)) err(p, `Duplicate dependency ${from} → ${to} (${kind}).`);
        pairs.add(key);
        dependencies.push({ from, to, evidence: evidence.trim(), kind, confidence: confidence as Confidence });
      }
    });
  }

  // Gates (optional policy)
  const gates: Gate[] = [];
  if (value.gates !== undefined && !Array.isArray(value.gates)) err('/gates', '"gates" must be a list.');
  else if (Array.isArray(value.gates)) {
    if (value.gates.length > LIMITS.gates) err('/gates', `At most ${LIMITS.gates} gates are allowed.`);
    value.gates.slice(0, LIMITS.gates).forEach((raw: unknown, i: number) => {
      const p = `/gates/${i}`;
      if (!isObject(raw)) return err(p, 'A gate must be an object.');
      for (const key of Object.keys(raw)) if (!['id', 'name', 'kind', 'check', 'after', 'covers', 'description'].includes(key)) err(`${p}/${key}`, `Unknown property "${key}" on a gate.`, true);
      const { id, name, kind, check } = raw;
      if (typeof id !== 'string' || !ID.test(id)) return err(`${p}/id`, 'A gate "id" is 1 to 64 lowercase letters, digits, ".", "_" or "-".');
      if (typeof name !== 'string' || !name.trim() || name.length > LIMITS.label) return err(`${p}/name`, `"name" must be 1 to ${LIMITS.label} characters.`);
      if (typeof kind !== 'string' || !GATE_KINDS.includes(kind as GateKind)) return err(`${p}/kind`, `"kind" must be one of: ${GATE_KINDS.join(', ')}.`);
      if (typeof check !== 'string' || !check.trim() || check.length > 100) return err(`${p}/check`, '"check" names the workflow, check run or sign-off this gate waits for (1 to 100 characters).');
      const after = Array.isArray(raw.after) ? raw.after.filter((x): x is string => typeof x === 'string') : [];
      if (raw.after !== undefined && (!Array.isArray(raw.after) || after.length !== raw.after.length)) err(`${p}/after`, '"after" must be a list of gate ids.');
      const covers = Array.isArray(raw.covers) ? raw.covers.filter((x): x is string => typeof x === 'string') : [];
      if (raw.covers !== undefined && (!Array.isArray(raw.covers) || covers.length !== raw.covers.length)) err(`${p}/covers`, '"covers" must be a list of resource ids.');
      for (const c of covers) if (!ids.has(c)) err(`${p}/covers`, `"covers" names "${c}", which is not a listed resource.`);
      const description = typeof raw.description === 'string' ? raw.description.slice(0, 300) : name;
      gates.push({ id, name: name.trim(), kind: kind as GateKind, check: check.trim(), after, covers, description });
    });
  }
  if (gates.length) for (const problem of validatePolicy({ version: 1, name: 'manifest', gates })) err('/gates', problem);

  const advisoryKinds: ResourceKind[] = [];
  if (value.advisoryKinds !== undefined) {
    if (!Array.isArray(value.advisoryKinds)) err('/advisoryKinds', '"advisoryKinds" must be a list of resource kinds.');
    else value.advisoryKinds.forEach((k: unknown, i: number) => {
      if (typeof k === 'string' && RESOURCE_KINDS.includes(k as ResourceKind)) advisoryKinds.push(k as ResourceKind);
      else err(`/advisoryKinds/${i}`, `Unknown kind. Use one of: ${RESOURCE_KINDS.join(', ')}.`);
    });
  }

  // Helpful warnings, never blockers.
  for (const r of resources) {
    if (r.paths.length === 0) warn('/resources', `"${r.id}" has no "paths", so changed files can never map to it. It can still be reached through dependencies.`);
  }
  const connected = new Set(dependencies.flatMap((d) => [d.from, d.to]));
  for (const r of resources) if (!connected.has(r.id)) warn('/resources', `"${r.id}" has no dependencies in either direction. A change to it will report "No dependent found in the mapped scope".`);
  if (dependencies.length === 0 && resources.length > 1) warn('/dependencies', 'No dependencies are declared, so no change can propagate.');

  if (errors.length) return fail();
  return {
    ok: true,
    warnings,
    manifest: { relay: 1, project: (project as string).trim(), resources, dependencies, gates, advisoryKinds },
  };
}

export type ManifestGraph = { resources: DomainResource[]; dependencies: DomainDependency[]; policy: Policy | null };

/** Turn a validated manifest into graph inputs. `scope` namespaces ids across repositories. */
export function manifestToGraph(manifest: Manifest, scope = 'manifest'): ManifestGraph {
  const resources: DomainResource[] = manifest.resources.map((r) => ({
    id: r.id,
    label: r.label,
    kind: r.kind,
    scope,
    locator: r.paths[0] ?? r.id,
    owner: r.owner ?? null,
  }));
  const dependencies: DomainDependency[] = manifest.dependencies.map((d) => ({
    id: edgeId(d.from, d.to, d.kind),
    prerequisite: d.from,
    dependent: d.to,
    kind: d.kind,
    evidence: d.evidence,
    confidence: d.confidence,
    source: 'manifest',
    locator: MANIFEST_FILE,
    review: { status: 'unreviewed' },
  }));
  dependencies.sort((a, b) => compareText(a.id, b.id));
  const policy: Policy | null = manifest.gates.length
    ? { version: 1, name: `${manifest.project} policy`, gates: manifest.gates, advisoryKinds: manifest.advisoryKinds }
    : null;
  return { resources, dependencies, policy };
}

export type PathMapping = {
  roots: string[];
  /** Changed paths and the resources each one maps to. */
  mapped: { path: string; resources: string[] }[];
  /** Paths that match no resource. Reported, never dropped. */
  unmapped: string[];
  /** Paths that were rejected as unusable (absolute, "..", control characters). */
  rejected: string[];
  tooMany: boolean;
};

/** Map changed repository paths to resources using the manifest's path patterns. */
export function mapChangedPaths(manifest: Manifest, paths: readonly string[]): PathMapping {
  const mapped: PathMapping['mapped'] = [];
  const unmapped: string[] = [];
  const rejected: string[] = [];
  const roots = new Set<string>();
  const tooMany = paths.length > LIMITS.changedPaths;
  const seen = new Set<string>();
  for (const raw of paths.slice(0, LIMITS.changedPaths)) {
    const path = normalizePath(raw);
    if (path === null) {
      if (raw.trim()) rejected.push(raw.trim().slice(0, 200));
      continue;
    }
    if (seen.has(path)) continue;
    seen.add(path);
    const hits = manifest.resources.filter((r) => r.paths.some((p) => globMatches(p, path))).map((r) => r.id);
    if (hits.length === 0) unmapped.push(path);
    else {
      mapped.push({ path, resources: hits });
      for (const h of hits) roots.add(h);
    }
  }
  return { roots: [...roots].sort(compareText), mapped, unmapped, rejected, tooMany };
}
