# Release checks

The candidate is on the private `relay/takeover` branch. No hosted environment has been signed off.

## Verified locally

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
