# Verification on 13 December 2026

[Application revision ca73b0d](https://github.com/Tazio0/relay/commit/ca73b0d72a3ee6ebd46a1cd61e6614e62d7be4d0) · [GitHub Actions run](https://github.com/Tazio0/relay/actions/runs/49124346235) · [Earlier local Amplify evidence](laptop-verification.md)

The following results were measured locally using Node 24, PostgreSQL 16 and Chromium. GitHub Actions records its own result at the link above.

| Check | Observed result |
| --- | --- |
| Lint and TypeScript | Passed |
| Node tests | 404 passed, 0 failed, 0 skipped |
| Database | All 13 migrations applied to disposable PostgreSQL with emulated auth roles |
| Next.js production build | Passed |
| Public journeys | 141 passed at mobile, tablet and desktop sizes, including automated accessibility checks |
| Signed-in browser build | Passed with the test-only auth and transport bridge |
| Workspace journeys | 10 passed, including concurrent edits, comment retention, access removal, project linking, plan replacement and switching branches at one SHA |
| Amplify packaging | Clean install and pinned adapter build produced a deployment manifest, static assets and compute output |
| Local package smoke test | Standalone Next server with separately packaged static assets available locally passed the mobile pages and desktop demo. Running the server alone omitted the scripts. Hosted routing and middleware remain unverified. |
| Recording | Silent browser capture from the local production sample, 1536 × 864, 163.84 seconds. Final voice and playback remain pending. |

## What the tests demonstrate

The [integration test](../../tests/db/integration.test.ts) sends signed fixture payloads through the webhook handler and database. A mapped push reaches the graph. A matching workflow and authorized review restore readiness. A later failure blocks it. The same suite checks a stale request after a branch change and a hidden upstream repository. The [browser story](../../e2e-live/story.spec.ts) uses real PostgreSQL and the production workspace screens with simulated authentication and transport.

The [GitHub reader tests](../../tests/github/sync.test.ts) use recorded shapes and synthetic responses for branch heads, pull requests, checks, issues, milestones, releases, project filtering and limited sources. No real repository was installed into Relay in this run. Reading the Relay source and checking GitHub Actions through the development account do not exercise the app's own credentials.

## What remains

The real SDK check reports missing preview settings and exits before sign-in. No cloud identity, authenticated Amplify Data API call, public URL, real GitHub App installation, provider delivery, live cost or production rollback is established by these tests. See the [preview checklist](../preview.md). The [original laptop run](laptop-verification.md) only covered the first nine migrations on the official local backend.

![Selected migration path in the Parcelroom sample](parcelroom.webp)
