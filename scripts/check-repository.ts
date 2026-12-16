// Read public provider data through Relay's own parser and branch policy. No workspace writes.
import { assess, defaultPolicy, isBranch, validHead } from '../src/domain/branch.ts';
import { parseRepositoryInput } from '../src/domain/repository.ts';
import { observe } from '../src/server/branchEvidence.ts';
import { gitlabSnapshot, normalizeRepo, positive, publicProviderReader } from '../src/server/providerRepos.ts';

async function run() {
  const [provider, project, requestedBranch, ...rest] = process.argv.slice(2);
  if (rest.length || !project || (provider !== 'github' && provider !== 'gitlab') ||
      (requestedBranch !== undefined && !isBranch(requestedBranch))) throw new Error('usage');
  const gh = provider === 'github';
  const parsed = parseRepositoryInput(project);
  if (gh ? !parsed.ok : !/^[1-9]\d*$/.test(project) || !positive(Number(project))) throw new Error('usage');
  const read = publicProviderReader(provider);
  const repo = normalizeRepo(await read(gh && parsed.ok ? '/repos/' + parsed.fullName : '/projects/' + project), provider);
  if (!repo || repo.visibility !== 'public' ||
      (gh && parsed.ok ? repo.name.toLowerCase() !== parsed.fullName.toLowerCase() : repo.id !== Number(project)))
    throw new Error('identity');
  const branch = requestedBranch ?? repo.branch;
  if (!isBranch(branch)) throw new Error('branch');
  const policy = defaultPolicy;
  const evidence = await observe(provider, repo, branch, policy, read);
  const now = Date.now();
  const monitor = { repository_id: String(repo.id), branch, policy, evidence, observed_at: new Date(now).toISOString(), version: 1 };
  const verdict = assess(monitor, now, { ref: branch, head_sha: evidence.head });
  // Simulate only the candidate moving. Do not change a branch or inject a provider event.
  const other = (evidence.head.startsWith('0') ? '1' : '0') + evidence.head.slice(1);
  if (!validHead(other) || assess(monitor, now, { ref: branch, head_sha: other }).state !== 'Unknown')
    throw new Error('candidate');
  let defaultBranchSummary;
  if (!gh && branch === repo.branch) {
    const snapshot = await gitlabSnapshot(read, repo, null);
    if (snapshot.head !== evidence.head) throw new Error('moved');
    defaultBranchSummary = snapshot.sources.find(s => s.kind === 'checks')?.scope_note;
  }
  console.log(JSON.stringify({
    repository: repo.name, branch, revision: evidence.head, observedAt: monitor.observed_at,
    branchState: verdict.state, checks: evidence.checks.length, reviews: evidence.reviews.length,
    blockers: evidence.blockers, gaps: evidence.gaps, defaultBranchSummary, differentCandidate: 'Unknown',
  }, null, 2));
  if (verdict.state !== 'Ready') process.exitCode = 1;
}

run().catch(err => {
  const reason = err instanceof Error ? err.message : '';
  if (reason === 'usage') console.error('Use npm run check:repo -- github OWNER/REPO [BRANCH] or gitlab PROJECT_ID [BRANCH].');
  else console.error('Public branch check failed (' + (['moved','network','identity','missing','branch','rate-limit','candidate','forbidden','provider-format'].includes(reason) ? reason : 'unavailable') + ').');
  process.exitCode = 2;
});
