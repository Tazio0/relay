# Relay

**What changed after we marked it done?**

A release can have five finished tasks and zero current checks. Relay follows a late change through the dependency graph, shows what needs another look and keeps the release waiting until the evidence matches the candidate.

![Parcelroom showing the path from the changed database schema through the Orders API and contract tests to Release v1.0](docs/evidence/parcelroom.webp)

*The fictional Parcelroom sample in a local production build. Orange shows the selected path. The dashed link to API documentation is inferred.*

A solo AWS Amplify Your Ideas project by Tazio Petersen, in the workplace-efficiency category. Claude and ChatGPT assisted with development. [MIT licence](LICENSE).

## Try the sample

Use Node.js 24 and npm. From an authorized checkout of the development branch, run the following commands.

```sh
git switch relay/takeover
npm ci
npm run dev
```

Open [the demo](http://localhost:3000/demo). It runs in the browser without a login or GitHub connection.

1. Select **Apply sample migration**. The task count stays at 5/5. The checks drop from 3/3 to 0/3 because the earlier passes apply to another revision.
2. Select **Trace the impact** and click **Release v1.0**. Inspect the path, the inferred documentation link and the excluded brand assets.
3. In **Recovery**, keep the migration and the public contract. Approve the mapping plan and mark each task done. The release still needs verification.
4. Select **Load sample fix**. Inspect **Not counted** on an earlier success. Record passing runs for the contract suite and checkout smoke check. **Sign off as Alice** restores 3/3 for this revision.
5. Copy the release handoff or reset the sample to try another path.

## Connect a workspace

The signed-in path requires an Amplify backend and a configured GitHub App. Follow the [preview guide](docs/preview.md). Missing configuration is reported on screen. The demo stays separate from workspace data.

- A connection manager chooses a repository through the read-only GitHub App. Under **Repositories**, run **Sync now** and open **Sources** for the coverage and omissions. Link organisation Projects by number if the installation has read permission.
- Import a [manifest](examples/web-app.relay.json) against the connected repository to match paths on future changes. Use workspace scope for shared resources. A failed import rolls back the graph.
- Configure a release with the repository, branch, commit and required checks. The reader checks the default branch and up to four additional active release branches per sync. It also supports pull requests, issues, milestones, release metadata and workflow evidence. Wiki coverage begins with new page events after connection.
- People review suggested links, approve plans and finish tasks. A change to any candidate branch or revision invalidates the previous human decision. Missing permissions, incomplete inputs and older evidence cannot establish readiness. No code is pushed to monitored repositories.

## Verify the build

The full suite uses a disposable PostgreSQL 16 cluster and Chromium. Install PostgreSQL server binaries or set `RELAY_TEST_DATABASE_URL` to a disposable test cluster with database creation rights. The harness creates and drops databases. Keep this separate from hosted data.

```sh
npx playwright install chromium
npm run verify
```

This runs lint, TypeScript, automated tests, the production build, public browser journeys and a separate signed-in build and browser suite with emulated auth and transport. With a server running, `npm run demo:check` repeats the public story in clean browser sessions. See [evidence and limits](docs/evidence/release-checks.md), [architecture](docs/architecture.md) and the [large graph profile](docs/evidence/large-graph-profile.md).

## Release status

The deployment package has been tested locally. Hosted Amplify authentication, Data API permissions and real GitHub App deliveries still need preview verification. The repository remains private pending review.

The [submission checklist](submission/checklist.md) links the [article](submission/article.md), [cost assumptions](submission/costs.md), [recording script](submission/demo-script.md) and [video description](submission/video-description.md). Run `npm run submission:check` to identify missing public links and outstanding human checks. It exits with a nonzero status while publication is incomplete.
