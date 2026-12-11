# Relay

GitHub knows what changed. Relay helps understand what that change means.

A repository-connected dependency and impact analysis tool for software teams. Solo entry for AWS Amplify Your Ideas, #workplace-efficiency. **Iteration 0 prototype, not a production service.**

## Run locally

Use Node.js 24 LTS (target development runtime).

```sh
npm install
npm test
npm run dev
```

The local demo uses a clearly labelled synthetic dependency graph. It identifies potentially affected resources and displays an evidence path. A dependency does not prove a defect. The engine has bounded traversal and distinguishes inferred from confirmed relationships.

## Status

- Implemented: deterministic graph traversal, cycle handling, evidence paths, confidence labels, bounded analysis, initial tests and React demo source.
- Planned: authorized GitHub App, repository/branch/commit/PR/issue/CI sync, projects and wiki integration, recovery planning, verification, workspace access controls, Amplify deployment.
- No credentials, live monitoring, AWS configuration or deployment included yet.

See [architecture](docs/architecture.md) and [iteration plan](docs/iteration-0.md).

MIT licence. Commit the generated npm lockfile after installing dependencies, then change CI to `npm ci`.
