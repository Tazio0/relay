> Historical results. See [current checks](release-checks.md) for the current revision.

# Laptop verification — 12 December 2026 (UTC)

The original repository remained private; Claude's twelve commits were applied onto the existing main history in a separate worktree. Dependency installation succeeded with the locked dependencies. No deployment or public release was made.

## Confirmed local verification

Revision: 7124e5f (with the matching browser selector corrections included).

- Lint and TypeScript: passed.
- Automated suite: 391 passed, 0 failed, 0 skipped, including PostgreSQL 16.
- Production build: passed.
- Public browser journeys: 141 passed.
- Emulated signed-in build and browser journeys: 3 passed.
- GitHub Actions first takeover run 49030252843: failed. A missing import and browser fixture selector were corrected; Second run 49030886133 passed both browser suites and the builds, but failed due to a PostgreSQL teardown race. The harness now waits for connections to close instead of forcibly terminating them. Three subsequent local automated runs each passed 392 tests without skips. Third run 49031428323 for e58170d passed all seven verification stages, including 392 automated tests, 141 public browser tests and four emulated browser journeys. The separately executed two-context collaboration journey passed. New changes require their own CI confirmation.

## AWS Amplify Gen 3 local tooling

The already-installed official AWS Amplify agent skill was read and used to start an isolated official local backend. The CLI verified the local backend image signature (version 1.2.1; revocation check was not performed) and applied all nine migrations. The backend responded to HTTP requests. The bundled frontend launcher failed because the AWS CLI library environment conflicted with the host Node runtime. This is not cloud deployment evidence and is not authenticated Data API validation. Warnings for internal sync_jobs and webhook_deliveries tables having no anonymous/authenticated API grants are intentional.

## Still open

- Real authenticated Data API and provider delivery verification.
- Lead review/dismissal workflow now has implementation and pure domain regressions; its new role restrictions and end-to-end review acceptance still need targeted verification.
- Two-context collaboration and comment-draft retention passed locally; the broader collision, revocation and read-only browser matrix is still open.
- AWS cloud authorization, preview deployment and verified URL.
- Final contest requirements, cost verification, recording and publication approval.

The emulated backend cannot validate hosted services.
