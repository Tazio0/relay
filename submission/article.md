# What changed after we marked it done?

<!-- DRAFT: Tazio should confirm the personal reflections and replace the links before posting. -->

A team closes its last ticket. The build is green. Someone stays online for another twenty minutes and renames a database column. By morning the issue board still says everything is done. The passing test is still there too. The problem is that it tested a revision nobody plans to ship anymore.

I built Relay for that moment. It's my solo entry in the workplace efficiency category of AWS Amplify Your Ideas. I wanted a developer opening a project in the morning to be able to answer three questions quickly. What changed while I was away? Which finished work could that affect? What would convince us that this particular release is ready?

## Try the change

The demo starts with Parcelroom, a fictional project with five completed tasks and three current checks. Press **Apply sample migration**. The field called `total_cents` becomes `amount_cents`. The task count stays at five out of five. The number of checks that apply to the new revision drops to zero.

That difference matters. Nobody has seen a test fail. If the team treats this as a failure, someone may spend time debugging a feature that works perfectly. If they trust yesterday's green result, they could ship a checkout screen that reads a field the API no longer returns. Relay shows which evidence is missing and where to look first.

Open the dependency graph and select the release. An orange path runs from the database schema through the Orders API and its contract tests to the release. Select the API documentation and the line is dashed. That relationship was inferred and a teammate can challenge it. Select the brand assets and Relay explains why they're outside the path. A useful impact report needs to give people reasons to leave unrelated work alone, too.

## Pick a recovery plan

Say the migration has already run and customers still depend on the existing API. Choose both constraints in Recovery. Relay recommends mapping the new column back to the existing public field in the backend. That keeps checkout working against the original contract while preserving the database change. The team can compare the alternatives, edit estimates and approve a plan.

Finishing every recovery task still leaves the release waiting for verification. Load the sample fix and inspect the old passing run. Its revision differs from the current one. Run the contract suite and checkout smoke check in the simulation, then sign off as Alice. Only then do all three checks count again.

## The case that surprised me

At first glance a commit hash seems like a perfect identifier for a release. Then I tried changing the target branch while keeping exactly the same commit. A person who approved the first branch never reviewed that second decision. In a release spanning several repositories, a second repository could also move while the first commit stays exactly where it was.

Relay now tracks a version of the complete release candidate in PostgreSQL. A branch or revision change advances that version. The database can reject an approval submitted from a tab that still shows the old one. A browser regression test switches branches at the same commit and confirms that the old sign-off stays stale even after a new workflow passes.

## Building the shared workspace

I used Next.js with the AWS Amplify Gen 3 model for authentication, PostgreSQL and the Data API. The AWS Amplify Agent Toolkit guidance helped me run the local backend and check migrations. One useful tip is to test permissions from two browser sessions. Leave an unfinished comment in one while a teammate updates the task in the other. Then revoke access and refresh. The draft should survive the first update and the private workspace should disappear after the second.

The sample runs in the browser. For the shared workspace I tested the database with real PostgreSQL, simulated authentication and a signed GitHub test payload. The next validation step is an authenticated Amplify preview and delivery from a connected GitHub App. I would also try this with a team over several releases and count how often people reject inferred links. That would help me decide which suggestions justify interrupting someone.

## What it costs

My estimate for a small pilot on [Amplify Basic](https://aws.amazon.com/amplify/pricing/) is USD 0 per month within the plan limits. Sixty awake hours at half a backend capacity unit would use thirty of the hundred BCU-hours available per backend. That's a planning estimate. I'd monitor actual usage closely because an exhausted allowance can interrupt the demo.

I built Relay with coding assistance from Claude and ChatGPT.

<!-- END BODY -->

#workplace-efficiency

[Try Relay]({{APP_URL}}) · [Read the source]({{REPO_URL}}) · [Watch the demo]({{VIDEO_URL}})
