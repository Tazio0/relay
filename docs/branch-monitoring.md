# Branch monitoring

Open **Repositories → Inspect** beside an active connection. Use **Branches** to choose a source branch. Commits and pipelines follow that selection. Contributors, open requests, issues, boards and wikis are repository-wide. Click an item to open its provider page. The picker filters the current page by name and visibility. **Search next 5 pages** stops at the first match within the selected account.

An owner or lead can save **Release requirements** for one branch per repository in this workspace. Changing the branch replaces the previous monitor. The default requires visible passing CI on the exact head and zero open issues tagged `release-blocker`. Choose a different issue label, require named CI results, require protection or require approved review. Names are case-sensitive. GitLab uses the pipeline name or its source when unnamed. GitHub uses check, workflow and status names.

**Overview** shows the current branch verdict. **Inspect → Refresh evidence** rereads it. **Sync now** refreshes the wider repository sources and change history. **Releases → Use [branch]** copies the observed branch and SHA into the candidate form. Save it explicitly. Moving a monitor does not move a release. A monitored repository blocks the release until the exact branch and revision pass alongside its existing gates. Older workspaces can still use explicit release gates alone. No evidence can automatically create a policy, approve an item or sign off a release.

## How to interpret a result

| State | Meaning |
| --- | --- |
| Not configured | No saved branch policy |
| Unknown | Missing or stale data, unsupported evidence, a partial response, a required check that cannot be matched, or a different revision |
| In progress | Current CI or review is pending and the other inputs are available |
| Not ready | A known failure, conflict, open discussion, missing mandatory protection or labelled blocker |
| Ready | All observed checks and applicable requirements passed on the selected revision within five minutes |

A known failure takes precedence over missing inputs, which take precedence over pending work. Inspect the reasons and timestamps. A successful request does not by itself imply success of a check. The branch report covers the selected source branch and its outgoing requests in that repository. It cannot guarantee the result of a future merge, deployment, or unobservable provider policy.

## Provider limits

- GitHub reads the branch protection summary and applicable rulesets, check runs, commit statuses and Actions runs. It uses GraphQL for merge state, review decisions and threads. An unavailable protection read or incomplete thread page prevents a pass. Classic protection settings beyond the exposed summary and external deployment policies may require a separate manual gate. Linked organization boards stay under **Sources**. Wiki links depend on repository settings.
- GitLab reads the protection flag, latest pipeline per name and source at the selected SHA and ref, detailed merge status, and review discussions. It also checks approvals when policy requires them. Configure names explicitly for required pipelines. The inspector cannot infer all plan-specific approval, protected branch or external CI rules. Individual job logs and file contents are out of scope. Project boards and wiki endpoints can require additional access.
- Inspect lists use 25 rows per page. For a verdict, a 100-item cap, more than five matching open requests, limited discussion coverage or omitted required data prevents a green result. Issues are repository-wide within the provider grant. An absent permission or failed read is distinct from an empty list. No service can infer items a provider silently hides from that grant.
- With a workspace open and visible, an owner or lead polls up to three due monitors per 30-second tick. Reports become due after two minutes and expire after five. This is not a hosted worker. Large workspaces can have stale reports. Refresh manually after reconnecting an expired provider grant. Authorization or configuration failures before the service can execute leave the last timestamp visible until expiry. A failed observation invalidates the previous result when the service can write.
- GitHub's signed webhook and queued ingestion remain separate from the user-grant inspector. Stored change events invalidate the repository report conservatively. GitLab uses polling and manual reads. No GitLab webhook endpoint is exposed.

## Isolation and verification

The service resolves the signed-in subject, workspace, permission scope, active installation, repository identity and private entitlement. It compares provider metadata before saving. Only scoped owners or leads can commit a report through the service. The database checks access again and rejects stale versions. Browser reads use row-level security. The shared snapshot stores normalized CI and review results, counts, policy and time. Issue titles, commit messages, contributor details and provider tokens are excluded. Short-lived server cache entries use grant and workspace keys and require an upstream conditional response before reuse.

Run `npm run verify` using the disposable PostgreSQL setup in the README. Run `npm run test:local -- http://localhost:3150` only with a separate local stack on that port. This creates a unique test account and an empty workspace and leaves them in that local database. The check blocks browser requests outside loopback, probes server session recognition, signs out and tests re-entry. Never use this check against a hosted site.

The [provider setup guide](preview.md#sign-in-and-repository-access) lists all client registrations, scopes, redirects, secrets and remaining live checks. Use the actual ports printed by the CLI. An AWS account is unnecessary for the local stack. GitHub and GitLab OAuth registrations are still necessary for each provider login and grant. A CLI login cannot substitute for these registrations in the application.
