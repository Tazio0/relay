# Which commit was green?

<!-- DRAFT: Tazio to review the first-person account, costs, public links and deployment evidence before publication. -->

Someone says, “All green. I’m heading out.” A teammate stays online to rename a column. Ten minutes later, the board still says done, the test still says passed, and the person who signed off is already in bed.

I built Relay around the question I’d want to ask before getting up again. Which commit was green?

Relay is my solo entry in the workplace efficiency category of the AWS Amplify your Ideas Competition. It helps a software team work out which finished work a change could affect and which checks still count for the release. I wanted a developer coming back to a project to be able to reconstruct that decision without reading a night’s worth of chat.

## One rename, five questions

In the demo, I play the release lead for a fictional team called Parcelroom. We have a passing contract test and my sign-off. Both belong to the same commit. When I save a newer commit as our release candidate, Relay shows zero of two checks current.

I can still open the old result. Run 100 succeeded. It tells me something useful about the software we had a few minutes ago. The gap is what happened since.

I record the change from `orders.total` to `orders.amount`. Our team has written down a few relationships in a small JSON manifest. The orders API reads the table. A mobile app and a contract test depend on that API. The API documentation describes the endpoint, and a partner guide links to that documentation.

That gives us five things to review. I like the partner guide example because the person writing it could easily miss a database change. Relay can show them every step that led to their guide. The brand assets stay off the list because the manifest gives us no path to them. An incomplete map can miss dependencies, so Relay also calls out changed files it cannot place.

## The second zero

We decide to keep the existing field name in the API response while changing how the service reads the database. A lead approves the recovery plan and the team can take ownership of tasks on the workboard. When the last task is marked done, the release still has zero current checks.

That second zero is the point of the exercise. We have recorded what people did. We still need evidence about what they built. A passing workflow for the new revision brings us to one. Now I can sign off. The handoff includes the exact revision, the change and both results, so the next person can check my reasoning.

## When the hash stays the same

The case that changed my design was even smaller. Take a commit I approved on one branch and switch the release to another branch at that identical commit. Should my approval follow it?

I decided it shouldn’t. A release can span several repositories, too. The commit I’m looking at might stay put while another repository moves. Relay keeps a version of the whole candidate in PostgreSQL. An approval from an old tab can be rejected when the version changes. A browser test covers the branch switch, including what happens when the new workflow passes and the old approval still doesn’t count.

## A test worth borrowing

I built the workspace with Next.js, AWS Amplify authentication and the PostgreSQL Data API. I used the AWS Amplify skill in the AWS Agent Toolkit to run the local backend and check migrations. My tip is to test a permission change with two browsers open. Leave a comment half written in one window. Update the task from the other. Check that the draft survives. Now remove that member’s access and refresh. Check that the private workspace disappears.

I applied that lesson to Relay’s optional AI assistant. The developer can preview a limited summary, and Relay checks permissions again when the assistant asks for it. Release approval stays with people.

The recording uses test accounts and simulated workflow events. I tested collaboration separately on the local Amplify backend. Next time I’d put an incomplete manifest in front of a teammate earlier and watch which missing relationships they find. That would tell me where a better explanation could save someone a follow-up message.

## What it costs

On 29 December 2026, Amplify reported 6.09 backend capacity unit hours across Relay’s branches for the month so far. That measures database use. My cost estimate also depends on build time and traffic.

I estimate USD 0 per month for a small pilot within [Amplify Basic](https://aws.amazon.com/amplify/pricing/) allowances. Sixty hours awake at half a backend capacity unit use thirty of the hundred BCU-hours available to a backend. An idle tab can keep a database awake through polling, so I’d check actual usage during judging. This estimate excludes optional AI provider fees.

I built Relay with coding assistance from Claude and ChatGPT and code review from Gemini.

<!-- END BODY -->

#workplace-efficiency

[Try Relay](https://relay-q8jfpo.amplify.app) · [Read the source](https://github.com/Tazio0/relay) · [Watch the demo]({{VIDEO_URL}})
