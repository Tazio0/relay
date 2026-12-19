'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { useMemo, useState, type FormEvent } from 'react';
import { releaseHandoff } from '../../../domain/handoff.ts';
import { buildAlternatives } from '../../../domain/recovery.ts';
import type { Plan, StrategyId, Task } from '../../../domain/types.ts';
import { canLead, effectiveSources, memberName, releaseModel, repoName } from '../../../live/derive.ts';
import { Notice, Progress, StatePill, TableWrap } from '../../ui/primitives.tsx';
import { copyText, Field, short, type Ctx } from '../common.tsx';
import { GreenCheckPanel } from './SpecSections.tsx';

const KIND_LABEL = { check: 'Automated check from the repository', manual: 'Manual sign-off' } as const;
const SHA = /^[0-9a-f]{40,64}$/;

export function ReleasesSection({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap, analysis } = c;
  const lead = canLead(snap.me.role);
  const owner = snap.me.role === 'owner';
  const [releaseId, setReleaseId] = useState(snap.releases[0]?.id ?? '');
  const [name, setName] = useState('');
  const [copied, setCopied] = useState('');
  const rel = snap.releases.find((r) => r.id === releaseId) ?? snap.releases[0] ?? null;
  const rm = rel ? releaseModel(snap, rel.id, analysis,c.now.getTime()) : null;

  async function create(e: FormEvent) {
    e.preventDefault();
    await c.act('Release created.', c.api.createRelease(snap.workspace.id, name, snap.meId), (id) => { setName(''); setReleaseId(id); });
  }

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Releases")}</h2>
      {snap.releases.length === 0 ? (
        <p className="notice" role="status">No release yet. A release names the revision you intend to ship and the checks that must be current for it.</p>
      ) : (
        <div className="row">
          <label htmlFor="rel-pick" className="small">{tr("Release")}</label>
          <select id="rel-pick" value={rel?.id ?? ''} onChange={(e) => setReleaseId(e.target.value)}>
            {snap.releases.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
      )}

      {lead ? (
        <form className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }} onSubmit={create}>
          <Field label={tr("New release")} hint={tr("a name your team uses")}><input type="text" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <button type="submit" className="btn" disabled={c.busy || !name.trim()}>{tr("Create release")}</button>
        </form>
      ) : null}

      {rel && rm?.restricted ? (
        <section className="card" aria-labelledby="restricted-h">
          <h3 id="restricted-h" style={{ marginTop: 0 }}>{rel.name}</h3>
          <p data-testid="restricted-release" style={{ margin: 0 }}>Some inputs to this release are hidden from you, so Relay shows no verdict for it rather than a partial one. A lead who can see every repository it uses can read it.</p>
        </section>
      ) : null}

      {rel && rm && !rm.restricted ? <ReleaseBody c={c} rm={rm} owner={owner} lead={lead} copied={copied} setCopied={setCopied} /> : null}
    </div>
  );

}

type Body = {
  c: Ctx; rm: Extract<ReturnType<typeof releaseModel>, { restricted: false }>; owner: boolean; lead: boolean; copied: string; setCopied: (s: string) => void;
};

function ReleaseBody({ c, rm, owner, lead, copied, setCopied }: Body) {
  const tr = useText();
  const { snap, analysis } = c;
  const r = rm.readiness;
  const rel = rm.release;
  const gateRow = (key: string) => snap.gates.find((g) => g.release_id === rel.id && g.key === key && g.policy_version === rel.policy_version) ?? null;
  const evidenceById = new Map(snap.records.map((e) => [e.id, e]));
  const reasonsBlocking = r.reasons.filter((x) => x.severity !== 'info');
  const reasonsInfo = r.reasons.filter((x) => x.severity === 'info');
  const tuples = snap.releaseRepos.filter((x) => x.release_id === rel.id);
  const sourcesNote = effectiveSources(snap, c.now).filter((x) => tuples.some((t) => t.repository_id === x.repo.id) && x.summary !== 'current');

  const handoff = useMemo(() => {
    if (!rm.candidate) return null;
    const alternatives = buildAlternatives({ analysis, changes: c.model.changes, resources: c.model.resources, gates: [] });
    const p = rm.plan && rm.plan.status === 'approved' ? rm.plan : null;
    const plan: Plan | null = p ? { id: p.id, version: p.version, analysisKey: p.analysis_key, strategyId: p.strategy_id as StrategyId, title: alternatives.find((a) => a.id === p.strategy_id)?.title ?? p.strategy_id, assumptions: [], status: 'approved', approvedBy: p.approved_by ?? '', approvedAt: p.approved_at ?? '', history: [] } : null;
    const tasks: Task[] = rm.tasks.map((t) => ({ id: t.id, planId: t.plan_id, key: t.key, title: t.title, resourceId: t.resource_id, ownerId: t.owner_user_id, minutes: t.minutes, after: t.after_keys, status: t.status, helpRequested: t.help_requested, comments: [], version: t.version, ...(t.completed_at ? { doneAt: t.completed_at } : {}) }));
    const notCurrent = sourcesNote.map((x) => `${x.repo.full_name} (${x.summary})`);
    return releaseHandoff({
      projectLabel: rel.name, workspaceLabel: snap.workspace.name, candidate: rm.candidate, baselineRevision: null, changes: c.model.changes, analysis, readiness: r,
      findings: rm.policy ? snap.findings.filter((f) => f.release_id === rel.id).map((f) => ({ id: f.id, kind: f.gating ? 'blocking' as const : 'advisory' as const, source: 'recorded' as const, title: f.title, detail: '', gating: f.gating ? 'Blocks the release until a lead reviews it.' : 'Advisory: visible until reviewed, never a gate.', status: f.reviewed_by ? 'reviewed' as const : 'open' as const, ...(f.reviewed_by ? { reviewedBy: f.reviewed_by } : {}), ...(f.reviewed_at ? { reviewedAt: f.reviewed_at } : {}) })) : [],
      plan, tasks, followUp: [], nameOf: (id) => memberName(snap, id),
      note: `Generated by Relay from this workspace's data as of ${snap.fetchedAt}. It lists only what Relay was connected to read.${notCurrent.length ? ` Sources that were not current: ${notCurrent.join('; ')}.` : ''}`,
    });
  }, [rm, analysis, c.model, snap, rel, r, sourcesNote]);

  return (
    <>
      <section className="card" aria-labelledby="readiness-heading">
        <div className="row between">
          <h3 id="readiness-heading" style={{ margin: 0 }}>{rel.name}</h3>
          <span className="mono small">{rm.candidate ? rm.candidate.revisions.map((x) => `${x.repo}@${x.ref} ${short(x.revision)}`).join(', ') : 'no candidate revision yet'}</span>
        </div>
        <div className="row" style={{ margin: '0.6rem 0' }}>
          <span data-testid="readiness-pill"><StatePill state={r.status} /></span>
          <Progress done={r.counts.gatesCurrent} total={r.counts.gatesTotal} label={tr("Required checks current")} />
          <span className="small muted" data-testid="gate-progress">{r.counts.gatesCurrent} {tr("of")} {r.counts.gatesTotal} {tr("required checks current")}</span>
        </div>
        <p data-testid="readiness-headline"><b>{r.headline}.</b></p>
        {snap.releaseRepos.some(t=>t.release_id===rel.id && !snap.monitors?.some(m=>m.repository_id===t.repository_id)) &&
          <p className="muted small">This release includes a repository without branch monitoring. Only the configured gates apply there. Set branch requirements under Repositories → Inspect.</p>}
        {r.status === 'ready' ? <p className="muted">Every required check is current for this exact revision. A different revision would need its own evidence.</p> : null}
        {reasonsBlocking.length ? (
          <ul className="plain" aria-label={tr("What is open")}>
            {reasonsBlocking.map((x) => <li key={x.code}><StatePill state={x.severity === 'blocker' ? 'blocked' : 'pending'} label={x.severity === 'blocker' ? 'Blocks' : 'Open'} /> {x.text}</li>)}
          </ul>
        ) : null}
        {reasonsInfo.length ? <ul className="plain small muted">{reasonsInfo.map((x) => <li key={x.code}>{x.text}</li>)}</ul> : null}
        {sourcesNote.length ? <Notice tone="warn" role="status">Relay&apos;s view of {sourcesNote.map((x) => x.repo.full_name).join(', ')} is not fully current, so a result here may lag the repository. See the Repositories screen.</Notice> : null}
        {rm.truncated ? <Notice tone="warn" role="status">Relay loaded only part of this release&apos;s evidence. Treat the verdict above as incomplete.</Notice> : null}
      </section>

      <GreenCheckPanel c={c} />
      <ChangeCoverage c={c} rm={rm} lead={lead} />
      <Candidate c={c} rm={rm} lead={lead} />

      <section aria-labelledby="gates-heading">
        <h3 id="gates-heading">{tr("Required checks")}</h3>
        {rm.policy === null ? <p className="notice" role="status">{tr("This release has no required checks yet.")} {owner ? 'Add one below.' : 'The workspace owner defines them.'}</p> : (
          <>
            <p className="muted">Each check counts only for the exact revision, and the latest attempt decides. A green run on an older revision does not count.</p>
            <div className="stack">
              {rm.policy.gates.map((gate) => {
                const g = r.gates.find((x) => x.gateId === gate.id);
                const row = gateRow(gate.id);
                if (!row) return null;
                // Without a candidate revision nothing can be evaluated: say so instead of hiding the check.
                if (!g) {
                  return (
                    <article key={gate.id} className="card" data-gate={gate.id} data-state="no-candidate" aria-labelledby={`g-${gate.id}`}>
                      <div className="row between">
                        <h4 id={`g-${gate.id}`} style={{ margin: 0 }}>{gate.name}</h4>
                        <span className="tag">{KIND_LABEL[row.kind]}</span>
                      </div>
                      <p className="muted" style={{ margin: '0.3rem 0 0' }}>Counts only for an exact revision. Choose the candidate revision above first.</p>
                    </article>
                  );
                }
                const prereqCurrent = (gate.after ?? []).every((k) => r.gates.find((x) => x.gateId === k)?.state === 'current');
                const basedOn = (gate.after ?? []).map((k) => r.gates.find((x) => x.gateId === k)?.evidenceId).filter((x): x is string => !!x);
                return (
                  <article key={gate.id} className="card" data-gate={gate.id} data-state={g.state} aria-labelledby={`g-${gate.id}`}>
                    <div className="row between">
                      <h4 id={`g-${gate.id}`} style={{ margin: 0 }}>{gate.name}</h4>
                      <div className="row"><span className="tag">{KIND_LABEL[row.kind]}</span><StatePill state={g.state} /></div>
                    </div>
                    <p style={{ margin: '0.3rem 0' }}>{g.reason}</p>
                    {row.kind === 'check' ? <p className="muted small" style={{ margin: 0 }}>Relay reads this from the repository&apos;s check named <span className="mono">{gate.check}</span>. Nothing here can mark it green by hand.</p> : null}
                    {g.ignored.length ? (
                      <details>
                        <summary>Not counted ({g.ignored.length})</summary>
                        <ul className="tight">{g.ignored.map((i) => { const ev = evidenceById.get(i.evidenceId); return <li key={i.evidenceId}>{ev ? `${ev.run_id}, attempt ${ev.attempt}, ${ev.outcome} on ${short(ev.revision)}` : 'an earlier sign-off'}: {i.detail}.</li>; })}</ul>
                      </details>
                    ) : null}
                    {row.kind === 'manual' && lead && rm.candidate ? <ManualControls c={c} rm={rm} gateId={row.id} gateName={gate.name} enabled={prereqCurrent} basedOn={basedOn} /> : null}
                    {row.kind === 'manual' && !lead ? <p className="muted small" style={{ margin: 0 }}>Leads and owners sign off.</p> : null}
                  </article>
                );
              })}
            </div>
          </>
        )}
        {owner ? <AddGate c={c} rm={rm} /> : null}
      </section>

      {snap.findings.some((f) => f.release_id === rel.id) ? (
        <section aria-labelledby="adv-heading">
          <h3 id="adv-heading">{tr("Findings")}</h3>
          {snap.findings.filter((f) => f.release_id === rel.id).map((f) => (
            <article key={f.id} className="card" data-finding={f.key}>
              <div className="row between"><b>{f.title}</b><StatePill state={f.reviewed_by ? 'reviewed' : 'open'} /></div>
              <p className="muted" style={{ margin: '0.3rem 0' }}>{f.gating ? 'Blocks the release until a lead reviews it.' : 'Advisory: visible until reviewed, never a gate.'}</p>
              {f.reviewed_by ? <p className="small" style={{ margin: 0 }}>{tr("Reviewed by")} {memberName(snap, f.reviewed_by)}.</p> : lead ? <button type="button" className="btn btn-small" disabled={c.busy} aria-label={`Mark reviewed: ${f.title}`} onClick={() => void c.act('Marked reviewed.', c.api.reviewFinding(f.id, snap.meId))}>{tr("Mark reviewed")}</button> : <p className="muted small" style={{ margin: 0 }}>A lead reviews findings.</p>}
            </article>
          ))}
        </section>
      ) : null}

      {handoff ? (
        <section className="card" aria-labelledby="handoff-heading">
          <h3 id="handoff-heading" style={{ marginTop: 0 }}>{tr("Release handoff")}</h3>
          <p className="muted">Plain text you can paste into a ticket or a message. It names the exact revision and says what is not proven.</p>
          {/* The text scrolls, so keyboard users need to be able to focus it. */}
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
          <pre className="handoff" data-testid="handoff" tabIndex={0} aria-label={tr("Release handoff text")}>{handoff}</pre>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={async () => setCopied((await copyText(handoff)) ? 'Copied the release handoff.' : 'Copying was blocked by the browser. Select the text above and copy it yourself.')}>{tr("Copy release handoff")}</button>
            <span role="status" className="small">{copied}</span>
          </div>
        </section>
      ) : null}

      <details className="card">
        <summary>Inspect the evidence ({snap.records.filter((x) => x.release_id === rel.id).length + snap.signoffs.filter((x) => x.release_id === rel.id).length} records)</summary>
        <TableWrap label="All recorded evidence for this release (scrolls sideways)">
          <table>
            <caption className="sr-only">All recorded evidence for this release</caption>
            <thead><tr><th scope="col">{tr("Check")}</th><th scope="col">{tr("Run")}</th><th scope="col">{tr("Revision")}</th><th scope="col">{tr("Result")}</th><th scope="col">{tr("Counts here?")}</th></tr></thead>
            <tbody>
              {[...snap.records.filter((x) => x.release_id === rel.id)].sort((a, b) => (a.started_at < b.started_at ? 1 : -1)).map((e) => {
                const gate = snap.gates.find((g) => g.id === e.gate_id);
                const decisive = r.gates.some((x) => x.evidenceId === e.id && x.state === 'current');
                const why = r.gates.flatMap((x) => x.ignored).find((i) => i.evidenceId === e.id);
                return <tr key={e.id}><td>{gate?.name ?? 'a check'}</td><td className="mono small">{e.run_id} #{e.attempt}</td><td className="mono">{short(e.revision)}</td><td>{e.outcome}{e.recorded_by ? ` (recorded by ${memberName(snap, e.recorded_by)})` : ''}</td><td>{decisive ? 'Yes: it decides the gate' : `No: ${why?.detail ?? 'a later attempt or another gate decides'}`}</td></tr>;
              })}
              {snap.signoffs.filter((x) => x.release_id === rel.id).map((e) => {
                const gate = snap.gates.find((g) => g.id === e.gate_id);
                const decisive = r.gates.some((x) => x.evidenceId === e.id && x.state === 'current');
                return <tr key={e.id}><td>{gate?.name ?? 'a sign-off'}</td><td className="mono small">{tr("sign-off")}</td><td className="mono">{short(e.revision)}</td><td>{e.decision === 'approve' ? 'approved' : 'declined'} {tr("by")} {memberName(snap, e.user_id)}</td><td>{decisive ? 'Yes: it decides the gate' : 'No: a later sign-off, another revision, or changed evidence'}</td></tr>;
              })}
            </tbody>
          </table>
        </TableWrap>
      </details>
    </>
  );
}

function Candidate({ c, rm, lead }: { c: Ctx; rm: Extract<ReturnType<typeof releaseModel>, { restricted: false }>; lead: boolean }) {
  const tr = useText();
  const { snap } = c;
  const rel = rm.release;
  const tuples = snap.releaseRepos.filter((x) => x.release_id === rel.id);
  const repos = snap.repositories.filter((r) => r.status !== 'disconnected');
  const [repoId, setRepoId] = useState(repos[0]?.id ?? '');
  const repo = repos.find((r) => r.id === repoId) ?? repos[0] ?? null;
  const [ref, setRef] = useState('');
  const [sha, setSha] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const monitor = snap.monitors?.find(m=>m.repository_id===repo?.id);
  const latest = repo ? [...snap.changes].filter((x) => x.repository_id === repo.id && x.kind === 'ref-update' && x.head_sha && x.fact_key === `push:${repo.provider_repo_id}:refs/heads/${ref.trim() || repo.default_branch || 'main'}:${x.head_sha}`).sort((a, b) => (a.occurred_at < b.occurred_at ? 1 : -1))[0]?.head_sha ?? null : null;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!repo) return;
    const trimmed = sha.trim().toLowerCase();
    if (!SHA.test(trimmed)) return setProblem('A commit id is 40 to 64 letters and digits from 0 to 9 and a to f. Copy the full id.');
    setProblem(null);
    await c.act('Candidate revision saved.', c.api.setReleaseRepository(snap.workspace.id, rel.id, repo.id, (ref || repo.default_branch || 'main').trim(), trimmed), () => setSha(''));
  }

  return (
    <section className="card stack" aria-labelledby="cand-h">
      <h3 id="cand-h" style={{ margin: 0 }}>{tr("Candidate revision")}</h3>
      {tuples.length === 0 ? <p className="muted" style={{ margin: 0 }}>No revision is chosen. Without one, no check can be current, so the release stays unconfigured.</p> : (
        <ul className="tight" style={{ margin: 0 }}>{tuples.map((t) => <li key={t.repository_id}><span className="mono">{repoName(snap, t.repository_id) ?? 'a repository you cannot see'}@{t.ref}</span> {t.head_sha ? <span className="mono">{short(t.head_sha)}</span> : <span className="muted">{tr("no commit chosen")}</span>}</li>)}</ul>
      )}
      {lead ? (
        repos.length === 0 ? <p className="muted small" style={{ margin: 0 }}>{tr("Connect a repository first (Repositories screen).")}</p> : (
          <form className="stack" onSubmit={save}>
            <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
              <Field label={tr("Repository")}><select value={repo?.id ?? ''} onChange={(e) => { setRepoId(e.target.value); setRef(''); setSha(''); }}>{repos.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}</select></Field>
              {monitor?.evidence && <button type="button" className="btn btn-small" onClick={()=>{setRef(monitor.branch);setSha(monitor.evidence!.head);}}>Use {monitor.branch} @ {short(monitor.evidence.head)}</button>}
              <Field label={tr("Branch or tag")}><input type="text" value={ref} placeholder={repo?.default_branch ?? 'main'} onChange={(e) => setRef(e.target.value)} /></Field>
              <Field label={tr("Commit id")} hint={tr("the exact revision you intend to ship")}><input type="text" className="mono" value={sha} onChange={(e) => setSha(e.target.value)} spellCheck={false} autoComplete="off" style={{ minWidth: '20rem' }} /></Field>
            </div>
            <div className="btn-row">
              <button type="submit" className="btn btn-primary" disabled={c.busy || !sha.trim()}>{tr("Save candidate")}</button>
              {latest ? <button type="button" className="btn btn-quiet" onClick={() => setSha(latest)}>Use the latest push Relay saw ({short(latest)})</button> : null}
            </div>
            {problem ? <p className="small" role="alert" style={{ color: 'var(--red)', margin: 0 }}>{problem}</p> : null}
          </form>
        )
      ) : <p className="muted small" style={{ margin: 0 }}>{tr("Leads and owners choose the candidate.")}</p>}
    </section>
  );
}

function ManualControls({ c, rm, gateId, gateName, enabled, basedOn }: { c: Ctx; rm: Extract<ReturnType<typeof releaseModel>, { restricted: false }>; gateId: string; gateName: string; enabled: boolean; basedOn: string[] }) {
  const tr = useText();
  const { snap } = c;
  const rel = rm.release;
  const candidate = rm.candidate!;
  const [pick, setPick] = useState(0);
  const tuple = candidate.revisions[Math.min(pick, candidate.revisions.length - 1)]!;
  const repoId = snap.repositories.find((r) => r.full_name === tuple.repo)?.id ?? null;
  const [outcome, setOutcome] = useState<'success' | 'failure'>('success');
  const [ref, setRef] = useState('');
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  async function record(e: FormEvent) {
    e.preventDefault();
    if (!ref.trim()) return setProblem('Give this result a reference, such as a ticket or test-run id.');
    if (url.trim() && !/^https:\/\//.test(url.trim())) return setProblem('A link must start with https://.');
    setProblem(null);
    await c.act('Result recorded.', c.api.recordEvidence(snap.workspace.id, { candidateVersion: rel.candidate_version ?? undefined, releaseId: rel.id, gateId, repositoryId: repoId, revision: tuple.revision, policyVersion: rel.policy_version, runId: ref.trim(), outcome, sourceUrl: url.trim() || null }, snap.meId), () => { setRef(''); setUrl(''); });
  }

  return (
    <div className="stack" style={{ marginTop: '0.5rem' }}>
      {candidate.revisions.length > 1 ? (
        <Field label={tr("Revision this applies to")}><select value={pick} onChange={(e) => setPick(Number(e.target.value))}>{candidate.revisions.map((x, i) => <option key={i} value={i}>{x.repo}@{x.ref} {short(x.revision)}</option>)}</select></Field>
      ) : null}
      <div className="btn-row">
        <button type="button" className="btn btn-small btn-primary" disabled={c.busy || !enabled} aria-describedby={enabled ? undefined : `${gateId}-why`} onClick={() => void c.act('Signed off.', c.api.signOff(snap.workspace.id, { candidateVersion: rel.candidate_version ?? undefined, releaseId: rel.id, gateId, revision: tuple.revision, policyVersion: rel.policy_version, decision: 'approve', basedOn }, snap.meId))}>{tr("Sign off as")} {memberName(snap, snap.meId)}</button>
        <button type="button" className="btn btn-small btn-quiet" disabled={c.busy || !enabled} onClick={() => void c.act('Declined.', c.api.signOff(snap.workspace.id, { candidateVersion: rel.candidate_version ?? undefined, releaseId: rel.id, gateId, revision: tuple.revision, policyVersion: rel.policy_version, decision: 'decline', basedOn }, snap.meId))}>{tr("Decline")}</button>
        {!enabled ? <span id={`${gateId}-why`} className="small muted">Available once the checks it depends on pass on this revision.</span> : null}
      </div>
      <details>
        <summary>Record a manual result for {gateName}</summary>
        <form className="stack" onSubmit={record}>
          <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
            <Field label={tr("Result")}><select value={outcome} onChange={(e) => setOutcome(e.target.value as 'success' | 'failure')}><option value="success">{tr("Passed")}</option><option value="failure">{tr("Failed")}</option></select></Field>
            <Field label={tr("Reference")} hint={tr("ticket or run id")}><input type="text" maxLength={100} value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
            <Field label={tr("Link")} hint={tr("(optional, https)")}><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
            <button type="submit" className="btn btn-small" disabled={c.busy}>{tr("Record result")}</button>
          </div>
          {problem ? <p className="small" role="alert" style={{ color: 'var(--red)', margin: 0 }}>{problem}</p> : null}
        </form>
      </details>
    </div>
  );
}

function AddGate({ c, rm }: { c: Ctx; rm: Extract<ReturnType<typeof releaseModel>, { restricted: false }> }) {
  const tr = useText();
  const { snap } = c;
  const rel = rm.release;
  const existing = snap.gates.filter((g) => g.release_id === rel.id && g.policy_version === rel.policy_version);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'check' | 'manual'>(snap.repositories.some(r => r.provider === 'gitlab') && !snap.repositories.some(r => r.status === 'active' && r.provider !== 'gitlab') ? 'manual' : 'check');
  const [check, setCheck] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [workflowRepo, setWorkflowRepo] = useState(snap.repositories.find((r) => r.status === 'active' && r.provider !== 'gitlab')?.id ?? '');
  const [after, setAfter] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!/^[a-z0-9-]{1,40}$/.test(key)) return setProblem('The short name uses lowercase letters, digits and hyphens only, up to 40.');
    if (!name.trim()) return setProblem('Give the check a name people will recognise.');
    if (kind === 'check' && !check.trim()) return setProblem('Name the check exactly as the repository reports it, so Relay can match its results.');
    if (kind === 'check' && (!workflowRepo || !/^[1-9][0-9]{0,19}$/.test(workflowId))) return setProblem('Select a connected repository and enter its GitHub Actions workflow ID.');
    setProblem(null);
    await c.act('Required check added.', c.api.addGate(snap.workspace.id, rel.id, rel.policy_version, { key, name: name.trim(), kind, checkName: kind === 'check' ? check.trim() : `${key}-signoff`, dependsOn: after, ...(kind === 'check' ? { workflowId, repositoryId: workflowRepo } : {}) }), () => { setKey(''); setName(''); setCheck(''); setWorkflowId(''); setAfter([]); });
  }

  return (
    <details className="card">
      <summary><b>{tr("Add a required check")}</b></summary>
      <form className="stack" onSubmit={add}>
        <p className="muted" style={{ margin: 0 }}>Only the workspace owner defines what must be proven. Existing checks cannot be edited here: a new policy version is a separate step.</p>
        <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
          <Field label={tr("Short name")} hint={tr("lowercase, digits, hyphens")}><input type="text" className="mono" maxLength={40} value={key} onChange={(e) => setKey(e.target.value.toLowerCase())} /></Field>
          <Field label={tr("Display name")}><input type="text" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={tr("Kind")}><select value={kind} onChange={(e) => setKind(e.target.value as 'check' | 'manual')}><option value="check">{tr("Automated check from the repository")}</option><option value="manual">{tr("Manual sign-off")}</option></select></Field>
          {kind === 'check' ? <>
            <Field label={tr("Check name in the repository")} hint={tr("name shown in Actions")}><input type="text" className="mono" value={check} onChange={(e) => setCheck(e.target.value)} /></Field>
            <Field label={tr("Workflow repository")}><select value={workflowRepo} onChange={(e) => setWorkflowRepo(e.target.value)}><option value="">{tr("Select repository")}</option>{snap.repositories.filter((r) => r.status === 'active' && r.provider !== 'gitlab').map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}</select></Field>
            <Field label={tr("GitHub workflow ID")} hint="numeric ID from GitHub Actions API"><input type="text" inputMode="numeric" className="mono" value={workflowId} onChange={(e) => setWorkflowId(e.target.value)} /></Field>
          </> : null}
        </div>
        {existing.length ? (
          <Field label={tr("Must pass first")} hint={tr("(hold Ctrl or Cmd to pick several)")}>
            <select multiple size={Math.min(5, Math.max(2, existing.length))} value={after} onChange={(e) => setAfter([...e.target.selectedOptions].map((o) => o.value))}>
              {existing.map((g) => <option key={g.id} value={g.key}>{g.name}</option>)}
            </select>
          </Field>
        ) : null}
        <div className="btn-row"><button type="submit" className="btn btn-accent" disabled={c.busy}>{tr("Add required check")}</button></div>
        {problem ? <p className="small" role="alert" style={{ color: 'var(--red)', margin: 0 }}>{problem}</p> : null}
      </form>
    </details>
  );
}

function ChangeCoverage({ c, rm, lead }: { c: Ctx; rm: Body['rm']; lead: boolean }) {
  const tr = useText();
  const [reasons, setReasons] = useState<Record<string,string>>({});
  const reviews = (c.snap.changeReviews ?? []).filter(r => r.release_id === rm.release.id);
  if (!rm.unreviewedChanges.length && !reviews.length) return null;
  return <section className="card stack" aria-labelledby="coverage-h">
    <h3 id="coverage-h">{tr("Recorded change coverage")}</h3>
    <p className="muted">A current recovery plan or a lead&apos;s review covers a change. A review does not waive fresh verification evidence.</p>
    {rm.unreviewedChanges.map(change => <article key={change.id} className="stack">
      <b>{change.summary ?? change.kind}</b>
      {lead ? <><label htmlFor={`review-${change.id}`}>{tr("Reason no recovery action is needed")}</label>
        <input id={`review-${change.id}`} maxLength={500} value={reasons[change.id] ?? ''} onChange={e => setReasons(old => ({...old,[change.id]: e.target.value}))} />
        <button className="btn btn-small" type="button" disabled={c.busy || !reasons[change.id]?.trim()} onClick={() => void c.act('Change review recorded.',c.api.reviewReleaseChange(c.snap.workspace.id,rm.release.id,change.id,reasons[change.id] ?? ''))}>{tr("No recovery action needed")}</button></> : <p className="muted">{tr("A lead must review this change.")}</p>}
    </article>)}
    {reviews.length ? <details><summary>Recorded reviews ({reviews.length})</summary><ul>{reviews.map(review => <li key={review.id}>{c.snap.changes.find(x => x.id === review.change_id)?.summary ?? 'Recorded change'}: {review.reason} — {memberName(c.snap, review.reviewed_by)}</li>)}</ul></details> : null}
  </section>;
}
