# Architecture

Relay uses Next.js App Router, AWS Amplify authentication, PostgreSQL and the Data API. The browser can check a manifest locally. Shared workspace data requires an authenticated session. The first sign-in opens a tutorial whose completion or dismissal is stored per account under row-level security. Opening it again from Settings leaves that decision intact.

```mermaid
flowchart TD
  G[Read-only GitHub App] --> H[Signed webhook or authorized sync]
  H --> P[(PostgreSQL)]
  B[Browser] --> A[Amplify authentication]
  A --> D[Data API]
  D --> P
  D --> W[Scoped workspace]
  W --> I[Impact and recovery]
  I --> R[Release checks]
```

## Boundaries

- `src/engine`: deterministic graph traversal, independent of the UI, database and network.
- `src/domain`: impact, manifest, readiness, recovery and handoff rules.
- `src/integrations/github`: read-only provider adapters, event normalization and synchronization; verified against fixtures, not a live provider.
- `src/server`: trusted provider handlers and database calls. `serviceDb.ts` defines the small injectable database contract; `dataApi.ts` constructs the AWS-backed client.
- `src/live`: user-level data access, snapshot derivation and polling.
- `src/features`, `src/app`: the workspace screens and Next.js routes.
- `migrations`: PostgreSQL tables, row policies and narrow functions. Local emulation is not proof of the deployed Data API's authorization behavior.

The browser must not import trusted server or provider integration code. A read-only GitHub App is intended to ingest data only from authorized repositories. Provider entitlement and workspace scope both matter when private repository data is visible.

## Browser and session security

Relay renders each page with a new script nonce. Keep HTML and API responses out of shared caches and preserve the Content Security Policy header. The browser and server accept an HTTPS origin for `AMPLIFY_BACKEND_URL`, with HTTP allowed on loopback for local development. Use the origin alone without a path, credentials, query or fragment.

Relay checks the Amplify cookie session against the SDK user before displaying a workspace or sharing an assistant summary. Cross-tab sign-out and password reset notifications contain only the event name. Sign-in, linking and recovery callbacks carry only supported Relay destinations, workspace IDs and navigation sections. Invitation tokens stay in the joining browser.

## Readiness and change scope

Edges run from prerequisite to dependent. Impact distinguishes confirmed from inferred paths. Affected means needs checking, not confirmed broken. Incomplete traversal or data caps cannot be interpreted as no impact.

Release evidence must match the candidate revision, repository, ref and policy; the latest attempt decides. Human sign-off is tied to prerequisite evidence. The takeover adds a conservative freshness rule: checks begun before or at the most recent relevant recorded change cannot establish readiness. The release scope includes shared and upstream resources, uses all loaded change records rather than the 14-day UI window, and retains static truncation warnings across polls. Change events retain their provider ref; events on a configured release repository are scoped to that candidate branch or tag, while events with unknown refs remain relevant conservatively. Recovery analysis, plan freshness, alternatives and handoff changes are derived from the selected release's relevant events. Relevant changes first recorded after the release is created also require coverage by an approved current plan or an attributed immutable lead review with a reason. A review does not waive fresh verification evidence. Analysis identity includes the exact change events, so a new event on an already-known root invalidates an old plan.

## Integration limits and configuration

GitHub ingest writes normalized change facts. Trusted workflow-run ingestion also calls a service-only database function to associate matching results with release gates. Repository identity, workflow ID, branch, exact candidate SHA and policy are required. Pending-to-completed updates and late or duplicate events are tested. Other check sources are recorded as activity but do not establish workflow gate evidence. The emulated browser suite invokes the evidence-recording database function; it is not proof of real provider delivery.

Interactive synchronization is limited to the authenticated user's authorized repository and permitted workspace roles. The scheduler uses a separate server-only credential. The workspace requests a bounded catch-up on entry for up to three stale active repositories; manual Sync remains available. These controls have not been exercised with deployed provider credentials.

See `.env.example` for configuration names. The backend URL and publishable key are browser-safe configuration; GitHub App credentials, state-signing and sync secrets are server-only. Keep real values out of Git. The emulated backend build is test-only; never set `RELAY_E2E_FAKE_BACKEND` in a deployment.

The official local Amplify runtime has passed account, workspace and invitation checks. Hosted authentication, deployed authorization, live GitHub delivery and rollback still require verification. The repository must remain private pending release review and approval.

## Branch evidence

The [branch inspector](branch-monitoring.md) uses the existing OAuth grants. `src/server/inspect.ts` resolves the authorized repository. `src/server/branchEvidence.ts` reads and normalizes provider evidence, and `src/domain/branch.ts` evaluates the report using an explicit clock. The PostgreSQL migration `20261215163000_branch_monitors.sql` adds one row per monitored repository and service-only functions for authorized access and version-checked writes. A trigger invalidates the observation on repository changes. A missing, incomplete, expired or incompatible observation for a configured monitor blocks release readiness. Unmonitored releases retain their configured workflow and human gates.

## Changes to the shared workspace

A scoped graph import runs in one PostgreSQL transaction. The application can distinguish workspace resources from repository resources when resolving a pushed path. A content-inspected `.relay.json` is persisted by a repeatable service-role operation: it adds missing manifest resources and proposed inferred links, but does not update existing resource records, overwrite reviewed or rejected links, or delete graph data. A failed graph save is reported as limited manifest coverage. The snapshot version includes the visible graph, release inputs and access state. A request begun before a newer refresh cannot restore a removed member's cached workspace.

Human decisions are bound to a release candidate version. PostgreSQL advances that version when any release repository or ref changes. The evaluator checks fresh workflow evidence and treats activity such as a check run separately from a change to review. The 14-day Impact display is narrower than release history. Hidden upstream inputs or tasks make release status restricted. A unique partial index limits a release to one approved recovery plan.

The server derives additional branch reads from active releases. Catch-up includes up to four additional branch heads plus the default and does not change the selected candidate. Project links are limited to three per installation and only matching repository items are retained. Read [preview and rollback](preview.md) before configuring a hosted environment.
