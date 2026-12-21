# Relay security and release checks

## Check the deployment

1. Apply the database migrations in order and deploy the matching Amplify auth configuration and web revision together. The server needs its existing service role for limits, account history and administrative checks. Keep that role and social provider secrets out of browser configuration. Confirm the hosted auth methods include authenticator support and password reset.
2. Use a test mailbox. Create a password account, verify the email and check the verification link in a second tab. In Settings, enroll an authenticator and store its backup codes privately. Social sign-ins use the provider’s security. When password recovery is available, a social-only user can request a link from Settings to set a Relay password for enrollment.
3. After signing in, close and reopen the browser. Open `/sign-in` and `/sign-in?mode=sign-up`. Both should open `/app`. A valid invitation should still lead to the join screen. Turn off networking, then restore it and check that the workspace returns without another login.
4. Sign in from two browser profiles. Review the profiles in **Settings → Signed-in devices**. Revoke the other one and refresh it. Repeat using **Sign out everywhere** and then a password reset. Test a valid link and reuse the spent link. Never share the reset URL or backup codes.
5. Confirm that an owner without verified email or authenticator enrollment cannot create an invitation. Repeat after enrollment. Check that a viewer still cannot administer access. Check new sign-in notices from another browser. Run `npm run release:check -- https://YOUR-HOST` for the separate read-only deployment check.

## Session and rate policy

Amplify has a 30-day rolling lifetime and refreshes active sessions at most hourly. Its freshness window for listing sessions is 15 minutes. The app caps the browser cookie lifetime, keeps a local timestamp for user activity and checks on focus, visibility and a one-minute visible heartbeat. Background checks do not reset that timestamp. Browsers can clear cookies early. Cross-origin Amplify token mode uses a script-readable SDK cookie. Provider grant cookies are HttpOnly. Preserve the nonce policy and never log cookies, request bodies or auth headers.

The production forms check a shared budget before calling Amplify. Registration allows five attempts per hour per browser by default. For per-IP counting, configure CloudFront to overwrite `CloudFront-Viewer-Address`, prevent direct origin access and set `RELAY_TRUST_CLOUDFRONT_VIEWER=1`. Never enable this flag behind a proxy that accepts viewer-supplied values. Resets allow three per normalized address per hour. Password sign-in allows five submissions per normalized address in 15 minutes and progressively delays invalid credentials. The first recorded session for a new verified login clears the login counter. Retries and abandoned challenges can count.

These extra checks cover Relay’s forms. Direct requests to Amplify are subject to its own [managed rate limits](https://docs.aws.amazon.com/amplify/latest/userguide/backend-auth-config.html) and MFA lockouts. The configured API does not support custom thresholds. Use managed edge protections where available for stricter origin limits or challenges on suspicious traffic. No CAPTCHA or external email alert service is provisioned. The app gives generic recovery feedback and only checks linked accounts after authentication. Automatic signup can still reveal account existence through success versus failure.

Hosted signup and password reset check the [Pwned Passwords range API](https://haveibeenpwned.com/API/v3#PwnedPasswords). Only five hexadecimal hash characters leave the browser for the lookup. Matching happens locally. If the lookup times out, local checks still reject common and repeated passwords. The full password goes only to Amplify for authentication.

The server confirms account-wide MFA enrollment and verified email before administrative changes. PostgreSQL independently checks the verified email claim, a server confirmation valid for 30 seconds and existing role and scope permissions. Enrollment does not prove that a social provider challenged a specific sign-in. Provider-side MFA policy remains necessary. Signing in and browsing an ordinary workspace do not require enrollment.

The hosted app shows up to 20 recent sign-ins over 30 days. It warns in the app about a newer browser session or three sign-ins in 15 minutes. Review those sign-ins before deciding whether to revoke access. The service stores the account ID, a session digest, start time and browser family. Expired history and quota rows are removed in bounded batches with subsequent traffic. Never include raw session tokens in diagnostic reports.

## Keep credentials out of commits and builds

On Linux x64 run `npm run security:install` to install a checksum-verified Gitleaks binary in the ignored `.local/bin`. On other platforms put Gitleaks 8.30.0 on PATH. Run `npm run security:hooks` in a fresh clone to enable the staged scan. If you already have hooks, call `.githooks/pre-commit` from your existing hook. Run `npm run security:scan` from a full clone for the history and index. Run `npm run build` and `npm run security:build` to check generated files.

CI runs `npm run verify -- --amplify` and `npm run security:build -- --amplify` to check the deployment package. To scan just that build locally, run `npm run build:amplify` followed by the same scan. The adapter version and its dependencies are locked. The scanner checks the browser files, deployment manifest and server bundle. It masks the build's generated Next.js keys only in temporary copies of the two private manifests and server entrypoint. The same keys in browser assets fail the build.

CI checks pushes, pull requests, daily runs on the default branch and manual runs. No production credentials are needed. Actions are pinned to commit IDs and checkout credentials are discarded. The scanner blocks credential files and checks a synthetic positive control. The three historical exceptions identify exact synthetic test findings. Never suppress a directory or a rule to accommodate a test. If a secret is exposed, revoke it at the provider, replace it through the secret store, check its use and coordinate history cleanup. Removing the file alone leaves previous versions accessible.

Require the `security`, `codeql` and `check` jobs on main in GitHub repository rules. Enable GitHub push protection and require reviewers on the `production` environment. Restrict that environment to protected main. After approval, run the CI workflow manually on main. Its release job records the verified revision after the three checks. The existing Amplify deployment is separate. Deploy only that revision. The workflow does not initiate a deployment or enforce rules on an independent deployment path.

## OWASP Top 10 (2025) review

| Area | Relay control and evidence |
| --- | --- |
| A01 Broken access control | Workspace RLS, membership and scope checks, service-only grants. See `tests/db/rls.test.ts` and `tests/db/security.test.ts`. |
| A02 Security misconfiguration | No-store policies, nonces, browser headers, explicit provider callbacks and trusted origins. Check the deployed headers. |
| A03 Software supply chain failures | Lockfile installation, pinned actions, weekly dependency updates, daily audit and high-severity CI gates. Review dependency changes before merging. |
| A04 Cryptographic failures | HTTPS backend validation, provider-managed authentication, hashed invite tokens and encrypted provider grants. Protect deployment keys and rotate exposed values. |
| A05 Injection | Parameterized calls, bounded readers, validated destinations and CodeQL checks. Keep untrusted repository text out of executable markup. |
| A06 Insecure design | Expiring invitations, shared quotas, ownership checks and recovery tests. Review direct auth limits at deployment. |
| A07 Authentication failures | Session expiry, reset revocation, password checks, authenticator setup and backup codes. See `e2e-live/session.spec.ts` and `e2e-live/two-factor.spec.ts`. |
| A08 Software or data integrity failures | Verified webhooks, stale-write rejection, scanner checksums and browser bundle checks. |
| A09 Security logging and alerting failures | Per-account sign-in history and in-app warnings. Keep provider diagnostics and credentials out of alerts. |
| A10 Mishandling of exceptional conditions | Transient session failures hide private content and retry. Failed shared quota checks block requests. Lookups for breached passwords have a documented local fallback. |

This checklist tracks controls and deployment checks. Credential scanners can miss secrets, so review changed files before pushing.
