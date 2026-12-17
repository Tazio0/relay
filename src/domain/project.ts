export type Result = 'pass' | 'fail' | 'running' | 'unknown' | 'skipped' | 'cancelled';
export type Indicator = { name: string; state: Result; detail: string };
export type Diagnosis = { branch: string; head: string; checks: Indicator[] };
export type ReportRow = { repository_id: string; report: Diagnosis; checked_at: string };
export type Job = {
  name: string;
  stage: string;
  state: Result;
  steps: { name: string; state: Result }[];
  path: string;
};
export type Shape = { id: string; name: string; kind: string; items: string[] };
export type Diagram = {
  title: string;
  nodes: Shape[];
  edges: { from: string; to: string; kind: string }[];
  note: string;
};
export type FileNode = { path: string; sha: string; size: number | null };
export type Tree = { head: string; files: FileNode[]; directories?: string[]; limited: boolean };

export function result(value: unknown): Result {
  switch (value) {
    case 'success':
    case 'passed':
      return 'pass';
    case 'failed':
    case 'error':
    case 'stale':
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
    case 'action_required':
      return 'fail';
    case 'pending':
    case 'in_progress':
    case 'running':
    case 'waiting':
    case 'queued':
    case 'created':
    case 'preparing':
    case 'requested':
    case 'waiting_for_resource':
      return 'running';
    case 'cancelled':
    case 'canceled':
      return 'cancelled';
    case 'skipped':
    case 'neutral':
      return 'skipped';
    default:
      return 'unknown';
  }
}

// File names indicate configuration only. A project scan cannot satisfy a release gate.
export function projectChecks(tree: Tree): Indicator[] {
  const paths = tree.files.map((f) => f.path);
  function check(name: string, pattern: RegExp, help: string): Indicator {
    const found = paths.filter((p) => pattern.test(p));
    return {
      name,
      state: found.length ? 'pass' : tree.limited ? 'unknown' : 'fail',
      detail: found.length
        ? found.length + ' matching file' + (found.length === 1 ? '' : 's')
        : tree.limited
          ? 'Partial tree. No match in the files checked.'
          : help,
    };
  }
  return [
    check('Documentation', /^readme(?:\..*)?$/i, 'Add a README at the repository root.'),
    check(
      'Test files',
      /(^|\/)(tests?|__tests__|spec)\/|([._-](test|spec)|Test)\.[^/]+$|\/test_[^/]+\.py$/,
      'No conventional test path found. Check your test setup.',
    ),
    check(
      'CI configuration',
      /^(\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|Jenkinsfile|azure-pipelines\.ya?ml|\.circleci\/config\.yml)$/i,
      'Check whether CI is configured outside the repository.',
    ),
    check('Ignore rules', /(^|\/)\.gitignore$/, 'Check that generated files and local secrets are excluded.'),
  ];
}
