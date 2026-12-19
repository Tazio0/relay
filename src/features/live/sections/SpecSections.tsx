'use client';

import { READINESS_CATEGORIES, defaultCategoryPolicy } from '../../../domain/readinessCategories.ts';
import { roleLabel } from '../../../domain/roles.ts';
import { buildSuggestions, type EvidenceFinding } from '../../../domain/intelligence.ts';
import { StatePill, TableWrap } from '../../ui/primitives.tsx';
import type { Ctx } from '../common.tsx';

export function GreenCheckPanel({ c }: { c: Ctx }) {
  const policy = defaultCategoryPolicy();
  const findings = c.snap.findings.map((finding) => ({
    id: finding.id,
    category: finding.kind === 'security' ? 'Security' : finding.kind === 'docs' ? 'Documentation' : 'Requirements',
  }));
  const mandatory = READINESS_CATEGORIES.filter((category) => policy[category] === 'mandatory');
  const evidenceCount = c.snap.records.length;
  return (
    <section className="card" aria-labelledby="green-check-heading">
      <h3 id="green-check-heading" style={{ marginTop: 0 }}>Ten-category Green Check</h3>
      <p className="muted">Each category is evaluated against the exact repository, branch and revision. Off categories are excluded.</p>
      <TableWrap label="Green Check categories">
        <table>
          <thead><tr><th>Category</th><th>Policy</th><th>Verdict</th></tr></thead>
          <tbody>
            {READINESS_CATEGORIES.map((category) => {
              const mode = policy[category];
              const verdict =
                mode === 'off'
                  ? 'Off'
                  : evidenceCount === 0
                    ? 'Unverified'
                    : category === 'Build' || category === 'Testing'
                      ? c.snap.records.some((record) => record.outcome === 'failure')
                        ? 'Failed'
                        : c.snap.records.some((record) => record.outcome === 'success')
                          ? 'Passed'
                          : 'Unverified'
                      : findings.length
                        ? 'Unavailable'
                        : 'Unverified';
              return (
                <tr key={category}>
                  <th scope="row">{category}</th>
                  <td>{mode}</td>
                  <td><StatePill state={verdict === 'Off' ? 'skipped' : verdict === 'Passed' ? 'current' : verdict === 'Failed' ? 'failed' : 'unknown'} label={verdict} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>
      <p className="small muted">Mandatory categories: {mandatory.join(', ')}. Relay never promotes Unknown or Unavailable evidence to Ready.</p>
    </section>
  );
}

export function SecuritySection({ c }: { c: Ctx }) {
  const findings = c.snap.findings.filter((finding) => finding.key.toLowerCase().includes('security') || finding.key.toLowerCase().includes('secret') || finding.kind === 'blocking');
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>Security</h2>
      <p className="muted">Read-only security findings are shown only after workspace and repository authorization succeeds.</p>
      {findings.length ? findings.map((finding) => (
        <article className="card" key={finding.id}>
          <div className="row between"><b>{finding.title}</b><StatePill state={finding.reviewed_by ? 'reviewed' : 'open'} /></div>
          <p className="small muted">Provider details, severity counts and exact-revision status must be refreshed from an authorized source.</p>
        </article>
      )) : <p className="notice" role="status">No security findings are available in the loaded snapshot. Missing evidence is not a zero-vulnerability result.</p>}
    </div>
  );
}

export function DocumentationSection({ c }: { c: Ctx }) {
  const rows = c.snap.repositories.map((repo) => ({
    id: repo.id,
    name: repo.full_name,
    state: repo.status === 'active' ? 'Authorized source' : 'Unavailable',
  }));
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>Documentation</h2>
      <p className="muted">Documentation status is repository-specific and only as current as the latest authorized source read.</p>
      <TableWrap label="Repository documentation status">
        <table>
          <thead><tr><th>Repository</th><th>Status</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.state}</td></tr>)}</tbody>
        </table>
      </TableWrap>
    </div>
  );
}

export function SuggestionsSection({ c }: { c: Ctx }) {
  const evidence: EvidenceFinding[] = c.snap.findings.map((finding) => ({
    fingerprint: finding.id,
    category: finding.kind === 'security' ? 'security' : finding.key.toLowerCase().includes('doc') ? 'documentation' : 'issues',
    title: finding.title,
    detail: finding.gating ? 'This finding is release-blocking until reviewed.' : 'This finding is advisory.',
    revision: c.snap.records[0]?.revision ?? 'unknown',
    source: 'manual',
  }));
  const suggestions = buildSuggestions(evidence);
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>Suggestions</h2>
      <p className="muted">Evidence-backed recommendations only. No AI inference is required for these suggestions.</p>
      {suggestions.length ? suggestions.map(({ finding, action, confidence }) => (
        <article className="card" key={finding.fingerprint}>
          <div className="row between"><b>{finding.title}</b><span className="tag">{confidence}</span></div>
          <p>{finding.detail}</p>
          <button type="button" className="btn btn-small" onClick={() => c.go('issues')}>{action}</button>
        </article>
      )) : <p className="notice" role="status">No evidence-backed suggestions are available yet.</p>}
    </div>
  );
}

export function IntegrationsSection({ c }: { c: Ctx }) {
  const counts = c.snap.repositories.reduce(
    (out, repo) => {
      out[repo.provider ?? 'github']++;
      return out;
    },
    { github: 0, gitlab: 0 },
  );
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>Integrations</h2>
      <p className="muted">Provider state is displayed as the live workspace currently understands it.</p>
      <TableWrap label="Provider integrations">
        <table>
          <thead><tr><th>Provider</th><th>Connected repositories</th><th>Write scope</th></tr></thead>
          <tbody>
            <tr><th scope="row">GitHub</th><td>{counts.github}</td><td>Read-only unless a separate write grant is configured</td></tr>
            <tr><th scope="row">GitLab</th><td>{counts.gitlab}</td><td>Read-only unless explicit write scope is granted</td></tr>
          </tbody>
        </table>
      </TableWrap>
      {c.snap.me.role !== 'viewer' ? <p className="small">Current role: {roleLabel(c.snap.me.role)}</p> : null}
    </div>
  );
}
