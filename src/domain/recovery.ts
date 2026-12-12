import type { Analysis } from './analysis.ts';
import type { Alternative, Change, Constraints, DomainResource, Gate, PlanTask, StrategyId } from './types.ts';
import { compareText } from './util.ts';

// ---------------------------------------------------------------------------
// People and "who can help"
// ---------------------------------------------------------------------------

export type Person = { id: string; name: string; role: string };

export type Helper = { personId: string; reason: string; rank: number };

/**
 * Who could help with a resource, with the reason shown. Ranking is deterministic:
 * owner of the resource, then owners of its direct neighbours in the dependency path,
 * then nobody else is invented. An unowned resource says so instead of guessing.
 */
export function whoCanHelp(
  resourceId: string,
  resources: readonly DomainResource[],
  edges: readonly { prerequisite: string; dependent: string }[],
  people: readonly Person[],
): { helpers: Helper[]; note: string | null } {
  const byId = new Map(resources.map((r) => [r.id, r]));
  const known = new Set(people.map((p) => p.id));
  const target = byId.get(resourceId);
  const helpers = new Map<string, Helper>();
  const add = (personId: string | null | undefined, reason: string, rank: number) => {
    if (!personId || !known.has(personId)) return;
    const existing = helpers.get(personId);
    if (!existing || existing.rank > rank) helpers.set(personId, { personId, reason, rank });
  };
  if (target) add(target.owner, `Owns ${target.label}`, 0);
  for (const e of edges) {
    if (e.dependent === resourceId) {
      const r = byId.get(e.prerequisite);
      if (r) add(r.owner, `Owns ${r.label}, which ${target?.label ?? resourceId} depends on`, 1);
    }
    if (e.prerequisite === resourceId) {
      const r = byId.get(e.dependent);
      if (r) add(r.owner, `Owns ${r.label}, which depends on ${target?.label ?? resourceId}`, 2);
    }
  }
  const list = [...helpers.values()].sort((a, b) => a.rank - b.rank || compareText(a.personId, b.personId));
  return { helpers: list, note: list.length === 0 ? `${target?.label ?? resourceId} has no owner. Assign one before this can move.` : null };
}

// ---------------------------------------------------------------------------
// Minutes
// ---------------------------------------------------------------------------

export type Effort = { knownMinutes: number; unknownTasks: number; totalMinutes: number | null };

/** Person-minutes add up across tasks; any unestimated task leaves the total unknown. */
export function effort(tasks: readonly Pick<PlanTask, 'minutes'>[]): Effort {
  let known = 0;
  let unknown = 0;
  for (const t of tasks) {
    if (t.minutes === null) unknown++;
    else known += t.minutes;
  }
  return { knownMinutes: known, unknownTasks: unknown, totalMinutes: unknown === 0 ? known : null };
}

export function formatMinutes(e: Effort): string {
  if (e.totalMinutes !== null) return `${e.totalMinutes} person-minutes`;
  return e.knownMinutes > 0 ? `${e.knownMinutes}+ person-minutes (${e.unknownTasks} unestimated)` : 'Unknown (no estimates yet)';
}

// ---------------------------------------------------------------------------
// Plan task graph
// ---------------------------------------------------------------------------

/** Returns the first cycle found among task `after` links, as task keys, or null. */
export function findTaskCycle(tasks: readonly Pick<PlanTask, 'key' | 'after'>[]): string[] | null {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  let found: string[] | null = null;
  const visit = (key: string): void => {
    if (found) return;
    const mark = state.get(key);
    if (mark === 2) return;
    if (mark === 1) {
      found = [...stack.slice(stack.indexOf(key)), key];
      return;
    }
    const task = byKey.get(key);
    if (!task) return;
    state.set(key, 1);
    stack.push(key);
    for (const next of task.after) visit(next);
    stack.pop();
    state.set(key, 2);
  };
  for (const t of [...tasks].sort((a, b) => compareText(a.key, b.key))) visit(t.key);
  return found;
}

// ---------------------------------------------------------------------------
// Strategies
// ---------------------------------------------------------------------------

type Role = 'changed' | 'api' | 'consumer' | 'test' | 'docs' | 'release';

function roleOf(resource: DomainResource, changedIds: ReadonlySet<string>): Role | null {
  if (changedIds.has(resource.id)) return 'changed';
  switch (resource.kind) {
    case 'api':
      return 'api';
    case 'component':
    case 'consumer':
      return 'consumer';
    case 'test':
    case 'workflow':
      return 'test';
    case 'docs':
    case 'wiki':
      return 'docs';
    case 'release':
      return 'release';
    default:
      return null;
  }
}

type TaskTemplate = { key: string; role: Role; title: string; after?: string[]; defaultMinutes: number };

type StrategyTemplate = Omit<Alternative, 'tasks' | 'scope' | 'gatesNeedingProof'> & { tasks: TaskTemplate[] };

export type Facts = { oldName?: string; newName?: string; publicName?: string; newPublicName?: string };

function fill(text: string, facts: Facts): string {
  return text
    .replaceAll('{old}', facts.oldName ?? 'the old name')
    .replaceAll('{new}', facts.newName ?? 'the new name')
    .replaceAll('{public}', facts.publicName ?? 'the public field')
    .replaceAll('{newPublic}', facts.newPublicName ?? 'the new public field');
}

const SCHEMA_STRATEGIES: StrategyTemplate[] = [
  {
    id: 'revert',
    title: 'Revert the change',
    summary: 'Undo the schema change on the release branch so nothing downstream sees it.',
    tradeoff: 'Fastest to ship, but the schema change moves to a later release.',
    assumptions: ['No data has been written that depends on {new}.', 'Reverting does not conflict with other pending migrations.'],
    prerequisites: ['Confirm the revert is safe for data already written before running it anywhere that holds real data.'],
    keepsMigration: false,
    keepsContract: true,
    reversibility: 'unknown',
    tasks: [
      { key: 'confirm-safe', role: 'changed', title: 'Confirm the revert is safe for data already written ({label})', defaultMinutes: 5 },
      { key: 'revert', role: 'changed', title: 'Revert the change to {label}', after: ['confirm-safe'], defaultMinutes: 5 },
      { key: 'rerun', role: 'test', title: 'Trigger {label} on the reverted revision', after: ['revert'], defaultMinutes: 5 },
    ],
  },
  {
    id: 'mapping',
    title: 'Map it back in the backend',
    summary: 'Keep the new schema and map {new} back to {public} in the backend, so the public contract does not change.',
    tradeoff: 'Keeps the migration and the public contract; leaves a mapping layer to remove later.',
    assumptions: ['Only the backend reads the changed column directly.', 'Clients keep reading {public} and need no change.'],
    prerequisites: [],
    keepsMigration: true,
    keepsContract: true,
    reversibility: 'not-applicable',
    tasks: [
      { key: 'map', role: 'api', title: 'Map the new field back to the public contract in {label}', defaultMinutes: 25 },
      { key: 'regression', role: 'test', title: 'Add a regression case to {label} for the public field', after: ['map'], defaultMinutes: 15 },
      { key: 'docs-note', role: 'docs', title: 'Note the internal rename in {label} (no contract change)', after: ['map'], defaultMinutes: 5 },
    ],
  },
  {
    id: 'contract',
    title: 'Update the contract and every consumer',
    summary: 'Change the public contract to {newPublic} and update every consumer in one coordinated rollout.',
    tradeoff: 'Cleanest long term, but clients that read {public} break until they update, so the rollout must be coordinated.',
    assumptions: ['Every consumer is known and appears in the graph.', 'Consumers can be told before the release.'],
    prerequisites: ['Agree a rollout window with every consumer before release.'],
    keepsMigration: true,
    keepsContract: false,
    reversibility: 'not-applicable',
    tasks: [
      { key: 'contract', role: 'api', title: 'Change the public contract in {label}', defaultMinutes: 40 },
      { key: 'consumer', role: 'consumer', title: 'Update {label} to the new contract', after: ['contract'], defaultMinutes: 45 },
      { key: 'tests', role: 'test', title: 'Update {label} to the new contract', after: ['contract'], defaultMinutes: 40 },
      { key: 'docs', role: 'docs', title: 'Update {label} and the changelog', after: ['contract'], defaultMinutes: 25 },
      { key: 'rollout', role: 'release', title: 'Coordinate the rollout in {label}', after: ['consumer', 'tests', 'docs'], defaultMinutes: 30 },
    ],
  },
];

const API_STRATEGIES: StrategyTemplate[] = [
  {
    id: 'compat',
    title: 'Keep the old behaviour alongside the new',
    summary: 'Serve the old and new behaviour side by side so existing consumers keep working.',
    tradeoff: 'Safe for consumers; adds temporary compatibility code.',
    assumptions: ['The old behaviour can be kept without conflicting with the new one.'],
    prerequisites: [],
    keepsMigration: true,
    keepsContract: true,
    reversibility: 'not-applicable',
    tasks: [
      { key: 'compat', role: 'changed', title: 'Add a compatibility path in {label}', defaultMinutes: 30 },
      { key: 'tests', role: 'test', title: 'Cover both behaviours in {label}', after: ['compat'], defaultMinutes: 20 },
    ],
  },
  {
    id: 'consumers',
    title: 'Update every consumer',
    summary: 'Change the consumers and their tests to the new behaviour.',
    tradeoff: 'Removes the old behaviour for good; needs every consumer updated together.',
    assumptions: ['Every consumer is known and appears in the graph.'],
    prerequisites: ['Agree a rollout window with every consumer.'],
    keepsMigration: true,
    keepsContract: false,
    reversibility: 'not-applicable',
    tasks: [
      { key: 'consumer', role: 'consumer', title: 'Update {label} to the new behaviour', defaultMinutes: 40 },
      { key: 'tests', role: 'test', title: 'Update {label}', after: ['consumer'], defaultMinutes: 30 },
      { key: 'docs', role: 'docs', title: 'Update {label}', after: ['consumer'], defaultMinutes: 20 },
    ],
  },
];

const DOCS_STRATEGIES: StrategyTemplate[] = [
  {
    id: 'review',
    title: 'Review the dependent documents',
    summary: 'Read each dependent document and confirm it still matches the change.',
    tradeoff: 'Cheap; relies on a person reading carefully.',
    assumptions: [],
    prerequisites: [],
    keepsMigration: true,
    keepsContract: true,
    reversibility: 'not-applicable',
    tasks: [{ key: 'review', role: 'docs', title: 'Review {label}', defaultMinutes: 10 }],
  },
];

const GENERIC_STRATEGIES: StrategyTemplate[] = [
  {
    id: 'investigate',
    title: 'Investigate and recheck dependents',
    summary: 'Read the change, then recheck each affected resource.',
    tradeoff: 'Slowest to start, but makes no assumption about the kind of change.',
    assumptions: [],
    prerequisites: [],
    keepsMigration: true,
    keepsContract: true,
    reversibility: 'not-applicable',
    tasks: [
      { key: 'inspect', role: 'changed', title: 'Inspect what changed in {label}', defaultMinutes: 15 },
      { key: 'recheck', role: 'test', title: 'Recheck {label}', after: ['inspect'], defaultMinutes: 15 },
    ],
  },
];

export type BuildInput = {
  analysis: Analysis;
  changes: readonly Change[];
  resources: readonly DomainResource[];
  gates: readonly Gate[];
  facts?: Facts;
  /** Use built-in sample estimates. When false (real data), every estimate stays unknown. */
  useSampleEstimates?: boolean;
  /** Edits to estimates: `${strategyId}:${taskKey}` or `${strategyId}:${taskKey}:${resourceId}` → minutes. */
  estimateOverrides?: Readonly<Record<string, number | null>>;
};

function templatesFor(types: ReadonlySet<string>): StrategyTemplate[] {
  if (types.has('schema')) return SCHEMA_STRATEGIES;
  if (types.has('api')) return API_STRATEGIES;
  if (types.has('docs')) return DOCS_STRATEGIES;
  if (types.has('assets')) return [];
  return GENERIC_STRATEGIES;
}

/**
 * Candidate recovery strategies for the open changes. The set depends on the kind of change
 * and on which kinds of resource are actually affected; tasks for kinds that are not
 * affected are left out, never invented.
 */
export function buildAlternatives(input: BuildInput): Alternative[] {
  const { analysis } = input;
  if (analysis.outcome !== 'affected' && analysis.outcome !== 'incomplete') return [];
  const facts = input.facts ?? {};
  const changedIds = new Set(analysis.roots);
  const byId = new Map(input.resources.map((r) => [r.id, r]));
  const affectedResources = analysis.affected.map((a) => byId.get(a.id)).filter((r): r is DomainResource => !!r);
  const pool: DomainResource[] = [...analysis.roots.map((id) => byId.get(id)).filter((r): r is DomainResource => !!r), ...affectedResources];
  const types = new Set(input.changes.map((c) => c.type));

  return templatesFor(types).map((template): Alternative => {
    const tasks: PlanTask[] = [];
    const keysByTemplateKey = new Map<string, string[]>();
    for (const t of template.tasks) {
      const matching = pool.filter((r) => roleOf(r, changedIds) === t.role);
      // A "changed" role task applies to the roots only once, using the first root as the subject.
      const subjects = t.role === 'changed' ? matching.slice(0, 1) : matching;
      for (const subject of subjects) {
        const key = subjects.length > 1 ? `${t.key}:${subject.id}` : t.key;
        const override = input.estimateOverrides?.[`${template.id}:${key}`] ?? input.estimateOverrides?.[`${template.id}:${t.key}`];
        const minutes = override !== undefined ? override : input.useSampleEstimates ? t.defaultMinutes : null;
        tasks.push({
          key,
          title: fill(t.title.replace('{label}', subject.label), facts),
          resourceId: subject.id,
          ownerId: subject.owner ?? null,
          minutes,
          after: [],
        });
        const list = keysByTemplateKey.get(t.key) ?? [];
        list.push(key);
        keysByTemplateKey.set(t.key, list);
      }
    }
    // Wire the `after` links only to tasks that exist.
    for (const t of template.tasks) {
      for (const task of tasks.filter((x) => x.key === t.key || x.key.startsWith(`${t.key}:`))) {
        task.after = (t.after ?? []).flatMap((k) => keysByTemplateKey.get(k) ?? []);
      }
    }
    const scope = [...new Set(tasks.map((t) => t.resourceId).filter((x): x is string => !!x))].sort(compareText);
    return {
      id: template.id,
      title: template.title,
      summary: fill(template.summary, facts),
      tradeoff: fill(template.tradeoff, facts),
      assumptions: template.assumptions.map((a) => fill(a, facts)),
      prerequisites: template.prerequisites.map((a) => fill(a, facts)),
      keepsMigration: template.keepsMigration,
      keepsContract: template.keepsContract,
      reversibility: template.reversibility,
      scope,
      // Any new revision needs fresh proof, so every gate remains; none is waived by a plan.
      gatesNeedingProof: input.gates.map((g) => g.id),
      tasks,
    };
  });
}

// ---------------------------------------------------------------------------
// Recommendation
// ---------------------------------------------------------------------------

export type Recommendation = {
  recommended: StrategyId | null;
  /** All alternatives allowed by the constraints, cheapest known first. Ties are all listed. */
  eligible: StrategyId[];
  excluded: { id: StrategyId; because: string }[];
  tied: StrategyId[];
  explanation: string;
};

export function recommend(alternatives: readonly Alternative[], constraints: Constraints): Recommendation {
  const excluded: Recommendation['excluded'] = [];
  const eligible: Alternative[] = [];
  for (const a of alternatives) {
    if (constraints.keepMigration && !a.keepsMigration) excluded.push({ id: a.id, because: 'it does not keep the migration' });
    else if (constraints.keepContract && !a.keepsContract) excluded.push({ id: a.id, because: 'it changes the public contract' });
    else if (constraints.maxMinutes !== null && effort(a.tasks).totalMinutes !== null && (effort(a.tasks).totalMinutes ?? 0) > constraints.maxMinutes) {
      excluded.push({ id: a.id, because: `it needs more than ${constraints.maxMinutes} person-minutes` });
    } else eligible.push(a);
  }
  const cost = (a: Alternative) => effort(a.tasks).totalMinutes ?? Number.POSITIVE_INFINITY;
  eligible.sort((a, b) => cost(a) - cost(b) || compareText(a.id, b.id));
  const best = eligible[0];
  if (!best) {
    return { recommended: null, eligible: [], excluded, tied: [], explanation: 'No strategy satisfies every constraint. Relax one to see options.' };
  }
  const tied = eligible.filter((a) => cost(a) === cost(best)).map((a) => a.id);
  const unknownCost = cost(best) === Number.POSITIVE_INFINITY;
  const kept = [constraints.keepMigration ? 'the migration' : null, constraints.keepContract ? 'the public contract' : null].filter(Boolean);
  const keeps = kept.length ? `it keeps ${kept.join(' and ')}` : 'no constraint applies';
  const price = unknownCost ? 'cost is not estimated yet' : `${formatMinutes(effort(best.tasks))}, the cheapest eligible option`;
  return {
    recommended: tied.length > 1 ? null : best.id,
    eligible: eligible.map((a) => a.id),
    excluded,
    tied: tied.length > 1 ? tied : [],
    explanation:
      tied.length > 1
        ? `${tied.length} strategies tie on cost, so Relay does not pick one. Compare them below.`
        : `${best.title}: ${keeps}, and ${price}. You can choose a different strategy.`,
  };
}
