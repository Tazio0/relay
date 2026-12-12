# Demo video — draft narration

Record after a working public deployment exists; show the sample label and do not imply real provider validation from the sample. Confirm actual duration with the recorded file. Target: under three minutes.

I'm Tazio Petersen, and I built Relay for the AWS Amplify Your Ideas Competition.

Imagine your team has finished everything for a release. Your issue board is green, the tests passed, and the documentation is done. Then a database migration changes the API contract. What needs checking again? And how do you know when the release is actually ready?

This is Relay. It helps teams answer those questions without confusing task completion with release readiness.

Here is Parcelroom, a clearly labelled sample workspace. The release starts ready. Now I'll apply a database migration.

Notice that the release is no longer ready. Relay traces the relationships from the migration through the API to the mobile app, tests and documentation. Each affected resource has an explanation. I can inspect the dependency path and distinguish confirmed relationships from inferred ones. Unrelated brand assets are left out.

Next, Relay gives me a choice of recovery strategies. I'll approve a plan and work through the ordered tasks. This makes it clear what to do and what needs to happen first.

Now the tasks are complete. But the release still isn't ready. Completing the work does not prove that the new revision behaves correctly.

I'll apply the sample fix and record fresh verification evidence. A required check must match the candidate revision and the release policy. Once the prerequisite evidence is current, the lead can sign off.

Now the release is ready again, and Relay can explain why.

The signed-in architecture uses AWS Amplify Gen 3 with authentication, PostgreSQL and a Data API. The same deterministic domain rules power the demo and the workspace. Relay's GitHub integration is designed to be read-only, and the application distinguishes missing evidence from actual failures.

Relay is not another task tracker. It connects changes, dependencies, recovery work and proof so that teams can make a better release decision.

Completion doesn't mean consistency. That's Relay.
