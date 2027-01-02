# Development and operations

[Relay](../README.md) · [Workspace guide](workspaces.md) · [Development](development.md) · [Assistant](assistant.md)

## Branches and releases

Work on `development`, the default branch. Test the exact commit in Amplify preview. Update `deployed` only after a separately approved production deployment and a successful check of the live version. Keep it at the last verified production commit during a failed deployment or a rollback. Neither pushing a branch nor running the manual release workflow deploys to Amplify.

Routine Dependabot version pull requests are paused. Review security alerts and the dependency audit in CI. Apply tested dependency updates on `development` and keep the lockfile in sync.

## Run locally

Use Node.js 24, npm, the AWS CLI with Amplify Gen 3 support and a running container engine. From the repository root on Linux or macOS, run the following commands.

```sh
npm ci
PORT=3150 npm run local
```

The launcher uses the official local Amplify stack and clears cloud credential settings for its child process. No AWS sign-in is required. Keep Docker running. The CLI applies pending migrations, stores project state outside Git and prints the local frontend and mail inbox addresses. For the command above open [Relay on localhost](http://localhost:3150). Create an email account to get started.

Use a separate terminal and an isolated local stack for browser verification. Both commands create local accounts and workspaces that persist between starts. They require Chromium (`npx playwright install chromium`).

```sh
npm run test:local -- http://localhost:3150
npm run test:collaboration -- http://localhost:3150
npm run test:agent -- http://localhost:3150
```

The first check exercises account and session recovery, including a second tab with an open assistant. The second registers three separate users, opens a private workspace, and checks invitations, task updates, comments, role changes and removal without a manual refresh. It uses the Gen 3 local backend and a small test manifest. It sends no invitations. The third pairs a local MCP process with a test workspace, checks fresh reads, reconnects after a manual disconnect and verifies that signing out in a different tab ends sharing. It needs a free local port 43187 and makes no model calls. Development uses `.next-dev`, production uses `.next`, and signed-in tests use `.next-live` so builds do not replace the running frontend. Stop the local stack with `aws amplifygen3 local stop` when finished.

On Windows use `aws amplifygen3 local run` directly. Open the frontend address printed by the CLI. If migrations are pending, apply them to the local backend with `aws amplifygen3 local migration apply`. The local Amplify service supplies authentication, PostgreSQL and the Data API. Keep generated local configuration out of Git. The Linux launcher isolates npm from the AWS CLI's bundled shared libraries.

Running `npm run dev` separately starts only the web server. For sign-in, it needs the backend URL and publishable key in [.env.example](../.env.example). Missing configuration is reported on screen. No example account or populated workspace is supplied.

## Check a public branch

Replace the example with your public GitHub repository. The branch is optional.

```sh
npm run check:repo -- github Tazio0/portfolio main
```

This check uses anonymous, read-only GitHub requests and Relay’s default branch policy. It never sends stored grants, creates a workspace or writes to a repository. The report includes the observed commit and a control that changes the candidate only in memory. A different candidate must return **Unknown**. Exit code 0 means the branch passed, 1 means it did not reach Ready and 2 means the check could not run. Anonymous API quotas and unavailable review or protection data can prevent a complete result. A branch check cannot sign off a release.

## Check sign-in configuration

A Gmail address works with a Relay password. **Continue with Google** uses a separate Google OAuth registration and appears only when the backend advertises it.

After signing in with a password, someone whose Relay account is linked to GitHub can continue with that account or sign out and create a separate one with another email. The original account keeps its workspaces. If you originally used GitHub and have no password, choose **Continue with GitHub**.

**Forgot your password?** asks Amplify to send a one-time link. Check the inbox for your account email, including spam, or Mailpit when running locally. Use the link within an hour and sign in with the new password. Relay budgets three reset requests per email per hour on hosted forms. Amplify also limits repeat sends.

For password sign-ins, open **Settings → Two-step verification → Set up authenticator**. Enter your current Relay password, scan the QR code or enter the setup key in an authenticator app, then verify a six-digit code. Save the one-time backup codes somewhere separate from your phone. You can replace the codes or turn off verification with your password in Settings. Each replacement invalidates all older backup codes. Social sign-ins use the provider’s own MFA settings.

Run `npm run auth:check` in the project folder to check local settings for each sign-in and repository connection separately. It prints missing variable names and never contacts a provider. Follow the [registration steps](preview.md#sign-in-and-repository-access) before running `npm run auth:configure`. A temporary error loading sign-in methods can now be retried without losing the email address you entered.

## Connect GitHub

The [preview guide](preview.md) describes server credentials, deployment and rollback. The default GitHub App manifest requests read access. [Writing issues](workspaces.md#github-issues-on-the-workboard) requires a separate permission. Relay never pushes code to monitored repositories. A workspace role and a recent GitHub entitlement are both required to read private details.

Sync covers the default branch and up to four additional active release branches per read. It can collect pull requests, issues, milestones, release metadata and workflow evidence. Link organization Projects by number if authorized. Wiki coverage starts with new page events received through an active webhook. Open **Sources** for gaps or stale data.

If private details are hidden after an access check expires, open **Repositories → Confirm my own access on GitHub**. One confirmation renews access to eligible repositories, the picker and branch inspection for up to one hour.

## Sessions and request limits

A verified session takes you straight from **Sign in** or **Create an account** to your workspaces or a validated return destination. A fresh password login can still offer the GitHub account choice. Reset links still open the new password form. Relay removes the reset token from the address bar as soon as it reads the link.

Relay keeps an active account signed in across browser restarts. After 30 days of inactivity the browser session expires. Signing out clears local access in other open tabs. A password reset ends the account’s sessions. If the connection drops, Relay hides private content and retries automatically.

Open **Settings → Signed-in devices** to review recent sign-ins, end a particular session or sign out everywhere. Reviewing active sessions requires a sign-in within the last 15 minutes. Verify your email and enroll an authenticator before creating invitations, changing other members’ access, or connecting and disconnecting repositories.

| Operation | Shared limit per account |
| --- | --- |
| Assistant questions | 10 per minute, one at a time per worker |
| Repository consent and administration checks | 15 per minute |
| Provider requests and history checks | 90 per minute |
| Manual sync requests and runs | 10 per minute each |
| Join links | 10 per hour across all workspaces |

Shared limits use PostgreSQL. HTTP 429 responses include `Retry-After` in seconds. The assistant also honors provider cooldowns. Scheduled syncs and webhooks use their own authentication. See [security controls and release checks](security.md) for hosted form limits, provider constraints, the OWASP checklist and local secret scanning.

## Verify

Use PostgreSQL 16 binaries or set `RELAY_TEST_DATABASE_URL` to a disposable cluster with database creation rights. The test harness creates and drops databases. Keep it separate from the local application and hosted databases. `npm run test:db:required` requires that URL and fails if any PostgreSQL test is skipped or the runner cannot produce a complete test summary.

```sh
npx playwright install chromium
npm run verify
```

Verification runs lint, type checks, automated tests, a production build and browser journeys. CI first runs every PostgreSQL suite serially against its healthy PostgreSQL 16 service and rejects skipped DB tests; the full test suite is also serial to avoid cluster-role setup races. Signed-in CI journeys use isolated test authentication and transport with the real PostgreSQL schema. The separate test build cannot replace the normal build. See [release evidence](evidence/release-checks.md), [architecture](architecture.md) and the [large graph profile](evidence/large-graph-profile.md).

### Team concurrency check

The database suite races 120 distinct accounts for one 100-use invitation and checks the resulting membership, repeat joins, shared chat and revoked access. Run `npm run test:db` on a disposable PostgreSQL instance. The local run used a pool of eight database connections. It tests concurrent admission and authorization. Hosted throughput, response times, Amplify quotas and GitHub rate limits still need a separate staging test with approved traffic limits.

## Release status

Each candidate has a [version and changelog](../CHANGELOG.md). The server reports its package version in the `X-Relay-Version` response header on `/api/health`. Run `npm run release:check -- https://your-host` from the intended revision to compare versions, test the walkthrough directly and from the homepage, and confirm signup, password reset and authenticator availability. The check makes no account changes.

The local Amplify backend has been exercised with three independent accounts. Local GitHub sign-in, repository selection and two reads of a private repository succeeded with the registered apps. Hosted Amplify permissions, hosted GitHub sign-in and access, signed GitHub delivery and rollback remain open. A passing CI run alone does not establish release readiness. Run `npm run release:check -- https://your-host` against the target origin, then complete the [authenticated preview checks](preview.md).
