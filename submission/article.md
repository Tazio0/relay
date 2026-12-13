# What changed after we marked it done?

<!-- DRAFT: Tazio should confirm the personal reflections and replace the links before posting. -->

A team closes its last ticket. The build is green. Someone stays online for another twenty minutes and renames a database column. By morning the issue board still says everything is done. The passing test is still there too. The problem is that it tested a revision nobody plans to ship anymore.

I built Relay for that moment. It's my solo entry in the workplace efficiency category of AWS Amplify Your Ideas. I wanted a developer opening a project in the morning to be able to answer three questions quickly. What changed while I was away? Which finished work could that affect? What would convince us that this particular release is ready?

## Starting from an empty workspace

After signing in, you can create a workspace or follow a teammate’s invitation. The first login takes you through five short chapters. Finish them or skip them and the choice follows your account to your next browser. Settings lets you replay a chapter whenever you need it. That last part matters when you join as a viewer today and become responsible for a release later.

A workspace starts empty. The team chooses which repositories to share through a read-only GitHub App. The Sources view tells people what Relay could read, when it last succeeded and which permissions or data are missing. A team can also import its own dependency manifest. The file lists resources, the paths that identify them and the evidence for each relationship. You can inspect it locally in your browser before sharing it with anyone else.

## Following a change

Go back to the column rename. Which part of the application reads that column? What depends on that reader? If the team has recorded the relationship between its database, API and tests, Relay can follow the path and point someone to the contract they should verify first. Dashed links are suggestions. A teammate can review them before relying on them. People can also look at the evidence behind each step and decide whether that path matters for this release.

Nobody has seen a test fail just because a change happened. Treating every affected resource as broken would waste time. Treating an earlier green result as proof that a new revision works could hide a real problem. I wanted Relay to show exactly what was checked and where the evidence stops.

## Deciding what to do

Recovery lets the team compare approaches and discuss their trade-offs. If customers depend on the public API, a team might keep that contract stable while it changes how the service reads the database. An estimate stays unknown until someone supplies one. A lead can approve a plan and the team can share tasks and comments in Workboard.

Completing that plan still leaves the team with a separate decision. Which commit will they ship, and did the checks they agreed on actually pass against it?

## The case that surprised me

At first glance a commit hash seems like a perfect identifier for a release. Then I tried changing the target branch while keeping exactly the same commit. A person who approved the first branch never reviewed that second decision. In a release spanning several repositories, a second repository could also move while the first commit stays exactly where it was.

Relay now tracks a version of the complete release candidate in PostgreSQL. A branch or revision change advances that version. The database can reject an approval submitted from a tab that still shows the old one. A browser regression test switches branches at the same commit and confirms that the old sign-off stays stale even after a new workflow passes.

## Building the shared workspace

I used Next.js with the AWS Amplify Gen 3 model for authentication, PostgreSQL and the Data API. The AWS Amplify Agent Toolkit guidance helped me run the local backend and check migrations. One useful tip is to test permissions from two browser sessions. Leave an unfinished comment in one while a teammate updates the task in the other. Then revoke access and refresh. The draft should survive the first update and the private workspace should disappear after the second.

I tested account creation, invitations, workspace changes and returning from another browser against the local Amplify backend. I also used an isolated PostgreSQL test suite to check role boundaries and signed test payloads to exercise the GitHub handlers. The next step is to verify the hosted environment and a real GitHub App delivery. Over several releases I’d also measure which inferred links people reject. That would help me decide which suggestions justify interrupting someone.

## What it costs

My estimate for a small pilot on [Amplify Basic](https://aws.amazon.com/amplify/pricing/) is USD 0 per month within the plan limits. Sixty awake hours at half a backend capacity unit would use thirty of the hundred BCU-hours available per backend. That's a planning estimate. I'd monitor actual usage closely because an exhausted allowance can interrupt access to a workspace.

I built Relay with coding assistance from Claude and ChatGPT.

<!-- END BODY -->

#workplace-efficiency

[Try Relay]({{APP_URL}}) · [Read the source]({{REPO_URL}}) · [Watch the demo]({{VIDEO_URL}})
