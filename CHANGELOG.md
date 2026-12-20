# Relay release history

## 0.3.0-rc.1

Release candidate for hosted verification. Production rollout is pending.

- Simplified signup and recovery. Existing sessions return directly to the workspace. Password sign-in keeps the choice for a GitHub-linked account.
- Added 30-day rolling sessions, device review and revocation, recent sign-ins, authenticator enrollment and one-time backup codes.
- Required verified email and MFA enrollment for sensitive administration. Added shared request limits and checks for compromised passwords.
- Restricted repository access to GitHub. Google and LinkedIn are optional login providers once configured.
- Added credential scanning, dependency checks, CodeQL and browser coverage for account and permission changes.

### Upgrade

Apply migrations 20261220120000 through 20261220140000 in order after reviewing the target database and its backup. The first migration disconnects legacy non-GitHub repositories. Verify the matching Amplify authentication settings, service-role permissions, email delivery and GitHub callbacks in an isolated preview. Follow the [release checks](docs/security.md) and [rollback procedure](docs/preview.md) before promoting a stable version.

## 0.2.0

Previous package version on the main branch. The version of the existing hosted deployment has not been independently established.
