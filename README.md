# Relay

**What changed after we marked it done?**

Relay shows developers which finished work needs another look after a commit. Connect GitHub to map the repository, trace affected dependencies and check whether the branch you plan to ship passed its required checks.

## Start with a repository

1. [Open Relay](https://relay-q8jfpo.amplify.app/), sign in and join or create a workspace. If you have an invitation, open it first.
2. Verify your email and set up a Relay authenticator to connect a repository. In **Repositories**, grant GitHub read access and choose your project.
3. Explore **Diagrams** and **Pipelines**. Review affected work in **Impact** and check the exact revision in **Releases**. Owners can invite teammates in **Members**.

Folder diagrams use paths. Class, JavaScript and TypeScript import, and SQL diagrams require a separate source inspection setting. Keep private names out of team-wide chat and cards. [See access rules and scan limits](docs/workspaces.md#diagrams).

## Guides

- [Account setup, team roles, repository tools and navigation](docs/workspaces.md)
- [Local setup, GitHub configuration and troubleshooting](docs/development.md)
- [Branch monitoring](docs/branch-monitoring.md) · [Architecture](docs/architecture.md) · [Security](docs/security.md)
- [Optional assistant and what it shares](docs/assistant.md) · [Release history](CHANGELOG.md)

## Verify

For local development, use Node.js 24, npm, the AWS CLI with Amplify Gen 3 support and a running container engine. From the repository root, run `npm ci` and `PORT=3150 npm run local`.

For the test suite, use a disposable PostgreSQL 16 cluster. Run `npx playwright install chromium`, then `npm run verify`. See the [verification guide](docs/development.md#verify) and [hosted checks](docs/preview.md).

Solo AWS Amplify Your Ideas project by Tazio Petersen, workplace efficiency. ChatGPT and Claude assisted with development. Gemini also reviewed the work. [MIT licence](LICENSE).
