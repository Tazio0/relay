import type { Confidence, Dependency as EngineDependency, Resource as EngineResource, ResourceKind } from '../engine/impact.ts';

export type { Confidence, ResourceKind, EngineDependency, EngineResource };

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------

/** A resource as the product knows it: the engine fields plus where it lives and who owns it. */
export type DomainResource = EngineResource & {
  /** Workspace / repository / project scope key. Prevents id collisions across scopes. */
  scope?: string;
  /** Canonical locator: a repository path, an API operation, a URL. */
  locator?: string;
  /** Source revision this resource was last observed at. */
  revision?: string;
  /** Person id. `null` or missing means "Unassigned". */
  owner?: string | null;
  observedAt?: string;
};

export type ReviewStatus = 'unreviewed' | 'confirmed' | 'rejected' | 'retired';

export type DomainDependency = EngineDependency & {
  /** Stable edge id, unique within a graph. */
  id: string;
  /** Relationship kind: declares, imports, covers, documents, consumes, releases, references. */
  kind: string;
  /** Where the edge came from: manifest, manual, or a detector name. */
  source: string;
  /** Evidence locator, e.g. "docs/orders.md:14" or a URL. Optional. */
  locator?: string;
  /** Ref or version the edge applies to. */
  appliesTo?: string;
  /** Person or detector that proposed it. */
  author?: string;
  review: { status: ReviewStatus; by?: string; at?: string; reason?: string };
  validFrom?: string;
  validTo?: string | null;
};

export type EdgeDecision = {
  edgeId: string;
  action: 'confirm' | 'reject' | 'retire' | 'restore' | 'edit';
  by: string;
  at: string;
  reason?: string;
  patch?: { evidence?: string; kind?: string };
};

// ---------------------------------------------------------------------------
// Changes and candidates
// ---------------------------------------------------------------------------

export type ChangeType = 'schema' | 'api' | 'docs' | 'assets' | 'code' | 'unknown';

export type Change = {
  id: string;
  /** Where the change was observed: github, sample, manual. */
  origin: string;
  summary: string;
  type: ChangeType;
  /** Resource ids this change touched. */
  resources: string[];
  /** The change this one reverts, if any. A reverted change no longer counts as a root. */
  reverts?: string;
  /** Short unified-diff lines for display (never full diffs). */
  diff?: string[];
  repo?: string;
  ref?: string;
  base?: string;
  head: string;
  observedAt: string;
  effectiveAt?: string;
  /** Changed paths or names that map to no known resource. They are reported, never dropped. */
  unmapped?: string[];
  /** Did the change cover everything that changed? false = partial / limited coverage. */
  coverage: 'complete' | 'limited';
  coverageNote?: string;
};

export type RevisionTuple = { repo: string; ref: string; revision: string };

/** The exact thing being released: an immutable set of repo/ref/revision tuples. */
export type Candidate = {
  release: string;
  revisions: RevisionTuple[];
};

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export type GateKind = 'check' | 'recorded' | 'manual';

export type Gate = {
  id: string;
  name: string;
  kind: GateKind;
  /** The check identity evidence must carry (workflow or check name, or sign-off id). */
  check: string;
  /** Gates that must pass, on this candidate, before this one can be satisfied. */
  after?: string[];
  /** Resource ids this gate verifies. Used to explain what remains unchecked. */
  covers?: string[];
  description: string;
};

export type Policy = {
  version: number;
  name: string;
  gates: Gate[];
  /** Resource kinds whose review is advisory: visible until reviewed, never a gate. */
  advisoryKinds?: ResourceKind[];
};

export type Outcome = 'success' | 'failure' | 'pending' | 'cancelled' | 'skipped' | 'unknown';

export type Evidence = {
  candidateChanged?: boolean;
  id: string;
  check: string;
  gateId?: string; // persistence-backed evidence belongs to exactly one gate
  source: 'ci' | 'recorded' | 'human';
  repo: string;
  ref: string;
  revision: string;
  policyVersion: number;
  runId: string;
  attempt: number;
  /** When the run started. Orders attempts; delayed delivery never reorders them. */
  startedAt: string;
  /** When Relay saw it. Never used for ordering. */
  observedAt: string;
  outcome: Outcome;
  reviewer?: string;
  note?: string;
  url?: string;
  /** For human sign-offs: which evidence the reviewer looked at, by gate id. */
  basedOn?: Record<string, string>;
};

export type GateStateKind = 'current' | 'failed' | 'pending' | 'missing' | 'stale' | 'waiting' | 'not-satisfied';

export type StaleReason = 'other-revision' | 'other-ref' | 'other-repo' | 'other-policy' | 'superseded' | 'prerequisite-changed' | 'before-change' | 'other-candidate';

export type GateState = {
  gateId: string;
  name: string;
  kind: GateKind;
  state: GateStateKind;
  /** Evidence that decided the state (latest matching attempt), if any. */
  evidenceId?: string;
  outcome?: Outcome;
  /** One sentence the UI can show as is. */
  reason: string;
  /** Evidence for this check that exists but does not count, with why. */
  ignored: { evidenceId: string; reason: StaleReason; detail: string }[];
};

export type Finding = {
  id: string;
  kind: 'blocking' | 'advisory';
  source: 'recorded' | 'inferred-impact' | 'check';
  resourceId?: string;
  title: string;
  detail: string;
  /** Why this does or does not gate the release, in one sentence. */
  gating: string;
  status: 'open' | 'reviewed' | 'resolved';
  reviewedBy?: string;
  reviewedAt?: string;
  note?: string;
};

export type ReadinessStatus = 'unconfigured' | 'blocked' | 'incomplete' | 'needs-verification' | 'ready';

export type Reason = { code: string; severity: 'blocker' | 'warning' | 'info'; text: string };

export type Readiness = {
  status: ReadinessStatus;
  headline: string;
  reasons: Reason[];
  counts: {
    boardDone: number;
    boardTotal: number;
    gatesCurrent: number;
    gatesTotal: number;
    gatesFailed: number;
    gatesWaiting: number;
    evidenceIgnored: number;
    affectedNeedingReview: number;
    blockingFindings: number;
    advisoryFindings: number;
  };
  gates: GateState[];
};

// ---------------------------------------------------------------------------
// Recovery and plans
// ---------------------------------------------------------------------------

export type StrategyId = 'revert' | 'mapping' | 'contract' | 'compat' | 'consumers' | 'review' | 'investigate';

export type PlanTask = {
  key: string;
  title: string;
  resourceId: string | null;
  /** Person id, or null for Unassigned. */
  ownerId: string | null;
  /** Person-minutes. `null` means nobody has estimated it. */
  minutes: number | null;
  /** Keys of tasks that must be done first. */
  after: string[];
};

export type Alternative = {
  id: StrategyId;
  title: string;
  summary: string;
  tradeoff: string;
  assumptions: string[];
  /** Things that must be true for this to be safe. Shown, never assumed. */
  prerequisites: string[];
  keepsMigration: boolean;
  keepsContract: boolean;
  /** Relay never asserts that a rollback is safe. `unknown` stays unknown until a person confirms it. */
  reversibility: 'reversible' | 'irreversible' | 'unknown' | 'not-applicable';
  /** Resources this plan touches or rechecks. */
  scope: string[];
  /** Gate ids that still need fresh proof after the plan is done. */
  gatesNeedingProof: string[];
  tasks: PlanTask[];
};

export type Constraints = { keepMigration: boolean; keepContract: boolean; maxMinutes: number | null };

export type TaskStatus = 'todo' | 'doing' | 'done' | 'cancelled';

export type TaskComment = { id: string; by: string; at: string; text: string };

export type Task = {
  id: string;
  planId: string;
  key: string;
  title: string;
  resourceId: string | null;
  ownerId: string | null;
  minutes: number | null;
  after: string[];
  status: TaskStatus;
  claimedBy?: string;
  helpRequested?: boolean;
  note?: string;
  comments: TaskComment[];
  /** Optimistic-concurrency counter. */
  version: number;
  doneAt?: string;
};

export type PlanStatus = 'approved' | 'superseded' | 'undone';

export type Plan = {
  id: string;
  version: number;
  /** Identity of the analysis this plan was written for. */
  analysisKey: string;
  strategyId: StrategyId;
  title: string;
  assumptions: string[];
  status: PlanStatus;
  approvedBy: string;
  approvedAt: string;
  history: { at: string; by: string; event: string }[];
};
