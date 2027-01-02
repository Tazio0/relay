# Using Relay

[Relay](../README.md) · [Workspace guide](workspaces.md) · [Development](development.md) · [Assistant](assistant.md)

## First sign-in

1. If a teammate sent you an invitation, open that link first. Choose **Create an account**. Use email and a password of 12 to 128 characters, or choose GitHub, Google or LinkedIn when available. You can link additional sign-in methods later in Settings.
2. Follow the introduction or skip it. You can replay it in Settings. Join the team that invited you or create a workspace.
3. If you need to connect a repository or manage members, verify your email and set up a Relay authenticator. Keep your backup codes somewhere private. For a GitHub-only account, use **Send reset link** to set a Relay password, sign in with email, then choose **Set up authenticator** in Settings. Return to the picker and choose **Check verification status**.
4. Open **Repositories**. The picker can also open after GitHub sign-in. Grant read access, choose a repository, and confirm the workspace. You need permission in both GitHub and Relay. Use **Sources** to see what was read and **Sync now** to retry. A missing GitHub configuration needs the [operator setup](development.md#connect-github).
5. On a configured host, the picker opens **Diagrams** for the new connection. An empty repository needs a first commit. Choose a branch or folder to change the view. See [repository tools](#repository-tools) for limits and optional reads.
6. In **Impact**, review a detected change or record one. Trace dependencies in **Dependency graph**, review suggested work in **Recovery** and track it in **Workboard**. In **Releases**, select the repository, branch, revision and required checks. A different candidate invalidates the prior human decision.

### Add project-specific information

Relay can infer structure from paths. A folder tree alone cannot identify every owner, business rule or service dependency. Under **Add resources from a manifest**, import a reviewed `.relay.json` file. Follow the [manifest schema](../schemas/relay.manifest.v1.schema.json) or validate the file locally at `/import`. Associate it with a repository for path matching or use shared workspace resources. Review shared names and notes before importing them.

## Inviting teammates

An owner creates a link in **Members** and chooses the role, expiration (1 to 720 hours) and number of uses (1 to 100). Use one admission for a personal invitation. Share the link privately. Anyone with the link can claim an available place. A link never upgrades an existing member.

Removing someone invalidates earlier invitations for that account. For a return visit, create a new link **after** removal. Removing or demoting an owner also revokes their outstanding links. Active tasks return to the unassigned list when the assignee leaves or becomes a viewer. Completed work and comments retain their authors.

An open workspace normally checks for updates about every 15 seconds. The workspace list checks every 30 seconds. Hidden tabs pause until visible again. Database permissions apply as soon as an access change commits, even if another screen still shows an older view.

## Repository tools

A read-only scan runs after connection on the default branch. **Repositories → Inspect → Run diagnostics** refreshes its saved report. The scan checks branch protection, file conventions and recent CI outcomes on the selected revision. Missing conventional files are prompts for review. Only the provider can run CI. Diagnostic results cannot approve a release.

Use the branch selector in **Inspect** to browse another branch independently of the monitored release. **Pipelines** opens the provider’s actual jobs and available steps. Active runs refresh every 30 seconds while visible. **Pushes** lists matching events in recent provider history with actor, branch and revision links. History can be delayed or incomplete. **Commits** lists authors separately.

### Diagrams

| View | What it shows | Access |
| --- | --- | --- |
| UML packages | Two levels of folders and sample filenames on the selected branch | Tree paths only |
| UML classes | Recognized types, members and inheritance in supported files | Source inspection |
| JS/TS imports | Relative imports between sampled JavaScript or TypeScript files | Source inspection |
| SQL tables | Inferred tables, columns and explicit references in SQL files | Source inspection |

A connection manager can enable **Allow source inspection for this repository**. This also permits supported manifest reads during sync. Each optional diagram reads at most 18 eligible files under the 96 KB size limit. Relay checks permission during the scan. The scanner does not execute code or store raw file contents. Exported diagrams can contain private names, filenames, fields and relationships. Share exports only with people authorized to see the repository.

The tree is capped at 3,500 files. A package view draws up to 32 nodes. Select a smaller folder when the view is partial. Imports resolved through custom aliases, dynamic queries and runtime dependencies may be absent. A blank map can mean there were no matching files in the sample. Component diagrams use visible workspace dependencies. Job diagrams use reported step order when available. Download SVG, PNG, PlantUML or Mermaid from the browser.

### Understanding release results

The category checklist matches the current candidate’s automated checks by name, ignoring case. Testing also accepts Test and Tests. Unrelated runs and manual approvals cannot turn a category green. Unmatched names remain unverified. Review the configured gates and branch requirements for the actual release decision.

## Monitor a branch

Open **Repositories → Inspect**. Pick a branch, inspect commits, contributors, issues, requests and pipelines, then save the requirements for that repository. **Overview** lists branch verdicts. In **Releases**, copy the monitored revision into the candidate form. A monitored branch must still pass for the exact candidate before a release can be ready. See [branch monitoring and limitations](branch-monitoring.md).

## Working together

Open **Workboard → Kanban** to create, assign and prioritize team cards. Drag cards between columns or use each card’s menu. Archive finished work to take it off the board. Recovery tasks retain their plan, dependencies and approval rules. Team cards and chat are visible to all workspace members, including viewers. Keep private repository details out of these shared fields.

On completed cards, add **What fixed it?**. Relay uses a small TF-IDF model in your browser to compare your assigned open work with completed cards. Matching words and the original solution appear on the card. Relay learns which approaches you use from words in your own recorded fixes. **Helpful** and **Dismiss** personalize the ranking of similar fixes, including ones you have yet to try. **Reset my feedback** removes your ratings. A new workspace needs similar solved examples before suggestions appear. The model has no external AI dependency and never trains on chat or keystrokes.

**Team chat** supports replies, Enter to send and Shift + Enter for a new line. While open, chat refreshes about every 2.5 seconds and the board about every 5 seconds. You can load up to 1,000 recent messages. Each feed waits for its previous request to finish, spreads out retries and pauses in hidden tabs.

## GitHub Issues on the Workboard

Select a GitHub repository and open **Workboard → GitHub Issues**. The board reads GitHub directly, with up to 50 entries per page before filtering pull requests. It refreshes once a minute while visible. Team cards and release tasks stay separate. A closed issue does not override release requirements.

Owners and leads can create issues and confirm moves using their own GitHub access. For writes, an administrator must grant the GitHub App **Issues → Read and write**, approve the updated installation and reconnect access. Relay requests read access by default. Moving to Done closes the issue. Other columns reopen it and use the labels relay:doing and relay:review. GitHub needs to allow the user to edit labels. Relay checks the latest timestamp and lane before writing. Concurrent changes during the GitHub request can still conflict. Check GitHub before retrying an unconfirmed creation.

**Optional automation** runs in the connected repository while Relay is closed.

1. Review [relay-issues.yml](../public/relay-issues.yml) and install it as .github/workflows/relay-issues.yml on the repository's default branch. Enable Actions and Issues. The workflow uses the repository token and needs Issues write access. No personal token is needed.
2. Set the repository Actions variable RELAY_CI to the unique workflow name of a trusted CI pipeline that covers all required checks. It should run on branch pushes, pull requests and pushes to the default branch. Run Relay Issues manually once to prepare labels.
3. Write Relay #42 in the commit message to mark an issue in progress and in the same-repository PR body to mark it in review. Use this explicit syntax instead of GitHub's built-in closing keywords to wait for CI. The PR must merge into the default branch and its merge SHA must be the current tip when CI passes. If changes are batched or superseded, check the issue manually. Fork workflows are ignored.
4. A failed or timed-out default-branch run creates one tracked incident per workflow and attempts to assign the triggering account if it has write access. Success closes the incident. Another failure reopens it. Relay does not guess which unrelated product issues have regressed. Keep the relay:ci label and marker for deduplication. Add relay:manual to exclude an issue from automation. Disable Relay Issues to stop automatic writes.

## Appearance and language

Use Customize sidebar to pin, reorder or hide pages and choose a starting page per workspace. Ctrl+K opens all pages. Settings offers OLED black, warm off-white (Light) or the system preference, languages, compact spacing and reduced motion. Preferences stay in this browser.

The sign-in pages, tutorial, settings, picker and core workspace controls support English, Afrikaans and Spanish. Some advanced descriptions and errors remain in English. Relay leaves user content and repository names as written.

## Keyboard navigation and notifications

Press **Ctrl+K** or **⌘K** to search commands and repositories. Use the arrow keys and Enter to open a result, or Esc to close. In a workspace, **G** then **I** opens Impact, **N** opens notifications and **?** lists shortcuts. Single-key shortcuts pause in text fields and can be turned off in Settings.

The bell shows up to 50 recent events from the workspace data you can currently see. Its settings let you watch individual repositories and choose changes, failed release checks or repository access updates. Your choices and up to 500 read markers follow your account within each workspace. This is an in-app inbox that updates on refresh. Relay does not send email or push alerts.
