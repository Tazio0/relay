import type { Analysis } from './analysis.ts';
import type { Candidate, Change, Finding, Plan, Readiness, Task } from './types.ts';
import { STATUS_LABEL } from './readiness.ts';
import { effort, formatMinutes } from './recovery.ts';
import { plural } from './util.ts';

export type HandoffInput = {
  projectLabel: string;
  workspaceLabel: string | null;
  candidate: Candidate;
  baselineRevision: string | null;
  changes: readonly Change[];
  analysis: Analysis;
  readiness: Readiness;
  findings: readonly Finding[];
  plan: Plan | null;
  tasks: readonly Task[];
  followUp: readonly string[];
  note: string;
  nameOf: (personId: string | null) => string;
};

/**
 * The release handoff as plain text. It is built only from visible state, names the exact
 * revision, and says what is not proven. It never says "ready" unless readiness does.
 */
export function releaseHandoff(i: HandoffInput): string {
  const lines: string[] = [];
  const revisions = i.candidate.revisions.map((r) => `${r.repo}@${r.ref} ${r.revision}`).join(', ');
  lines.push(`Release handoff: ${i.projectLabel}${i.workspaceLabel ? ` (${i.workspaceLabel})` : ''}`);
  lines.push(`Status: ${STATUS_LABEL[i.readiness.status]}. ${i.readiness.headline}.`);
  lines.push(`Candidate: ${revisions}${i.baselineRevision ? ` (baseline ${i.baselineRevision})` : ''}`);
  lines.push('');

  lines.push('What changed since the baseline:');
  if (i.changes.length === 0) lines.push('- Nothing.');
  for (const c of i.changes) lines.push(`- ${c.reverts ? 'Revert: ' : ''}${c.summary} (${c.head})`);
  lines.push('');

  lines.push(`Impact: ${i.analysis.summary}`);
  for (const a of i.analysis.affected) lines.push(`- ${a.label}: ${a.confidence}, ${a.direct ? 'direct' : `${a.hops} hops`}. ${a.reason}`);
  if (i.analysis.unmapped.length) lines.push(`- Not mapped to any resource: ${i.analysis.unmapped.join(', ')}`);
  lines.push('');

  lines.push(`Required checks: ${i.readiness.counts.gatesCurrent} of ${i.readiness.counts.gatesTotal} current for this revision.`);
  for (const g of i.readiness.gates) {
    lines.push(`- [${g.state}] ${g.name}: ${g.reason}`);
    for (const x of g.ignored) lines.push(`    not counted: ${x.evidenceId} (${x.detail})`);
  }
  lines.push('');

  const open = i.findings.filter((f) => f.status === 'open');
  if (i.findings.length) {
    lines.push('Advisory items (they do not gate the release):');
    for (const f of i.findings) lines.push(`- ${f.title}: ${f.status}${f.reviewedBy ? ` by ${i.nameOf(f.reviewedBy)}` : ''}. ${f.gating}`);
    lines.push('');
  }

  if (i.plan) {
    const active = i.tasks.filter((t) => t.planId === i.plan!.id && t.status !== 'cancelled');
    const done = active.filter((t) => t.status === 'done').length;
    lines.push(`Recovery plan v${i.plan.version}: ${i.plan.title} (${i.plan.status}, approved by ${i.nameOf(i.plan.approvedBy)}).`);
    lines.push(`- ${done} of ${active.length} tasks done. Estimated effort: ${formatMinutes(effort(active))}.`);
    for (const t of active) lines.push(`- [${t.status}] ${t.title} (${i.nameOf(t.ownerId)})`);
    lines.push('');
  }

  if (i.followUp.length) {
    lines.push('Follow-up after release:');
    for (const f of i.followUp) lines.push(`- ${f}`);
    lines.push('');
  }

  const blockers = i.readiness.reasons.filter((r) => r.severity !== 'info');
  if (blockers.length) {
    lines.push(`Open before this is ready (${plural(blockers.length, 'item')}):`);
    for (const r of blockers) lines.push(`- ${r.text}`);
  } else if (i.readiness.status === 'ready') {
    lines.push('Nothing open. Every required check is current for this exact revision.');
  }
  if (open.length && i.readiness.status === 'ready') lines.push(`${plural(open.length, 'advisory item')} still open.`);
  lines.push('');
  lines.push(i.note);
  return lines.join('\n');
}
