# Architecture

Relay is a Next.js App Router application. The public demo operates on a local sample state machine; the signed-in workspace uses the Amplify-compatible data layer. The two modes share domain rules, not data.

```text
GitHub App → authenticated webhook / bounded sync → normalized facts → PostgreSQL
                                                                   ↓
Browser → Amplify authentication → Data API → scoped workspace snapshot
                                               ↓
                         impact graph → recovery → release readiness
```

## Boundaries

- `src/engine`: deterministic graph traversal, independent of the UI, database and network.
- `src/domain`: impact, manifest, readiness, recovery and handoff rules.
- `src/demo`: fictional Parcelroom scenario, reducer and local storage.
- `src/integrations/github`: read-only provider adapters, event normalization and synchronization; verified against fixtures, not a live provider.
- `src/server`: trusted provider handlers and database calls. `serviceDb.ts` defines the small injectable database contract; `dataApi.ts` constructs the AWS-backed client.
- `src/live`: user-level data access, snapshot derivation and polling.
- `src/features`, `src/app`: the workspace screens and Next.js routes.
- `migrations`: PostgreSQL tables, row policies and narrow functions. Local emulation is not proof of the deployed Data API's authorization behavior.

The browser must not import trusted server or provider integration code. The public demo never silently supplies data to a signed-in workspace. A read-only GitHub App is intended to ingest data only from authorized repositories. Provider entitlement and workspace scope both matter when private repository data is visible.

## Readiness and change scope

Edges run from prerequisite to dependent. Impact distinguishes confirmed from inferred paths. Affected means needs checking, not confirmed broken. Incomplete traversal or data caps cannot be interpreted as no impact.

Release evidence must match the candidate revision, repository, ref and policy; the latest attempt decides. Human sign-off is tied to prerequisite evidence. The takeover adds a conservative freshness rule: checks begun before or at the most recent relevant recorded change cannot establish readiness. The release scope includes shared and upstream resources, uses all loaded change records rather than the 14-day UI window, and retains static truncation warnings across polls. Provider branch-level identity is not yet persisted in the change model, so repository changes can conservatively invalidate more releases than necessary. Relevant changes first recorded after the release is created also require coverage by an approved current plan or an attributed immutable lead review with a reason. A review does not waive fresh verification evidence. Analysis identity includes the exact change events, so a new event on an already-known root invalidates an old plan.

## Integration limits and configuration

GitHub ingest writes normalized change facts. Trusted workflow-run ingestion also calls a service-only database function to associate matching results with release gates. Repository identity, workflow ID, branch, exact candidate SHA and policy are required. Pending-to-completed updates and late or duplicate events are tested. Other check sources are recorded as activity but do not establish workflow gate evidence. The emulated browser suite invokes the evidence-recording database function; it is not proof of real provider delivery.

Interactive synchronization is limited to the authenticated user's authorized repository and permitted workspace roles. The scheduler uses a separate server-only credential. The workspace requests a bounded catch-up on entry for up to three stale active repositories; manual Sync remains available. These controls have not been exercised with deployed provider credentials.

See `.env.example` for configuration names. The backend URL and publishable key are browser-safe configuration; GitHub App credentials, state-signing and sync secrets are server-only. Keep real values out of Git. The emulated backend build is test-only; never set `RELAY_E2E_FAKE_BACKEND` in a deployment.

Production and preview deployment, real Amplify authentication and Data API tests, live GitHub testing, and rollback procedures have not yet been verified. The repository must remain private pending release review and approval.
