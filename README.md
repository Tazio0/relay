# Relay

**Completion doesn't mean consistency.**

Relay helps software teams discover which completed work needs checking again after a change, why it matters, who can help, and what evidence a release needs before it is ready again.

A solo project by Tazio Petersen for AWS Amplify Your Ideas, in the workplace-efficiency category. AI coding assistance was used during development (Claude and ChatGPT). This repository is a development build, not a deployed production service.

## Try the sample

Use Node.js 24 (the CI target) and npm. The application supports Node.js 22.18 or newer.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000/demo`. Parcelroom is a fictional workspace, explicitly labelled as a sample. No account or GitHub connection is required for this walkthrough.

1. Start with a completed workboard and a ready release.
2. Apply the sample database migration. Follow the downstream paths in Impact and the Dependency graph.
3. Compare recovery strategies, approve a plan and complete its tasks.
4. Load the sample fix and record fresh checks and sign-off. Finishing tasks alone does not prove release readiness.

## How it works

- A directed graph records dependencies between resources. Confirmed links and inferred links are distinguished; neither is proof of a defect.
- The deterministic impact engine follows paths from changed resources to dependents, with a bounded traversal and an explicit incomplete state.
- Recovery strategies produce ordered tasks for human approval. Relay does not automatically change an external repository.
- Readiness uses evidence for the exact release candidate and policy. A relevant recorded change can make older proof insufficient even if the candidate has not moved. Missing or truncated inputs cannot establish readiness.
- The signed-in application is designed for shared workspaces, scoped roles and read-only GitHub App integration. It does not substitute sample data if configuration is missing.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run verify
```

The database and emulated browser tests need a disposable PostgreSQL server (16 is the tested target) or `RELAY_TEST_DATABASE_URL` pointing to a test PostgreSQL cluster, not a production database. The harness creates and drops test databases. Browser runs exercise production builds, including a separately built test-only emulated backend.

See [architecture](docs/architecture.md), the [takeover verification record](docs/evidence/takeover-2026-12-12.md), and the [large-graph profile](docs/evidence/large-graph-profile.md). The [laptop verification record](docs/evidence/laptop-verification.md) distinguishes local and emulated verification from cloud deployment.

## Deployment status

Amplify configuration, database migrations and GitHub App adapters are present, but the production integration is not yet verified. Do not treat `/demo` as evidence of a real GitHub connection. GitHub Actions workflow results can establish a required provider gate only when the authorized repository, workflow ID, candidate revision, ref and policy match. The UI requests bounded catch-up for stale repositories on entry. Real Data API authorization, actual GitHub App delivery, and cloud deployment still require verification. Configure credentials outside Git using the names in `.env.example`; never commit secrets. A real preview, live integration tests and explicit approval are required before production deployment or public release.

MIT licensed; see [LICENSE](LICENSE).
