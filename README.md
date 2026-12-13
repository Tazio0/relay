# Relay

**What changed after we marked it done?**

Relay helps a software team trace a late change through its dependencies and check the evidence for the exact revision it plans to ship. A finished task stays finished. The release still needs current checks.

A solo AWS Amplify Your Ideas project by Tazio Petersen in the workplace-efficiency category. Claude and ChatGPT assisted with development. [MIT licence](LICENSE).

## First sign-in

1. Create an account or sign in with your email and password. If a teammate sent a join link, open that link first.
2. Follow the five short chapters, or skip them. Relay remembers either choice with your account. Open **Settings → Replay tutorial** from the workspace list or an individual workspace to see them again.
3. Join the workspace you were invited to or create one. A new workspace starts empty. Owners can invite teammates and set their access in **Members**.
4. Open **Repositories**. Choose an authorized GitHub repository, then run **Sync now** and open **Sources** to review what Relay could read. You can also import a reviewed `.relay.json` file under **Add resources from a manifest**. Check the [manifest format](schemas/relay.manifest.v1.schema.json) or validate a file locally at `/import`. Choose a repository for automatic path matching or use shared workspace resources.
5. In **Impact**, review a detected change or record one yourself. Trace its paths in **Dependency graph**. Review proposed work in **Recovery**, then track tasks and comments in **Workboard**.
6. In **Releases**, select the repository, branch, revision and required checks. Inspect missing evidence and stale results before sign-off. A different branch or revision invalidates the previous human decision.

## Run locally

Use Node.js 24, npm, the AWS CLI with Amplify Gen 3 support and a running container engine. From the repository root on Linux or macOS, run the following commands.

```sh
npm ci
npm run local
```

On Windows use `aws amplifygen3 local run` directly. Open the frontend address printed by the CLI. If migrations are pending, apply them to the local backend with `aws amplifygen3 local migration apply`. The local Amplify service supplies authentication, PostgreSQL and the Data API. Keep generated local configuration out of Git. The Linux launcher isolates npm from the AWS CLI's bundled shared libraries.

Running `npm run dev` separately starts only the web server. For sign-in, it needs the backend URL and publishable key in [.env.example](.env.example). Missing configuration is reported on screen. No example account or populated workspace is supplied.

## Connect GitHub

The [preview guide](docs/preview.md) describes server credentials, deployment and rollback. The GitHub App only requests read access. Relay never pushes code to monitored repositories. A workspace role and a recent GitHub entitlement are both required to read private details.

Sync covers the default branch and up to four additional active release branches per read. It can collect pull requests, issues, milestones, release metadata and workflow evidence. Link organization Projects by number if authorized. Wiki coverage starts with new page events after connection. Open **Sources** for gaps or stale data.

## Verify

Use PostgreSQL 16 binaries or set `RELAY_TEST_DATABASE_URL` to a disposable cluster with database creation rights. The test harness creates and drops databases. Keep it separate from the local application and hosted databases.

```sh
npx playwright install chromium
npm run verify
```

Verification runs lint, type checks, automated tests, a production build and browser journeys. Signed-in CI journeys use isolated test authentication and transport with the real PostgreSQL schema. The separate test build cannot replace the normal build. See [release evidence](docs/evidence/release-checks.md), [architecture](docs/architecture.md) and the [large graph profile](docs/evidence/large-graph-profile.md).

## Release status

The official local Amplify backend has been exercised with two accounts. Hosted Amplify permissions, the GitHub App installation, signed provider delivery and rollback remain open. A passing CI run alone does not establish release readiness. Run `npm run release:check -- https://your-host` against the target origin, then complete the [authenticated preview checks](docs/preview.md).

The [submission checklist](submission/checklist.md) tracks the separate competition requirements. Run `npm run submission:check` to identify missing links and outstanding reviews.
