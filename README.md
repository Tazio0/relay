# Relay

**What changed after we marked it done?**

Relay helps a software team trace a late change through its dependencies and check the evidence for the exact revision it plans to ship. A finished task stays finished. The release still needs current checks.

A solo AWS Amplify Your Ideas project by Tazio Petersen in the workplace-efficiency category. Claude and ChatGPT assisted with development. Gemini also reviewed code. [MIT licence](LICENSE).

## Try Relay in a minute

Open the [Parcelroom preview](https://preview-o5xb--relay-q8jfpo.amplify.app/import?example=parcelroom) or run this branch locally and select **Try without signing in**. This fictional project runs in your browser.

1. The old checks passed before a database column changed. Choose **Simulate passing tests**, then **Simulate sign-off**. Relay evaluates those fictional results against the new commit. No real workflow runs or release approvals are created.
2. Select **View the impact**. Follow the path from Database schema through Orders API to Contract tests and see who owns the review.
3. Try **API change** to narrow the list or **Unmapped file** to see what Relay cannot trace. Return to **Database change** to restart the simulation.

The [empty manifest checker](https://relay-q8jfpo.amplify.app/import) accepts your own project. Neither path creates a workspace or uploads your manifest.

## First sign-in

1. If you have a join link, open it first. Choose **Create an account** and enter your email and a password of 12 to 128 characters, or choose GitHub, Google or LinkedIn when available. You can link another login in **Settings → Sign-in methods**. Only GitHub can connect repositories.
2. Follow the five short chapters, or skip them. Relay remembers either choice with your account. Open **Settings → Replay tutorial** from the workspace list or an individual workspace to see them again.
3. Join the workspace you were invited to or create one. A new workspace starts empty. Owners can invite teammates and set their access in **Members**.
4. After GitHub sign-in the repository picker opens automatically. Allow read access, choose a repository, then select an existing workspace or create one. Connecting requires a verified email and an authenticator enrolled in Relay. GitHub verification alone does not meet this requirement. If prompted, open security settings in the new tab. For a GitHub-only account, use **Send reset link** to create a Relay password, sign in with email, and choose **Set up authenticator** in Settings. Save your backup codes, return to the original tab and choose **Check verification status** if needed. You can also open **Repositories** in a workspace at any time. Run **Sync now** and open **Sources** to review what Relay could read. You can also import a reviewed `.relay.json` file under **Add resources from a manifest**. Check the [manifest format](schemas/relay.manifest.v1.schema.json) or validate a file locally at `/import`. Choose a repository for automatic path matching or use shared workspace resources.
5. In **Impact**, review a detected change or record one yourself. Trace its paths in **Dependency graph**. Review proposed work in **Recovery**, then track tasks and comments in **Workboard**.
6. In **Releases**, select the repository, branch, revision and required checks. Inspect missing evidence and stale results before sign-off. A different branch or revision invalidates the previous human decision.

## Monitor a branch

Open **Repositories → Inspect**. Pick a branch, inspect commits, contributors, issues, requests and pipelines, then save the requirements for that repository. **Overview** lists branch verdicts. In **Releases**, copy the monitored revision into the candidate form. A monitored branch must still pass for the exact candidate before a release can be ready. See [branch monitoring and limitations](docs/branch-monitoring.md).

## Ask about a workspace

Open **AI** in the workspace toolbar, then **Preview shared data**. Try asking “Which checks are stale, and which revision do they cover?” Relay reloads the workspace under your current permissions for each request. The preview shows the current snapshot and values can change before the next read. Sharing is optional and read-only. An assistant cannot update a task, approve a release or change Relay’s readiness verdict.

The summary includes your role, the workspace name, visible repositories, monitored branches, check results, release readiness and work counts. It lists up to eight repositories and eight releases. It leaves out restricted releases, their tasks, member records, comments, files, credentials and invite links. Task, resource and change titles require a separate opt-in. Check the preview before sharing. Names and titles can contain sensitive information even with basic redaction. The receiving provider may retain what it receives.

### Use an existing agent

1. Choose **Connect agent → Set up Codex or Claude Code**. Use a trusted MCP client on the same computer, signed in under your own plan. Relay never asks for your subscription login or browser cookies.
2. Download [the bridge](public/relay-agent.mjs) and select a client. Run the displayed command with Node.js 22 or later from the project where you use your agent. Codex registers the bridge for your profile and Claude Code registers it for that project. It assumes a Unix shell and `$HOME/Downloads`. Adjust the path to where you saved the file and restart the client if necessary. The command registers a local MCP server with that client.
3. Ask the client to call `relay_workspace` with no arguments. Paste the private three-minute code into Relay and choose **Allow agent**. If your browser asks for local network permission, only allow it on a trusted Relay origin.
4. Ask the client to call the tool again. Keep the Relay tab open. The toolbar shows a connected indicator. Open **AI → Disconnect** to stop new reads. Access expires after 15 minutes. Already shared information may remain in client history.

One bridge at a time can use `127.0.0.1:43187`. It accepts the configured browser origin and relays encrypted responses over loopback to the local client. It has no Relay session or database credentials. Closing the client or switching projects may require pairing again. Remove the registration with `codex mcp remove relay` or `claude mcp remove relay -s local` when no longer needed.

### Ask directly using an API key

Choose **Ask with API key**, select OpenAI or Anthropic, enter an API model ID available to your account and paste that provider’s API key. Choose **Ask** to send the question and summary through Relay’s server to the provider. API usage can cost money independently of a chat subscription. Each question stands alone. Relay does not save a conversation or store the key in its database or browser storage. The tab keeps the key in memory for up to 15 minutes. **Disconnect** clears it immediately. Disconnecting cannot recall requests already sent.

## Appearance and language

Use Customize sidebar to pin, reorder or hide pages and choose a starting page per workspace. Ctrl+K opens all pages. Settings offers OLED black, warm off-white (Light) or the system preference, languages, compact spacing and reduced motion. Preferences stay in this browser.

The sign-in pages, tutorial, settings, picker and core workspace controls support English, Afrikaans and Spanish. Some advanced descriptions and errors remain in English. Relay leaves user content and repository names as written.

## Inviting teammates

An owner creates a link in **Members** and chooses the role, expiration and number of uses. Use one admission for a personal invitation. Share the link privately. Anyone with the link can claim an available place. A link never upgrades an existing member.

Removing someone invalidates earlier invitations for that account. For a return visit, create a new link **after** removal. Removing or demoting an owner also revokes their outstanding links. Active tasks return to the unassigned list when the assignee leaves or becomes a viewer. Completed work and comments retain their authors.

An open workspace normally checks for updates about every 15 seconds. The workspace list checks every 30 seconds. Hidden tabs pause until visible again. Database permissions apply as soon as an access change commits, even if another screen still shows an older view.

## Keyboard navigation and notifications

Press **Ctrl+K** or **⌘K** to search commands and repositories. Use the arrow keys and Enter to open a result, or Esc to close. In a workspace, **G** then **I** opens Impact, **N** opens notifications and **?** lists shortcuts. Single-key shortcuts pause in text fields and can be turned off in Settings.

The bell shows up to 50 recent events from the workspace data you can currently see. Its settings let you watch individual repositories and choose changes, failed release checks or repository access updates. Your choices and up to 500 read markers follow your account within each workspace. This is an in-app inbox that updates on refresh. Relay does not send email or push alerts.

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

Running `npm run dev` separately starts only the web server. For sign-in, it needs the backend URL and publishable key in [.env.example](.env.example). Missing configuration is reported on screen. No example account or populated workspace is supplied.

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

Run `npm run auth:check` in the project folder to check local settings for each sign-in and repository connection separately. It prints missing variable names and never contacts a provider. Follow the [registration steps](docs/preview.md#sign-in-and-repository-access) before running `npm run auth:configure`. A temporary error loading sign-in methods can now be retried without losing the email address you entered.

## Connect GitHub

The [preview guide](docs/preview.md) describes server credentials, deployment and rollback. The default GitHub App manifest requests read access. [Writing issues](#github-issues-on-the-workboard) requires a separate permission. Relay never pushes code to monitored repositories. A workspace role and a recent GitHub entitlement are both required to read private details.

Sync covers the default branch and up to four additional active release branches per read. It can collect pull requests, issues, milestones, release metadata and workflow evidence. Link organization Projects by number if authorized. Wiki coverage starts with new page events received through an active webhook. Open **Sources** for gaps or stale data.

If private details are hidden after an access check expires, open **Repositories → Confirm my own access on GitHub**. One confirmation renews access to eligible repositories, the picker and branch inspection for up to one hour.

## Working together

Open **Workboard → Kanban** to create, assign and prioritize team cards. Drag cards between columns or use each card’s menu. Archive finished work to take it off the board. Recovery tasks retain their plan, dependencies and approval rules. Team cards and chat are visible to all workspace members, including viewers. Keep private repository details out of these shared fields.

On completed cards, add **What fixed it?**. Relay uses a small TF-IDF model in your browser to compare your assigned open work with completed cards. Matching words and the original solution appear on the card. Relay learns which approaches you use from words in your own recorded fixes. **Helpful** and **Dismiss** personalize the ranking of similar fixes, including ones you have yet to try. **Reset my feedback** removes your ratings. A new workspace needs similar solved examples before suggestions appear. The model has no external AI dependency and never trains on chat or keystrokes.

**Team chat** supports replies, Enter to send and Shift + Enter for a new line. While open, chat refreshes every 2.5 seconds and the board every 5 seconds. You can load up to 1,000 recent messages. Refreshes pause in hidden tabs.

## Repository tools

A read-only scan runs after connection on the default branch. **Repositories → Inspect → Run diagnostics** refreshes its saved report. The scan checks branch protection, file conventions and recent CI outcomes on the selected revision. Missing conventional files are prompts for review. Only the provider can run CI. Diagnostic results cannot approve a release.

Use the branch selector in **Inspect** to browse another branch independently of the monitored release. **Pipelines** opens the provider’s actual jobs and available steps. Active runs refresh every 30 seconds while visible. **Pushes** lists matching events in recent provider history with actor, branch and revision links. History can be delayed or incomplete. **Commits** lists authors separately.

**Diagrams** automatically maps folders on the chosen branch. A connection manager can enable source inspection to infer classes, members and inheritance from a bounded sample of supported languages. The scanner reads up to 18 files of 96 KB each per selection. It does not execute code. Choose a narrower folder for large repositories. The project tree is limited to 3,500 files per selection. Component diagrams use visible workspace dependencies. Job diagrams use the reported step order when available. Download SVG, PNG or editable PlantUML directly from the browser.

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

Shared limits use PostgreSQL. HTTP 429 responses include `Retry-After` in seconds. The assistant also honors provider cooldowns. Scheduled syncs and webhooks use their own authentication. See [security controls and release checks](docs/security.md) for hosted form limits, provider constraints, the OWASP checklist and local secret scanning.

## Verify

Use PostgreSQL 16 binaries or set `RELAY_TEST_DATABASE_URL` to a disposable cluster with database creation rights. The test harness creates and drops databases. Keep it separate from the local application and hosted databases.

```sh
npx playwright install chromium
npm run verify
```

Verification runs lint, type checks, automated tests, a production build and browser journeys. Signed-in CI journeys use isolated test authentication and transport with the real PostgreSQL schema. The separate test build cannot replace the normal build. See [release evidence](docs/evidence/release-checks.md), [architecture](docs/architecture.md) and the [large graph profile](docs/evidence/large-graph-profile.md).

## Release status

Each candidate has a [version and changelog](CHANGELOG.md). The server reports its package version in the `X-Relay-Version` response header on `/api/health`. Run `npm run release:check -- https://your-host` from the intended revision to compare versions, test the walkthrough directly and from the homepage, and confirm signup, password reset and authenticator availability. The check makes no account changes.

The local Amplify backend has been exercised with three independent accounts. Local GitHub sign-in, repository selection and two reads of a private repository succeeded with the registered apps. Hosted Amplify permissions, hosted GitHub sign-in and access, signed GitHub delivery and rollback remain open. A passing CI run alone does not establish release readiness. Run `npm run release:check -- https://your-host` against the target origin, then complete the [authenticated preview checks](docs/preview.md).

## Competition materials

Start with the [submission checklist](submission/checklist.md), [article](submission/article.md) and [The Green Check](submission/the-green-check.md). Run `npm run submission:prepare` for an offline draft check. On Linux with the verification prerequisites, `npm run submission:record` records the signed-in story with simulated provider events in an isolated test workspace. The WebM stays under `test-results/film/`. Run `npm run submission:check` to check public links and outstanding reviews before entry. None of these commands publishes anything.

### GitHub Issues on the Workboard

Select a GitHub repository and open **Workboard → GitHub Issues**. The board reads GitHub directly, with up to 50 entries per page before filtering pull requests. It refreshes once a minute while visible. Team cards and release tasks stay separate. A closed issue does not override release requirements.

Owners and leads can create issues and confirm moves using their own GitHub access. For writes, an administrator must grant the GitHub App **Issues → Read and write**, approve the updated installation and reconnect access. Relay requests read access by default. Moving to Done closes the issue. Other columns reopen it and use the labels relay:doing and relay:review. GitHub needs to allow the user to edit labels. Relay checks the latest timestamp and lane before writing. Concurrent changes during the GitHub request can still conflict. Check GitHub before retrying an unconfirmed creation.

**Optional automation** runs in the connected repository while Relay is closed.

1. Review [relay-issues.yml](public/relay-issues.yml) and install it as .github/workflows/relay-issues.yml on the repository's default branch. Enable Actions and Issues. The workflow uses the repository token and needs Issues write access. No personal token is needed.
2. Set the repository Actions variable RELAY_CI to the unique workflow name of a trusted CI pipeline that covers all required checks. It should run on branch pushes, pull requests and pushes to the default branch. Run Relay Issues manually once to prepare labels.
3. Write Relay #42 in the commit message to mark an issue in progress and in the same-repository PR body to mark it in review. Use this explicit syntax instead of GitHub's built-in closing keywords to wait for CI. The PR must merge into the default branch and its merge SHA must be the current tip when CI passes. If changes are batched or superseded, check the issue manually. Fork workflows are ignored.
4. A failed or timed-out default-branch run creates one tracked incident per workflow and attempts to assign the triggering account if it has write access. Success closes the incident. Another failure reopens it. Relay does not guess which unrelated product issues have regressed. Keep the relay:ci label and marker for deduplication. Add relay:manual to exclude an issue from automation. Disable Relay Issues to stop automatic writes.
