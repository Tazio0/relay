# Relay release history

## 1.2.0

- Update Next.js to 15.5.31.
- Open a folder diagram after connecting through the GitHub picker. Add optional JS/TS import and SQL relationship views. Keep exports legible in every theme.
- Show setup requirements, documentation coverage and clearer mobile tables. Keep pages that use local information independent of GitHub requests.
- Check repository access throughout source scans and clear outdated results. Restrict database errors to safe messages.
- Match category results to the selected release. Reject invalid invitations and reduce simultaneous board and chat requests.

## 1.1.1

- Open the signed-out example from the homepage. Compare simulated evidence across commits, see owners and try different file paths.
- Keep earlier results hidden during file reads. Verify the public walkthrough as part of the deployment check.
- Clarify the separate GitHub Issues write permission.

## 1.1.0

- Try Parcelroom without signing in at `/import?example=parcelroom`. The example stays in your browser and can be cleared before an import.
- Unmapped files now show as unknown. Rejected uploads clear the previous result.

## 1.1.0-rc.1

- Open a local, interactive Parcelroom walkthrough from the README. Ordinary imports still start empty.
- Flag unmatched paths as unknown and prevent stale results from appearing after a failed or superseded file read.

## 1.0.9

- Load Amplify authentication only when the homepage receives a sign-in return. Show a small progress indicator that honors reduced motion.

## 1.0.8

- Keep edits busy until the updated workspace is visible. Preserve refresh errors when a save succeeds but the next read fails.
- Cancel stale GitHub issue confirmations after another edit and respect mixed-case Relay labels, including manual overrides.

## 1.0.7

- Render a sign-in status screen on Amplify returns before JavaScript starts, with recovery for interrupted sign-in.
- Name the failing commit and suggest the next step. Show optional skips separately and keep required skips and missing evidence unresolved.

## 1.0.6

- Reject changed default branches and discard GitHub results for a different revision.
- Read paginated commit statuses and flag incomplete CI responses in Sources. Count only imported results.

## 1.0.5

- Explain skipped GitHub checks and workflows in branch reports and show verdict reasons in the public repository checker.
- Refresh the full workspace when a user retries and clear the stale warning immediately after a successful read.
- Pause queued refreshes in hidden tabs, discard results from stopped polling cycles and cap retry delays at two minutes.

## 1.0.4

- Show progress while checking repository setup and explain what remains if verification is incomplete.
- Ask for email verification before offering authenticator instructions in Settings. Avoid asking users to set up an authenticator twice.

## 1.0.3

- Validate new workspace IDs before saving them or opening a workspace. Keep the form editable if the response is invalid.
- Retry a failed GitHub connection with the same workspace and repository. Keep the selection fixed while the request runs.
- Show a retry option for an unreadable repository list. Ask for a fresh selection when GitHub reports that the list changed.

## 1.0.2

- Update Better Auth to 1.7.32 for the Amplify authentication client to address GHSA-q747-mqgr-4gh7. Remove the scoped override once Amplify ships a patched dependency.
- Include the repository setup improvements from 1.0.1. No database migration is required.

## 1.0.1

- Check email verification and Relay authenticator enrollment before creating a workspace from the repository picker or connecting a repository.
- Open security settings in another tab and keep the selected repository available while the user completes setup. GitHub-only users get instructions for creating a Relay password.
- Keep the existing server checks and database schema unchanged.

## 1.0.0

Relay tracks the impact of changes across a workspace and checks release evidence against the selected GitHub branch and commit. This version brings the account, repository and security changes from 0.3.0-rc.1 into the first stable release build.

- Sign up with email or GitHub. Return directly to your workspace while signed in. Google and LinkedIn require separate provider configuration.
- Reset a password by email, enroll an authenticator, save backup codes and review or revoke sessions. Active sessions renew for up to 30 days at a time.
- Verify your email and enroll an authenticator before managing invitations and repository connections.

### Upgrading from 0.2.0

Review the [preview and recovery steps](docs/preview.md) and [security checks](docs/security.md) before promotion. Apply the four migrations from 20261220120000 through 20261220140000 with the matching Amplify auth configuration. The upgrade disconnects non-GitHub repositories, removes access grants and retains historical records. A web rollback alone cannot reverse those database changes.

## 0.3.0-rc.1

Release candidate for hosted verification.

- Simplified signup and recovery. Existing sessions return directly to the workspace. Password sign-in keeps the choice for a GitHub-linked account.
- Added 30-day rolling sessions, device review and revocation, recent sign-ins, authenticator enrollment and one-time backup codes.
- Required verified email and MFA enrollment for sensitive administration. Added shared request limits and checks for compromised passwords.
- Restricted repository access to GitHub. Google and LinkedIn are optional login providers once configured.
- Added credential scanning, dependency checks, CodeQL and browser coverage for account and permission changes.

### Upgrade

Apply migrations 20261220120000 through 20261220140000 in order after reviewing the target database and its backup. The first migration disconnects legacy non-GitHub repositories. Verify the matching Amplify authentication settings, service-role permissions, email delivery and GitHub callbacks in an isolated preview. Follow the [release checks](docs/security.md) and [rollback procedure](docs/preview.md) before promoting a stable version.

## 0.2.0

Previous package version on the main branch. The version of the existing hosted deployment has not been independently established.
