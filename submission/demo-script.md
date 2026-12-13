# Relay recording guide

Target 2 minutes 40 seconds. The silent rehearsal runs about 2 minutes 44 seconds with the recording tail. Use the screen changes as cues. Only the blockquotes are spoken. Keep the sample badge visible throughout the walkthrough.

## 0:00–0:20 · The last green build

Start on the landing page. Choose **Try the demo** at six seconds. Hold on Parcelroom and the board and check counts.

> I'm Tazio Petersen, and I built Relay for the AWS Amplify Your Ideas Competition. Imagine it's late. Your team's signing off for the night. Every ticket is done, all three checks are green, and one person says they're making one last change.

## 0:20–0:37 · The change

Choose **Apply sample migration**. Show the two revisions and the column rename.

> They rename a column in the orders database. The board still says five out of five. But look at the checks. All three passed on the previous commit. We haven't tested what we're about to ship.

## 0:37–1:06 · What needs review

Choose **Trace the impact**. Select **Release v1.0**, **API documentation**, then **Brand assets**.

> This is Parcelroom, a fictional project you can try without an account. Follow the orange line from the database through the Orders API and its contract tests to the release. The checkout screen uses that API too. The dashed line to the documentation means someone should confirm the connection. The brand assets have no path from this change, so we can leave them alone.

## 1:06–1:28 · Choose a fix

Open **Recovery**. Ensure both **Keep the migration** and **Keep the public contract** are selected. Show the recommended option.

> Say the database migration has already run, and we need to keep the public contract stable. Those two choices narrow our options. We can keep the new column and map it back to the field name checkout already expects. Here's the work that decision creates.

## 1:28–1:49 · Finish the work

Choose **Approve plan**, then **Mark done** on each task. Leave the status bar visible.

> I approve the plan. The team can see the order of the tasks, who's responsible and where a teammate might help. I'll finish each task in this sample. We're back to a completed board, and Relay still wants proof.

## 1:49–2:06 · The old green run

Choose **Load sample fix**. Show the candidate revision and **Not counted** on the old run.

> Loading the fix gives us a new revision. Here's the earlier success. Relay keeps that result so we can inspect it, but the commit is different. It can't tell us whether this fix works.

## 2:06–2:25 · Prove it

Choose **Record passing run** for the Orders contract suite and then the checkout smoke check. Choose **Sign off as Alice**.

> I'll simulate the contract suite passing, then the checkout smoke check. Now Alice can sign off. In a connected workspace, Relay checks the GitHub workflow, branch and commit. The team still controls the release decision.

## 2:25–2:40 · The handoff

Show **Ready** and **3/3**. Point to **Copy release handoff** and end on the final revision.

> I used AWS Amplify for the shared workspace design, with authentication, PostgreSQL and the Data API. Now the next person coming online can see what changed, what we checked and exactly which revision is ready.

## Recording notes

Start a clean browser profile or select **Reset** and then **Reset the sample**. Record the same sample if GitHub is unavailable. Never present the simulated results as live CI. Use original footage and voice. Verify the spoken disclosure, final runtime and public playback after editing. Keep private workspaces, credentials and notifications out of the frame.

Run the app, then run `npm run demo:check -- --record ../relay-takes` in a second terminal. The script drives the real UI and writes a silent WebM outside the repository. Install Chromium and FFmpeg with `npx playwright install chromium ffmpeg` first. A verified preview origin can be supplied with `--url`.
