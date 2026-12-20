# Relay preview and rollback

The private development branch is `relay/takeover`. A green GitHub Actions check runs local validation. It does not provision an environment. No AWS account, region, production origin or preview URL has been verified for this revision.

## Before deployment

1. Use the authorized Relay account and confirm the Amplify Basic plan and remaining backend allowance. Check the AWS account and region locally. Keep CLI sign-in links, session codes and identity output private. Stop on an unexpected account or paid plan.
2. Use the existing Relay project mapping. Keep test, preview and production data separate. Never point `RELAY_TEST_DATABASE_URL` at any hosted workspace. Keep `RELAY_E2E_FAKE_BACKEND` unset.
3. Inspect the migration history before applying the pending migrations. Check for releases with multiple approved plans in an existing database. The new unique index rejects conflicting rows. Preserve the history and resolve any conflict deliberately. The local CLI applies pending migrations on startup.
4. With the Gen 3 CLI authenticated in the intended project, run `aws amplifygen3 deploy` from the repository root for a preview. Verify the target before continuing. Do not pass the production flag. See the [AWS Amplify deployment guide](https://docs.aws.amazon.com/amplify/latest/userguide/deploy-with-ai-agents.html).

## Configuration and verification

Amplify supplies `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`. These are the only backend values inlined in browser code. Build again after changing either. The server uses its AWS credential provider for the service client. Check deployment role access in preview. Never embed server credentials in the browser or in Git.

Generate the read-only settings for the actual origin using `node scripts/github-manifest.ts https://YOUR-PREVIEW-HOST`. The default permits installation only on the app owner’s account. For a deployment serving other accounts, use `node scripts/github-manifest.ts --public https://YOUR-HOST` and confirm **Any account** on GitHub. This prints a manifest without registering the app or publishing source code. Test the production configuration with a second authorized GitHub account.

Set the [GitHub App](github-app.manifest.json) URLs to the preview origin, including both callbacks below and the webhook at `/api/github/webhook`. Use only a dedicated approved test repository and the read-only permissions in the manifest. Keep the app ID, slug, client ID, client secret, PEM key, webhook secret and independent state secret in the server environment using [.env.example](../.env.example). Leave the optional scheduler off. The connection manager must explicitly choose a repository. Installation alone is insufficient.

## Sign-in and repository access

For local GitHub App settings, run `node scripts/github-manifest.ts http://localhost:3150`. Use the actual port if different. The local manifest keeps the homepage and both callbacks, omits `hook_attributes` entirely and subscribes to no events. Leave webhooks disabled on GitHub. The server still validates `GITHUB_WEBHOOK_SECRET`, so set a separate random value of at least 32 characters locally if the registration returned none. Use **Sync now** to read the latest snapshot. Wiki page events and push notifications require a reachable webhook on the hosted site.

Use separate registrations per environment. For account-free local work, run `PORT=3150 npm run local` first. Use `http://localhost:3150` for SITE and the exact local backend printed by `aws amplifygen3 local status` for BACKEND. Generate a separate high-entropy state secret for each environment. Configure the local server values in the ignored `.env.local` and backend secrets only in the ignored file described below. Do not put GitHub CLI tokens, AWS account credentials or real production secrets in these files. In this table, `BACKEND` is the Amplify backend origin and `SITE` is the Next.js origin. Register the full URLs with the correct scheme and port. Configure a trusted origin for a separately hosted site. Never use a wildcard.

| Registration | Redirects | Purpose |
| --- | --- | --- |
| GitHub OAuth App | `BACKEND/auth/callback/github` | Sign-in through Amplify |
| Google OAuth client for a web application | `BACKEND/auth/callback/google` | Sign-in and linking |
| LinkedIn app with **Sign In with LinkedIn using OpenID Connect** | `BACKEND/auth/callback/linkedin` | Sign-in and linking |
| Read-only GitHub App | `SITE/api/github/callback` first, then `SITE/api/providers/github` | App installation and the signed-in user's selection |

1. Configure the providers you need. In the ignored `.env.local` set their public IDs as `GITHUB_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_ID` and `LINKEDIN_LOGIN_CLIENT_ID`. Run `npm run auth:configure` at the project root. Review the resulting `backend.auth.socialProviders` in `amplify.jsonc`. The command preserves existing registrations for which you supply no ID. Only public IDs and references to secrets belong in Git.
2. Add the corresponding `GITHUB_LOGIN_CLIENT_SECRET`, `GOOGLE_LOGIN_CLIENT_SECRET` and `LINKEDIN_LOGIN_CLIENT_SECRET` to the ignored `.secrets/client_secrets.env` for local testing. Restart the local stack. For a hosted preview set each secret in Amplify's backend environment before deploying. For example, with the secret loaded securely in the shell, run `printf %s "$GOOGLE_LOGIN_CLIENT_SECRET" | aws amplifygen3 var set GOOGLE_LOGIN_CLIENT_SECRET --secret --scope BACKEND --env preview`. Local secrets do not deploy. Use the exact backend origin returned by `aws amplifygen3 backend info --env preview` in each registered callback.
3. The Next.js server also needs the GitHub App configuration above and a random `RELAY_STATE_SECRET` of at least 32 characters. Use server-only environment storage. Keep GitHub login and App credentials separate. Redeploy after configuration changes.
4. For a local setup, run `npm run auth:check`. It reads local configuration and secret references without printing their values. Check `/api/providers` for `"github": true` and separately verify that Amplify enables GitHub sign-in. These local checks cannot validate registered secrets or callbacks. Sign in with GitHub in a clean browser, finish the tutorial and authorize the repository picker. Verify both a new workspace and an existing one. Test cancellation, revoked permission and the expiry path. Verify member scope with a second account. For a user with an existing password, sign in first and use **Settings → Sign-in methods**.
5. Verify the selected repository and default branch against the provider. Verify private installation scope and a signed delivery. An installation without a workspace selection must never connect a repository.

### Account and recovery checks

- Confirm the enabled providers in Amplify's `/auth/methods`. The buttons on the sign-in screen and in Settings follow that response. Test each provider and cancel once. GitHub opens the repository picker on a normal sign-in. Google and LinkedIn go to the workspace list. All three keep a join destination. Only GitHub should appear in Relay's `/api/providers`.
- Amplify can link a new provider to the same account when both sides verify the same email. Keep `trustedProviders` unset. Test a password sign-in with a GitHub-linked account. Only after authentication should Relay name the link and offer a choice. Try both paths. A separate account signs out first, needs a different email, and must have no access to the original workspaces.
- Test **Forgot your password?** with a mailbox you control. Amplify sends the link and invalidates existing sessions on successful reset. The confirmation deliberately looks the same for unknown addresses. Test Mailpit locally and an actual inbox on preview. Check that a used link fails and sign in again with the new password.
- See AWS's [email and password](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-password.html) and [social sign-in](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-social.html) guides.

If a private repository disappears after an hour, open **Repositories → Confirm my own access on GitHub**. Relay checks the connected repositories against your GitHub account. If the repository picker already has permission, Relay rechecks access without sending you back to GitHub. Otherwise, one confirmation enables the picker and branch inspection for up to an hour. Check **Inspect** and **Sync now** without installing the app again.

Picker access is encrypted in a provider-specific HttpOnly cookie, bound to the signed-in user and origin for at most one hour. Sign-out clears local grants. Private repository access also requires a current workspace entitlement. Use the provider's authorized applications page to revoke consent permanently.

## Preview checks

- Run `npm run release:check -- https://YOUR-PREVIEW-HOST` with Chromium installed. This read-only check covers the home page, sign-up controls at two widths, cache policy, retired route and configuration flags. A missing integration fails the check. Credential validity and signed delivery require the separate checks below.
- Create an account from an invite. Finish or skip the tutorial, join, open Settings and replay the tutorial. Check sign-in from a clean browser and confirm the invitation was used only once. Verify a password reset via the intended mail provider.
- Create a dedicated preview user and a disposable workspace in the app. In a private, ignored environment file, set the two backend values, `RELAY_SMOKE_ORIGIN` to the backend origin, and `RELAY_SMOKE_EMAIL`, `RELAY_SMOKE_PASSWORD`, `RELAY_SMOKE_WORKSPACE` (workspace UUID) and `RELAY_SMOKE_ROLE`. Optionally supply `RELAY_SMOKE_HIDDEN_WORKSPACE` for an existing workspace that this account cannot read. Run `node --env-file=.env.preview-check scripts/check-backend.mjs`. Repeat with a differently scoped user. The script signs in, checks actual reads and signs out without editing the workspace.
- Connect through **Repositories**. Check **Sync now**, compare source details with GitHub, then import a manifest scoped to this repository. Verify a genuine signed provider delivery and a workflow run from the test repository. Compare branch, commit, workflow ID, attempt, conclusion and times. Check for duplicates after redelivery. Confirm a stale or failed run cannot make a release ready. Do not manufacture a passing result or change a monitored repository to produce one.
- Keep only redacted evidence of the deployment, first sign-in, authentication, access boundary and provider status. Inspect actual usage before considering publication. A login wall, empty shell or missing assets fails the public check.

## Recovery

If a preview regresses, stop promotion and retain the previous successful deployment. Redeploy the last compatible revision to the same preview, then repeat the smoke checks. Database changes persist across frontend deployments. Use a reviewed forward migration for incompatible schemas and preserve a backup before any data repair. Do not drop the database or reverse access policies. Pause a failing connection without purging its stored history. Production promotion, publication of the source and contest submission require separate approval.
