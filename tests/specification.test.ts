import assert from 'node:assert/strict';
import { it } from 'node:test';
import { roleLabel } from '../src/domain/roles.ts';
import {
  READINESS_CATEGORIES,
  categoryVerdict,
  defaultCategoryPolicy,
  evaluateCategoryPolicy,
  type CategoryEvidence,
} from '../src/domain/readinessCategories.ts';
import { isSecurityFinding, sanitizeAggregateReport, scanSecurityAndDocs } from '../src/domain/securityDocs.ts';
import {
  buildSuggestions,
  deduplicateFindings,
  fingerprintFinding,
  type EvidenceFinding,
} from '../src/domain/intelligence.ts';
import { nextBackoffMs, visiblePollAllowed } from '../src/domain/polling.ts';
import {
  databaseErFromContents,
  moduleDependenciesFromContents,
  apiServiceMapFromContents,
  sequenceFlowFromApi,
  systemArchitecture,
} from '../src/server/diagrams.ts';

it('maps internal roles to the approved UI labels', () => {
  assert.equal(roleLabel('owner'), 'Owner');
  assert.equal(roleLabel('lead'), 'Administrator');
  assert.equal(roleLabel('contributor'), 'Developer');
  assert.equal(roleLabel('viewer'), 'Viewer');
});

it('evaluates ten-category policies without vacuous readiness', () => {
  assert.equal(READINESS_CATEGORIES.length, 10);
  const policy = defaultCategoryPolicy();
  const noEvidence = evaluateCategoryPolicy(policy, []);
  assert.equal(noEvidence.verdict, 'In progress');
  const evidence: CategoryEvidence[] = [
    { category: 'Build', verdict: 'Passed', detail: 'build passed', repository: 'repo', branch: 'main', revision: 'a'.repeat(40), observedAt: '2026-12-19T00:00:00Z' },
    { category: 'Testing', verdict: 'Passed', detail: 'tests passed', repository: 'repo', branch: 'main', revision: 'a'.repeat(40), observedAt: '2026-12-19T00:00:00Z' },
  ];
  assert.equal(evaluateCategoryPolicy(policy, evidence).verdict, 'Ready');
});

it('recognizes security findings by kind or legacy key without including unrelated blockers', () => {
  assert.ok(isSecurityFinding({ kind: 'security', key: 'permissions' }));
  assert.ok(isSecurityFinding({ kind: 'secret', key: 'config' }));
  assert.ok(isSecurityFinding({ kind: 'advisory', key: 'legacy-SECURITY' }));
  assert.ok(isSecurityFinding({ kind: 'blocking', key: 'secret-detected' }));
  assert.equal(isSecurityFinding({ kind: 'blocking', key: 'missing-approval' }), false);
});

it('redacts security findings and persists aggregate-only evidence', () => {
  const findings = scanSecurityAndDocs(
    'const token = "ghp_' + '123456789012345678901234567890123456";',
    'src/config.ts',
  );
  assert.ok(findings.some((finding) => finding.kind === 'secret'));
  assert.ok(!JSON.stringify(findings).includes('ghp_'));
  const aggregate = sanitizeAggregateReport(findings);
  assert.equal(aggregate.findingCount, findings.length);
  assert.equal(Object.keys(aggregate).includes('detail'), false);
});

it('deduplicates evidence findings and ranks them deterministically', () => {
  const finding: EvidenceFinding = {
    fingerprint: '',
    category: 'security',
    title: 'Private key',
    detail: 'A private key pattern was detected',
    revision: 'a'.repeat(40),
    source: 'repository',
  };
  const duplicate = { ...finding };
  const deduplicated = deduplicateFindings([finding, duplicate]);
  assert.equal(deduplicated.length, 1);
  assert.equal(deduplicated[0]!.fingerprint, fingerprintFinding('security', finding.title, finding.detail));
  assert.equal(buildSuggestions([finding])[0]!.finding.category, 'security');
});

it('pauses polling for hidden or overlapping work and backs off with a cap', () => {
  assert.equal(visiblePollAllowed(true, false), false);
  assert.equal(visiblePollAllowed(false, true), false);
  assert.equal(visiblePollAllowed(false, false), true);
  assert.ok(nextBackoffMs(100) <= 61000);
});

it('builds the remaining bounded diagram families without executing source', () => {
  const head = 'a'.repeat(40);
  const files = [
    { path: 'src/routes.ts', content: 'app.get("/world", handler); fetch("/api/world")' },
    { path: 'migrations/schema.sql', content: 'create table public.orders (id uuid, customer_id uuid); create table public.customers (id uuid); ALTER TABLE public.orders ADD CONSTRAINT fk FOREIGN KEY(customer_id) REFERENCES public.customers(id);' },
  ];
  assert.equal(moduleDependenciesFromContents(files, head).title, 'Module dependencies');
  assert.equal(databaseErFromContents(files, head).title, 'Database ER');
  assert.equal(apiServiceMapFromContents(files, head).title, 'API/service relationships');
  assert.equal(sequenceFlowFromApi(files, head).title, 'Sequence (potential flow)');
  assert.equal(systemArchitecture(head).nodes.length, 4);
});

it('keeps checks for other gates, manual approvals and stale revisions out of the category pass count', () => {
  const gates = [
    {id: 'build', kind: 'check', check: 'Build'},
    {id: 'review', kind: 'manual', check: 'Test'},
    {id: 'tests', kind: 'check', check: 'Tests'},
  ] as const;
  const success = [{gateId: 'build', state: 'current'}, {gateId: 'review', state: 'current'}] as const;
  assert.equal(categoryVerdict('Build', gates, success), 'Passed');
  assert.equal(categoryVerdict('Testing', gates, success), 'Unverified');
  assert.equal(categoryVerdict('Testing', gates, [...success, {gateId: 'tests', state: 'stale'}]), 'Stale');
  assert.equal(categoryVerdict('Testing', gates, [...success, {gateId: 'tests', state: 'failed'}]), 'Failed');
  assert.equal(categoryVerdict('Build', gates, [{gateId: 'unrelated', state: 'current'}]), 'Unverified');
});
