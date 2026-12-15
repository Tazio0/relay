# Release checks

The candidate is on the private `relay/takeover` branch. No hosted environment has been signed off.

## Phase 1 verification on 15 December 2026

The baseline was `035fc92` on `relay/takeover`. The production build, lint, TypeScript, 423 Node tests, 84 public browser checks and 23 isolated signed-in browser checks passed before implementation.

| Check | Result |
| --- | --- |
| Final verification | `npm run verify` passed all seven stages. Lint, TypeScript, 436 Node tests with no skips, the production build, 84 production browser tests, the isolated test build and 25 signed-in browser tests passed. Browser coverage includes a cross-page search and saving, reloading and invalidating branch evidence. |
| Local backend | Gen 3 with Docker, no AWS account credentials. Applied migration 17 to the local stack. The other checkout's data was left alone. |
| Browser against local Amplify | Registration, skipping the tutorial, workspace creation, reload, sign-out, denial after sign-out, sign-in back to the requested workspace and the 360 px width check passed. The server session guard accepted the authenticated session and returned 401 after sign-out. |
| Private GitHub read | The laptop's GitHub CLI session read the private Relay project. The inspector returned branches, commits, contributors, request and issue lists, and workflow runs. Branch evidence for `relay/takeover` at `035fc92` persisted and reloaded in an isolated database. The request and issue lists were empty. |
| Public GitLab read | Anonymous GitLab API calls read `gitlab-org/gitlab-shell`, including merge requests and pipelines. Branch evidence for `main` at `32cf0e3` persisted and reloaded. Boards and wiki returned HTTP 401 and 403 respectively. |
| Database | The live-read probes used disposable connection rows and emulated users. Tests checked two concurrent writes, refresh failure, change invalidation, disconnect during a read, membership scope, private entitlement expiration, and denial of client-side attestation. |
| Dependency audit | npm reported zero vulnerabilities on the existing lockfile. No dependency change was needed. |

The live probes exercised the real repository reader with separate transports. They did not register an OAuth client, install a GitHub App, or exercise a production session. Approval, conflict and review thread cases used test responses. Local verification cannot establish hosted configuration, email delivery, private GitLab access, OAuth redirects, account linking, revocation at the providers, GitHub webhook delivery or production rollback.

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
