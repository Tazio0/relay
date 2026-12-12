/** Fixed provider destinations. No user input is ever used as a host or a base URL. */
export const API_BASE = 'https://api.github.com';
export const OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const INSTALL_BASE = 'https://github.com/apps';

/**
 * REST API version sent in X-GitHub-Api-Version. 2022-11-28 is documented as supported until
 * 2028-03-10; 2026-03-10 is the newest (checked 2026-12-12). Pinned deliberately: change it only with
 * fixture updates, because a version bump can change response shapes. GITHUB_API_VERSION overrides.
 */
export const API_VERSION = '2022-11-28';

/** GitHub caps deliveries at 25 MB and expects a 2xx within 10 seconds. We accept less, and say so. */
export const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
export const WEBHOOK_PATH = '/api/github/webhook';
export const CALLBACK_PATH = '/api/github/callback';
export const USER_AGENT = 'relay-release-readiness';

/** Read-only permissions, per feature. Content inspection is off unless a repository opts in. */
export const PERMISSIONS = {
  metadata: { access: 'read', why: 'Required by GitHub for every app: repository names, visibility, default branch.' },
  pull_requests: { access: 'read', why: 'Pull requests, their base/head, changed paths and merge revision.' },
  issues: { access: 'read', why: 'Issues, milestones, labels and explicit links between work items.' },
  checks: { access: 'read', why: 'Check runs and the commit they ran on.' },
  actions: { access: 'read', why: 'Workflow runs, attempts and their conclusions (no logs are read).' },
  statuses: { access: 'read', why: 'Commit statuses from external CI.' },
  contents: { access: 'read', why: 'Branches, tags, commits, compare and releases. File contents are read only if a repository opts in.' },
  organization_projects: { access: 'read', why: 'Optional: GitHub Projects (v2) items linked to issues and pull requests in approved repositories.' },
} as const;

/** Events the app subscribes to, with the feature each one serves. */
export const EVENTS = [
  'push', 'create', 'delete', 'pull_request', 'issues', 'milestone', 'check_run', 'check_suite',
  'workflow_run', 'status', 'release', 'repository', 'gollum', 'projects_v2_item',
] as const;
// installation and installation_repositories are delivered to every GitHub App without subscribing.
