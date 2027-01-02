'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { READINESS_CATEGORIES, categoryVerdict, defaultCategoryPolicy } from '../../../domain/readinessCategories.ts';
import { isSecurityFinding } from '../../../domain/securityDocs.ts';
import { roleLabel } from '../../../domain/roles.ts';
import { buildSuggestions, type EvidenceFinding } from '../../../domain/intelligence.ts';
import { StatePill, TableWrap } from '../../ui/primitives.tsx';
import { effectiveSources, type ReleaseModel } from '../../../live/derive.ts';
import type { Ctx } from '../common.tsx';

export function GreenCheckPanel({ model }: { model: Extract<ReleaseModel, { restricted: false }> }) {
  const policy = defaultCategoryPolicy();
  return (
    <section className="card" aria-labelledby="green-check-heading">
      <h3 id="green-check-heading" style={{ marginTop: 0 }}>Ten-category Green Check</h3>
      <p className="muted">This checklist uses automated checks for the selected release and revision. Each check must match the category name. Testing also accepts Test and Tests.</p>
      <TableWrap label="Green Check categories">
        <table>
          <thead><tr><th>Category</th><th>Default policy</th><th>Verdict</th></tr></thead>
          <tbody>
            {READINESS_CATEGORIES.map((category) => {
              const mode = policy[category];
              const verdict = mode === 'off' ? 'Off' : !model.candidate || model.truncated ? 'Unverified'
                : categoryVerdict(category, model.policy?.gates ?? [], model.readiness.gates);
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
      <p className="small muted">The configured release gates below decide readiness. The checklist shows a default policy for comparison.</p>
    </section>
  );
}

export function SecuritySection({ c }: { c: Ctx }) {
  const t = useText();
  const findings = c.snap.findings.filter(isSecurityFinding);
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{t('Security')}</h2>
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
  const t = useText();
  const rows = effectiveSources(c.snap, c.now).map(({repo, sources}) => ({
    id: repo.id,
    name: repo.full_name,
    active: repo.status === 'active',
    docs: sources.find(source => source.kind === 'docs'),
  }));
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{t('Documentation')}</h2>
      <p className="muted">Check when Relay last read documentation paths. Open a repository on GitHub to read its README.</p>
      <TableWrap label="Repository documentation status">
        <table>
          <thead><tr><th>Repository</th><th>Documentation paths</th><th>Last successful read</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}>
            <th scope="row">{row.active ? <a href={'https://github.com/' + row.name + '#readme'} rel="noreferrer" target="_blank">{row.name} ↗</a> : row.name}</th>
            <td>{row.active ? row.docs?.state ?? 'Not scanned' : 'Unavailable'}</td>
            <td>{row.docs?.lastSuccessAt ? new Date(row.docs.lastSuccessAt).toLocaleString() : 'No read yet'}</td>
          </tr>)}</tbody>
        </table>
      </TableWrap>
    </div>
  );
}

export function SuggestionsSection({ c }: { c: Ctx }) {
  const t = useText();
  const evidence: EvidenceFinding[] = c.snap.findings.map((finding) => ({
    fingerprint: finding.id,
    category: isSecurityFinding(finding) ? 'security' : finding.key.toLowerCase().includes('doc') ? 'documentation' : 'issues',
    title: finding.title,
    detail: finding.gating ? 'This finding is release-blocking until reviewed.' : 'This finding is advisory.',
    revision: c.snap.records[0]?.revision ?? 'unknown',
    source: 'manual',
  }));
  const suggestions = buildSuggestions(evidence);
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{t('Suggestions')}</h2>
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
  const t = useText();
  const connected = c.snap.repositories.filter(r => r.status === 'active' || r.status === 'paused').length;
  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{t('Integrations')}</h2>
      <p className="muted">Manage repository access and start a sync in Repositories.</p>
      <TableWrap label="Provider integrations">
        <table>
          <thead><tr><th>Provider</th><th>Connected repositories</th><th>Write scope</th></tr></thead>
          <tbody>
            <tr><th scope="row">GitHub</th><td>{connected}</td><td>Read-only unless a separate write grant is configured</td></tr>
          </tbody>
        </table>
      </TableWrap>
      <div><button type="button" className="btn" onClick={() => c.go('repositories')}>{t('Repositories')}</button></div>
      {c.snap.me.role !== 'viewer' ? <p className="small">Current role: {roleLabel(c.snap.me.role)}</p> : null}
    </div>
  );
}
