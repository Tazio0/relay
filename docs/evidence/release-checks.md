# Release checks

## Relay 1.0.1 on 27 December 2026

The hosted 1.0.0 check reached the GitHub repository list after a fresh sign-in. Both connection paths stopped at the account security requirement before import. The patch moves setup ahead of those actions and retains server enforcement.

For 1.0.1, the local run with isolated PostgreSQL 16 and test concurrency set to two passed all 506 tests without skips. The provider and authenticator browser suites passed across runs with simulated authentication. The picker test checked that the selected repository was retained when verification status changed. Hosted enrollment, repository import, sync and branch monitoring still require a verified account.

## Relay 1.0.0 on 26 December 2026

From `main` at `1406a30`, run `npm run release:check -- https://relay-q8jfpo.amplify.app` to repeat the signed-out checks. All 18 passed. The host reported version 1.0.0 and configured Amplify and GitHub access. The version header alone cannot identify the deployed commit. A separate health request reported scheduled sync disabled.

At 360 and 1440 pixels, the homepage opened the signup form with an enabled GitHub button. Neither viewport showed horizontal overflow or browser exceptions. The service advertised email signup, password reset and authenticator enrollment.

The next [preview checks](../preview.md) require authenticated sessions. Verify the GitHub callback, repository reads, roles and revocation before signing off. This run did not exercise signed webhook delivery or rollback.

Locally, `npm test` passed 412 tests with 12 skipped and zero failures. The offline submission check passed with 11 review items open and the video URL pending.

## Phase 6 checks on 16 December 2026

Starting revision `0f28492`. Anonymous API reads and a separate read-only GitHub connection supplied the evidence below. No test changes were pushed to the monitored repositories.

| Check | Observation |
| --- | --- |
| [Portfolio](https://github.com/Tazio0/portfolio) at `4503e3f57d12` | Three successful check runs and one successful workflow result. No blocking issues or review gaps under the default branch policy. |
| Real revision change | Replayed [run 47396140814](https://github.com/Tazio0/portfolio/actions/runs/47396140814) on `a0263c5e1b73`, then selected `4503e3f57d12` with only that old evidence. The workflow gate became stale. [Run 48799307867](https://github.com/Tazio0/portfolio/actions/runs/48799307867) restored it. |
| Dependency mapping | The real change touched `index.html` and `public/index.html`. A temporary reviewed manifest linked the entry to the browser tests and the public copy to the workflow’s distribution comparison. Both the test suite and workflow came up for review. |
| Candidate control | The GitHub branch check returned Ready for the observed commit and Unknown for a different candidate in memory. |
| Session isolation | Independent browser contexts exercised task updates, stale edits, role changes and removal. A separate Node MCP process paired to the isolated workspace, saw a new release and lost access after disconnect and cross-tab sign-out. |
| Screen recording | The first recording had an 800-pixel capture in a 1440-pixel frame. Disabling trace capture for the recording command produced full-width 1440 × 900 footage. |

Use [the public branch checks](../development.md#check-a-public-branch) to sample current provider state. Results can change as branches advance. The portfolio workflow gate and dependency manifest were supplied to the domain code for this replay. There was no private installation, signed delivery, cloud deployment or chargeable model call. The local browser and MCP checks used test authentication and PostgreSQL 16.

The full verification workflow for [954d645](https://github.com/Tazio0/relay/actions/runs/49869366588) passed on GitHub with 462 automated tests, 84 public browser checks and 35 signed-in browser checks. The recording exposed an owner label wrapping mid-word. The follow-up story test checks that “Unassigned” and “2 steps” remain legible on one line in the desktop table.

## Phase 4 access and session checks on 15 December 2026

Starting revision `1c95de8`. The changes cover permissions, sign-out, assistant sharing and [request limits](../development.md#sessions-and-request-limits).

| Scenario | Expected result | Repeatable check |
| --- | --- | --- |
| Two tabs share a login | Signing out closes both workspaces, expires five provider cookies and ends active MCP reads | `npm run test:local`, `npm run test:agent`, `e2e-live/session.spec.ts` |
| Private repository access expires | The next question stops before the provider receives it. Reopening the assistant shows no private repository or saved key | `tests/db/monitors.test.ts`, `e2e-live/session.spec.ts` |
| Two owners edit the same membership version | One change commits. The other returns a stale version error without overwriting the first | `tests/db/collaboration.test.ts` |
| Login or reset fails | The reset token leaves the address bar and the page uses a local message instead of provider diagnostics | `e2e-live/session.spec.ts` |
| Provider consent ends or the client ID changes | Old credentials cannot be reused. Failed callbacks clear both the state and grant cookies | `tests/server/providerPicker.test.ts` |
| A second AI question overlaps the first or hits a provider cooldown | The worker returns HTTP 429 with a retry delay. Another account can still ask a question | `tests/server/assistant.test.ts`, `tests/server/limits.test.ts` |

The full local verification run passed lint, TypeScript, both builds, 454 automated tests with none skipped, 84 public browser checks and 32 signed-in browser checks. The signed-in build uses emulated authentication and PostgreSQL 16. All three independent checks against the running local Amplify stack passed, including the three-account collaboration test and the MCP process test.

GitHub grant exchanges and AI responses in these checks use fixtures. No provider registration, model billing or hosted AWS services are required. Confirm the production origin, live OAuth redirects, hosted session behaviour and any cross-worker limits on the eventual preview.

## Workspace assistant and mobile controls on 15 December 2026

Starting revision `e299f81`. Read-only AI assistance is opt-in per developer and workspace. The [setup instructions](../assistant.md#ask-about-a-workspace) cover sharing, provider costs, expiry and revocation.

- Local verification passed lint, TypeScript, both builds, 447 tests, 84 public browser checks and 27 signed-in browser checks against an emulated backend with PostgreSQL 16. A restricted collaborator saw no private repository, restricted release or associated tasks in the assistant summary.
- A subsequent fix keeps the API key deadline anchored to first entry. Lint, type checking, a new signed-in build and all three assistant browser tests passed, including the extra clock-based expiry test.
- The real local Amplify stack passed account and session checks after the builds. `npm run test:agent` paired a Chromium session with a local MCP process, read a new release on the next call and verified disconnection.
- With isolated CLI profiles, Codex registered the downloaded bridge, requested a pairing code, read the paired workspace through the MCP tool and lost access on disconnect. Claude Code registered the bridge and reported a connected server. Its model and tool invocation were not tested.
- OpenAI and Anthropic request handling used synthetic provider responses. No live AI inference, subscription entitlement, third-party retention policy or hosted AWS deployment was verified.

## Phase 3 interface refinement on 15 December 2026

Starting revision: `c74d3f9`. Refined tutorial navigation and visited-chapter tracking, theme previews and selection, branch-readiness presentation, compact spacing and responsive controls. No backend or dependency changes.

- Lint, TypeScript and the production build passed. The separate signed-in test build also passed.
- 30 focused public accessibility, overflow and language preference browser checks passed at 360, 768 and 1440 pixels.
- Eight signed-in browser checks passed, covering branch evidence, repository search, appearance persistence, the tutorial, navigation focus, and invitation return. The test harness used a disposable PostgreSQL 16 Docker container after the first invocation could not locate host PostgreSQL binaries.
- This is a focused regression run against the emulated backend, not a repeat of the full Phase 2 suite or a hosted verification. Final manual visual review remains open.

## Phase 2 collaboration verification on 15 December 2026

The starting revision was `dc3c14a`. The original 436 Node tests passed. A new PostgreSQL regression test then showed that a removed member could still use earlier links. The first browser run also exposed a second invitation being ignored when the join form was already open.

| Check | Result |
| --- | --- |
| Local regression run | Lint, TypeScript, 443 Node tests with zero skips, both builds, 84 public browser tests and 25 signed-in browser tests passed. The first signed-in run exposed an invalid fixture that assigned work before its owner joined. After correcting the order, the complete signed-in suite passed against the same build. |
| Local Amplify Gen 3 | Applied migration 18 to this checkout. Three isolated Chromium sessions used local email registration, the Data API and the ordinary interface. The run used a test manifest and no SQL seed. |
| Invitations | A signed-out user completed registration and joined. The owner saw usage change on the next poll. After removal, the old link failed and a fresh one-use viewer link worked in the same tab. The used link disappeared from the copy control. A third account could neither open the workspace nor redeem a revoked link. |
| Collaboration | Created a release, recorded a change, approved a recovery plan and assigned work. A contributor and owner exchanged comments and saw task progress without clicking Refresh. An unsent comment survived another person's post. Demotion removed editing controls and removal cleared the open workspace. |
| PostgreSQL 16 | Checked last-use contention, retry safety, concurrent owner removals, stale confirmations, invitation cutoffs, former-owner links, and assignment history. The data access suite also verified that the latest 500 comments are shown in chronological order. |

Reproduce the three-user run with `npm run test:collaboration -- http://localhost:3150` against an isolated local stack. The local run leaves synthetic users and workspaces there. No invitation was sent externally. The hosted backend and provider OAuth flows still need their own verification.

## Phase 1 verification on 15 December 2026

The baseline was `035fc92` on `relay/takeover`. The production build, lint, TypeScript, 423 Node tests, 84 public browser checks and 23 isolated signed-in browser checks passed before implementation.

| Check | Result |
| --- | --- |
| Final verification | `npm run verify` passed all seven stages. Lint, TypeScript, 436 Node tests with no skips, the production build, 84 production browser tests, the isolated test build and 25 signed-in browser tests passed. Browser coverage includes a cross-page search and saving, reloading and invalidating branch evidence. |
| Local backend | Gen 3 with Docker, no AWS account credentials. Applied migration 17 to the local stack. The other checkout's data was left alone. |
| Browser against local Amplify | Registration, skipping the tutorial, workspace creation, reload, sign-out, denial after sign-out, sign-in back to the requested workspace and the 360 px width check passed. The server session guard accepted the authenticated session and returned 401 after sign-out. |
| Private GitHub read | The laptop's GitHub CLI session read the private Relay project. The inspector returned branches, commits, contributors, request and issue lists, and workflow runs. Branch evidence for `relay/takeover` at `035fc92` persisted and reloaded in an isolated database. The request and issue lists were empty. |
| Database | The live-read probes used disposable connection rows and emulated users. Tests checked two concurrent writes, refresh failure, change invalidation, disconnect during a read, membership scope, private entitlement expiration, and denial of client-side attestation. |
| Dependency audit | npm reported zero vulnerabilities on the existing lockfile. No dependency change was needed. |

The live probes exercised the real repository reader with separate transports. They did not register an OAuth client, install a GitHub App, or exercise a production session. Approval, conflict and review thread cases used test responses. Local verification cannot establish hosted configuration, email delivery, OAuth redirects, account linking, revocation at GitHub, GitHub webhook delivery or production rollback.

## Earlier local verification

| Check | Result |
| --- | --- |
| Official Amplify Gen 3 local runtime | All 14 migrations applied. The local Data API and authentication service accepted browser requests. |
| Two separate accounts | Registration, first-login tutorial, empty workspace, creation, replay from Settings, manifest import, manual change and an invitation accepted by the second account all passed. |
| Fresh browser | The returning account signed in without seeing the initial tutorial again. |
| Automated verification | Lint, TypeScript, 407 Node tests, production build, 81 public browser tests and 13 signed-in browser tests passed. |
| Access control | PostgreSQL tests cover account-specific tutorial decisions, restricted data, stale edits and revocation. Signed-in CI browser tests use isolated test transport and authentication. |
| GitHub integration | Automated checks cover signed test events, duplicate delivery, read permissions and revision matching. The local runtime has no GitHub App credentials. |

The local browser checks used separate accounts solely for verification. No account, organization, workspace, invitation or result ships with the application. Test fixtures live outside the runtime source tree. The normal build rejects the emulated backend flag.

## Still required

Follow the [preview guide](../preview.md). Check hosted sign-in, email reset, the Data API under different roles, external installation, a genuine signed webhook, workflow evidence for a pinned revision, repository access revocation and rollback. Check the public origin from a new browser after promotion. Keep account identifiers, keys, invite links and provider payloads out of evidence.
