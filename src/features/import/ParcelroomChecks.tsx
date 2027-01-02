import { useState } from 'react';
import { evaluateGates } from '../../domain/readiness.ts';
import type { Evidence, Policy } from '../../domain/types.ts';
import { useText } from '../preferences/Preferences.tsx';
import { StatePill } from '../ui/primitives.tsx';
import { Icon } from '../ui/Icon.tsx';

const branch = { repo: 'parcelroom/orders', ref: 'main' };
const previous = 'c21a8b4';
const revision = 'f36d710';
const candidate = { release: 'v1.0', revisions: [{ ...branch, revision }] };

// Only the fictional, unedited migration gets a timeline. No provider calls or persisted evidence.
function sampleResults(policy: Policy, commit: string): Evidence[] {
  const results: Evidence[] = [];
  for (const gate of policy.gates) {
    const id = commit + '-' + gate.id;
    const time = new Date(Date.UTC(2026, 11, 1, commit === previous ? 9 : 10, results.length)).toISOString();
    results.push({
      ...branch, revision: commit, id, gateId: gate.id, check: gate.check, policyVersion: policy.version,
      source: gate.kind === 'manual' ? 'human' : gate.kind === 'recorded' ? 'recorded' : 'ci',
      outcome: 'success', runId: id, attempt: 1, startedAt: time, observedAt: time,
      basedOn: Object.fromEntries((gate.after ?? []).map(key => [key, commit + '-' + key])),
    });
  }
  return results;
}

export function ParcelroomChecks({ policy }: { policy: Policy }) {
  const t = useText();
  const [stage, setStage] = useState<'changed' | 'tested' | 'signed'>('changed');
  const fresh = sampleResults(policy, revision).filter(e => stage === 'signed' || (stage === 'tested' && e.source !== 'human'));
  const checks = evaluateGates(policy, candidate, [...sampleResults(policy, previous), ...fresh]);
  const canSign = stage === 'tested' && checks.filter(c => c.kind !== 'manual').every(c => c.state === 'current');
  const current = checks.filter(check => check.state === 'current').length;
  return (
    <section className="sample-checks" aria-labelledby="sample-checks-title">
      <div className="row between">
        <h2 id="sample-checks-title">{t('Simulated checks')}</h2>
        <span className="mono muted"><Icon name="branch" size={13}/> main · {previous} → {revision}</span>
      </div>
      <p className="small faint">{t('Fictional results only. No release is approved.')}</p>
      <div aria-live="polite" aria-atomic="true">
        <p className="sample-score">{current} / {checks.length} <span>{t('current')}</span></p>
        <ul>{checks.map(check => <li key={check.gateId}>
          {check.name} <StatePill state={check.state} />
        </li>)}</ul>
        <p className="muted">{stage === 'changed'
          ? t('The tests and approval belong to the previous commit') + ' ' + previous + '.'
          : stage === 'tested' ? t('Both tests passed on the new commit. The lead still needs to sign off.')
          : t('All three checks now cover the new commit. This simulation changes nothing on GitHub.')}</p>
      </div>
      <div className="btn-row">
        <button type="button" className="btn btn-accent" disabled={stage === 'tested' && !canSign}
          onClick={() => {
            if (stage === 'changed') setStage('tested');
            else if (canSign) setStage('signed');
            else if (stage === 'signed') setStage('changed');
          }}>
          {stage === 'changed' ? t('Simulate passing tests') : stage === 'tested' ? t('Simulate sign-off') : t('Reset')}
        </button>
        {stage === 'tested' && <button type="button" className="btn btn-quiet" onClick={() => setStage('changed')}>
          <Icon name="refresh" size={14}/>{t('Reset')}
        </button>}
      </div>
    </section>
  );
}
