# Architecture

A pure TypeScript impact engine is independent of the UI and integrations. Edges point from prerequisite to dependent, with evidence and confidence. Analysis is advisory; affected means needs revalidation, not confirmed broken. The prototype shows one preferred evidence path per resource, not all paths.

Planned: GitHub App with explicit authorization for selected repos; server-side credentials, authenticated webhooks, deduplication, minimal retention, tenant isolation; never assume a pasted URL grants access. Ingest metadata for branches, commits, PRs, issues and checks first. Project boards and wikis require separate access and capability verification. Avoid automatic repository modifications.

Amplify: hosting, authentication, shared persistence, data access and a trusted webhook boundary, pending official tooling validation. Keep sample mode usable without sign-in. Verify free tier limits and mandatory Amplify skill use before production deployment.
