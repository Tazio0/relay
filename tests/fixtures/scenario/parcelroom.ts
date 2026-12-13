// Parcelroom: the fictional sample project behind /demo. Everything here is invented and is
// always shown as "Sample workspace". Nothing in this file talks to a network.

import type { Candidate, Change, DomainDependency, DomainResource, Evidence, Policy } from '../../../src/domain/types.ts';
import type { Facts, Person } from '../../../src/domain/recovery.ts';
import { edgeId } from '../../../src/domain/graph.ts';
import { shortId } from '../../../src/domain/util.ts';

export const SAMPLE_LABEL = 'Sample workspace';
export const PROJECT_NAME = 'Parcelroom';
export const RELEASE_NAME = 'Parcelroom v1.0';
export const REPO = 'parcelroom/orders';
export const BRAND_REPO = 'parcelroom/brand';
export const REF = 'release/1.0';

/** Sample commit ids. Derived from a label, so they are stable, and shown as sample hashes. */
export const rev = (label: string): string => shortId(`parcelroom:${label}`);
export const BASELINE_REVISION = rev('baseline');

export const ACTING_PERSON = 'alice';

export const PEOPLE: readonly Person[] = [
  { id: 'alice', name: 'Alice', role: 'Release lead' },
  { id: 'sam', name: 'Sam', role: 'Backend engineer' },
  { id: 'priya', name: 'Priya', role: 'Frontend engineer' },
  { id: 'jonas', name: 'Jonas', role: 'QA engineer' },
  { id: 'mei', name: 'Mei', role: 'Technical writer' },
];

export const RESOURCES: readonly DomainResource[] = [
  { id: 'schema', label: 'Database schema', kind: 'migration', locator: 'db/schema/orders.sql', owner: 'sam', scope: REPO },
  { id: 'api', label: 'Orders API', kind: 'api', locator: 'openapi/orders.yaml', owner: 'sam', scope: REPO },
  { id: 'ui', label: 'Checkout UI', kind: 'component', locator: 'web/checkout/', owner: 'priya', scope: REPO },
  { id: 'tests', label: 'Contract tests', kind: 'test', locator: 'tests/contract/orders.contract.ts', owner: 'jonas', scope: REPO },
  { id: 'docs', label: 'API documentation', kind: 'docs', locator: 'docs/api/orders.md', owner: 'mei', scope: REPO },
  { id: 'release', label: 'Release v1.0', kind: 'release', locator: RELEASE_NAME, owner: 'alice', scope: REPO },
  { id: 'brand', label: 'Brand assets', kind: 'file', locator: 'assets/', owner: null, scope: BRAND_REPO },
];

const unreviewed = { status: 'unreviewed' as const };

function edge(
  prerequisite: string,
  dependent: string,
  kind: string,
  evidence: string,
  confidence: 'confirmed' | 'inferred',
  source: string,
  locator?: string,
): DomainDependency {
  return {
    id: edgeId(prerequisite, dependent, kind),
    prerequisite,
    dependent,
    kind,
    evidence,
    confidence,
    source,
    ...(locator ? { locator } : {}),
    review: { ...unreviewed },
  };
}

export const DEPENDENCIES: readonly DomainDependency[] = [
  edge('schema', 'api', 'declares', 'Declared schema dependency', 'confirmed', 'manifest', '.relay.json'),
  edge('api', 'ui', 'consumes', 'Declared API consumer', 'confirmed', 'manifest', '.relay.json'),
  edge('api', 'tests', 'covers', 'Declared test coverage', 'confirmed', 'manifest', '.relay.json'),
  edge('api', 'docs', 'documents', 'Documentation references API', 'inferred', 'detector:exact-reference', 'docs/api/orders.md:14'),
  edge('tests', 'release', 'releases', 'Release verification requirement', 'confirmed', 'manifest', '.relay.json'),
];

export type BoardItem = { id: string; title: string; resourceId: string; ownerId: string; done: boolean; doneAt: string };

export const BOARD: readonly BoardItem[] = [
  { id: 'task-migration', title: 'Add the orders migration', resourceId: 'schema', ownerId: 'sam', done: true, doneAt: '2026-12-08T14:20:00Z' },
  { id: 'task-endpoint', title: 'Build the orders endpoint', resourceId: 'api', ownerId: 'sam', done: true, doneAt: '2026-12-08T16:45:00Z' },
  { id: 'task-checkout', title: 'Show the order total at checkout', resourceId: 'ui', ownerId: 'priya', done: true, doneAt: '2026-12-09T08:10:00Z' },
  { id: 'task-contract', title: 'Write the orders contract tests', resourceId: 'tests', ownerId: 'jonas', done: true, doneAt: '2026-12-09T08:55:00Z' },
  { id: 'task-docs', title: 'Document the orders API', resourceId: 'docs', ownerId: 'mei', done: true, doneAt: '2026-12-09T09:05:00Z' },
];

export const POLICY: Policy = {
  version: 1,
  name: 'Parcelroom release policy',
  advisoryKinds: ['docs', 'wiki'],
  gates: [
    {
      id: 'contract-suite',
      name: 'Orders contract suite',
      kind: 'check',
      check: 'orders-contract-suite',
      covers: ['api', 'tests'],
      description: 'A successful run of the orders contract suite on this exact candidate.',
    },
    {
      id: 'checkout-smoke',
      name: 'Checkout smoke check',
      kind: 'recorded',
      check: 'checkout-smoke',
      covers: ['ui'],
      description: 'A recorded checkout smoke check on this exact candidate.',
    },
    {
      id: 'lead-signoff',
      name: 'Release lead sign-off',
      kind: 'manual',
      check: 'release-lead-signoff',
      after: ['contract-suite', 'checkout-smoke'],
      covers: ['release'],
      description: 'The release lead signs off on this candidate, after the two checks above have passed on it.',
    },
  ],
};

export const BASELINE_CANDIDATE: Candidate = { release: RELEASE_NAME, revisions: [{ repo: REPO, ref: REF, revision: BASELINE_REVISION }] };

export const BASELINE_EVIDENCE: readonly Evidence[] = [
  {
    id: 'ev-contract-baseline',
    check: 'orders-contract-suite',
    source: 'ci',
    repo: REPO,
    ref: REF,
    revision: BASELINE_REVISION,
    policyVersion: 1,
    runId: 'run-1041',
    attempt: 1,
    startedAt: '2026-12-09T09:12:00Z',
    observedAt: '2026-12-09T09:19:00Z',
    outcome: 'success',
    note: 'Sample run recorded for the baseline.',
  },
  {
    id: 'ev-smoke-baseline',
    check: 'checkout-smoke',
    source: 'recorded',
    repo: REPO,
    ref: REF,
    revision: BASELINE_REVISION,
    policyVersion: 1,
    runId: 'smoke-0212',
    attempt: 1,
    startedAt: '2026-12-09T09:40:00Z',
    observedAt: '2026-12-09T09:44:00Z',
    outcome: 'success',
    reviewer: 'jonas',
    note: 'Sample smoke check recorded for the baseline.',
  },
  {
    id: 'ev-signoff-baseline',
    check: 'release-lead-signoff',
    source: 'human',
    repo: REPO,
    ref: REF,
    revision: BASELINE_REVISION,
    policyVersion: 1,
    runId: 'signoff-1',
    attempt: 1,
    startedAt: '2026-12-09T10:05:00Z',
    observedAt: '2026-12-09T10:05:00Z',
    outcome: 'success',
    reviewer: 'alice',
    basedOn: { 'contract-suite': 'ev-contract-baseline', 'checkout-smoke': 'ev-smoke-baseline' },
  },
];

// ---------------------------------------------------------------------------
// Sample events. Each is applied only when the visitor presses its button.
// ---------------------------------------------------------------------------

export type SampleEventId = 'migration' | 'brand' | 'fix-mapping' | 'fix-revert' | 'fix-contract';

export type SampleEvent = {
  id: SampleEventId;
  button: string;
  description: string;
  change: Omit<Change, 'observedAt'>;
  /** Work the fix leaves behind. Shown as follow-up, never as a gate. */
  followUp?: string[];
  /** Fix summary shown after it is loaded. */
  fixSummary?: string;
};

export const FACTS: Facts = { oldName: 'total_cents', newName: 'amount_cents', publicName: 'totalCents', newPublicName: 'amountCents' };

export const MIGRATION_CHANGE_ID = 'chg-migration';

export const SAMPLE_EVENTS: Readonly<Record<SampleEventId, SampleEvent>> = {
  migration: {
    id: 'migration',
    button: 'Apply sample migration',
    description: 'Rename orders.total_cents to orders.amount_cents. The public JSON field is totalCents.',
    change: {
      id: MIGRATION_CHANGE_ID,
      origin: 'sample',
      summary: 'Rename orders.total_cents to orders.amount_cents',
      type: 'schema',
      resources: ['schema'],
      repo: REPO,
      ref: REF,
      base: BASELINE_REVISION,
      head: rev('migration'),
      coverage: 'complete',
      diff: [
        '+++ db/migrations/0007_rename_order_total.sql',
        '+ALTER TABLE orders RENAME COLUMN total_cents TO amount_cents;',
        '  public JSON field: totalCents (read from amount_cents after this change)',
      ],
    },
  },
  brand: {
    id: 'brand',
    button: 'Change the brand assets',
    description: 'Update a logo file. Nothing in the mapped graph depends on it.',
    change: {
      id: 'chg-brand',
      origin: 'sample',
      summary: 'Update logo colours in assets/',
      type: 'assets',
      resources: ['brand'],
      repo: BRAND_REPO,
      ref: 'main',
      head: rev('brand'),
      coverage: 'complete',
      diff: ['+++ assets/logo.svg', '-fill="#d94a1b"', '+fill="#dc4814"'],
    },
  },
  'fix-mapping': {
    id: 'fix-mapping',
    button: 'Load sample fix',
    description: 'Map amount_cents back to totalCents in the orders serializer.',
    change: {
      id: 'chg-fix-mapping',
      origin: 'sample',
      summary: 'Map amount_cents back to totalCents in the orders serializer',
      type: 'api',
      resources: ['api'],
      repo: REPO,
      ref: REF,
      base: rev('migration'),
      head: rev('fix-mapping'),
      coverage: 'complete',
      diff: ['+++ src/orders/serializer.ts', '-totalCents: row.total_cents,', '+totalCents: row.amount_cents,'],
    },
    fixSummary: 'The serializer reads amount_cents and still returns totalCents, so clients see no change.',
    followUp: ['Remove the mapping layer when the public field is renamed in a future major version.', 'Add the field mapping to the API changelog.'],
  },
  'fix-revert': {
    id: 'fix-revert',
    button: 'Load sample fix',
    description: 'Revert the column rename.',
    change: {
      id: 'chg-fix-revert',
      origin: 'sample',
      summary: 'Revert: rename orders.amount_cents back to orders.total_cents',
      type: 'schema',
      resources: ['schema'],
      reverts: MIGRATION_CHANGE_ID,
      repo: REPO,
      ref: REF,
      base: rev('migration'),
      head: rev('fix-revert'),
      coverage: 'complete',
      diff: ['+++ db/migrations/0008_revert_order_total.sql', '+ALTER TABLE orders RENAME COLUMN amount_cents TO total_cents;'],
    },
    fixSummary: 'The column keeps its original name. The rename moves to a later release.',
    followUp: ['Schedule the column rename for the next release.'],
  },
  'fix-contract': {
    id: 'fix-contract',
    button: 'Load sample fix',
    description: 'Rename the public field to amountCents and update every consumer.',
    change: {
      id: 'chg-fix-contract',
      origin: 'sample',
      summary: 'Rename the public field to amountCents and update consumers',
      type: 'api',
      resources: ['api', 'ui', 'tests', 'docs'],
      repo: REPO,
      ref: REF,
      base: rev('migration'),
      head: rev('fix-contract'),
      coverage: 'complete',
      diff: ['+++ openapi/orders.yaml', '-totalCents: integer', '+amountCents: integer', '+++ web/checkout/total.tsx', '+++ docs/api/orders.md'],
    },
    fixSummary: 'The public field is renamed to amountCents everywhere in the mapped graph.',
    followUp: ['Tell partner clients that totalCents is removed in this release.', 'Publish the changelog entry.'],
  },
};

export const FIX_FOR_STRATEGY: Readonly<Record<string, SampleEventId>> = {
  mapping: 'fix-mapping',
  revert: 'fix-revert',
  contract: 'fix-contract',
};

/** Sample owners for the stages of the guided path. Shown only in the guide. */
export const GUIDE_STEPS = ['Before', 'Change', 'Trace', 'Decide', 'Act', 'Prove', 'After'] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

export const ESTIMATES = {
  'revert:confirm-safe': 5,
  'revert:revert': 5,
  'revert:rerun': 5,
  'mapping:map': 25,
  'mapping:regression': 15,
  'mapping:docs-note': 5,
  'contract:contract': 40,
  'contract:consumer': 45,
  'contract:tests': 40,
  'contract:docs': 25,
  'contract:rollout': 30,
  'compat:compat': 30,
  'compat:tests': 20,
  'consumers:consumer': 40,
  'consumers:tests': 30,
  'consumers:docs': 20,
  'review:review': 10,
  'investigate:inspect': 15,
  'investigate:recheck': 15,
};
