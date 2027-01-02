# The Green Check

**2 minutes 40 seconds · Tazio Petersen · Relay**

## Narrated launch cut

Use the [English captions](the-green-check.srt) with `Relay-The-Green-Check-Launch.mp4`. They follow the on-screen captions at 25 frames per second. The film opens with a fictional release conversation and uses synthetic narration. At 00:29 the title card includes the disclosure “Relay was built for the AWS Amplify Your Ideas Competition.” Listen to the audio before publication to verify the spoken wording and timing.

The last card’s QR code points to the [production Parcelroom walkthrough](https://relay-q8jfpo.amplify.app/import?example=parcelroom). Verify that the code opens five affected resources in a signed-out browser before publishing. A blank manifest means that the intended release is missing. The [preview walkthrough](https://preview-o5xb--relay-q8jfpo.amplify.app/import?example=parcelroom) is available for rehearsal.

## Alternative live-action take

The [original narration and sound cues](the-green-check-live-action.srt) go with the one-room shoot below. If you film that version, record your own narration, retime the captions and update the description. Keep the simulated event labels visible and check credits and third-party rights before release.

## Get the screen footage

On Linux, follow the [setup and verification prerequisites](../README.md#verify) including `npm ci`, Chromium with Playwright’s video encoder and disposable PostgreSQL 16. From the repository root run the following.

```sh
npx playwright install chromium
npm run submission:record
find test-results/film -name the-green-check.webm
```

Use the take only after the test passes. Copy the WebM to your editing folder before running the suite again. It is silent source footage with extra time on each screen. Trim it to the cues below. Freeze a verified frame if a hold is short. The [recording test](../e2e-live/story.spec.ts) starts after setup. It uses Relay’s production screens, PostgreSQL and a local test bridge with simulated sign-in, repository and workflow results. No Git provider account, customer files or real invitation are needed. Nothing is added to the public app.

Keep **Sample workspace · Simulated provider events** visible over the app throughout. Place this in a matte outside the recording. Crop to the actual controls so a phone viewer can read them. The account in the recording plays Alice. Do not splice in a real repository, a live account or a token.

## Shoot and cut

| Time | Picture and action | Dialogue and sound cues |
| --- | --- | --- |
| 0:00–0:08 | Start close on two ticks in a notebook. Cut to a dark team thread labelled **Fictional team**. Let each message stay up. | Jo “All green. I’m heading out.” · Sam “One last rename.” · Jo “Don’t break anything.” |
| 0:08–0:14 | Close the cupboard. Cut on the click to the wide shot from the bed, monitor still on. Pull the covers up. | Keep the room tone. No score. |
| 0:14–0:21 | First ping, roll away. Second burst, sit up. Keep the monitor soft behind you. | Hold the silence between pings. |
| 0:21–0:29 | Cut back to the thread. Sam “orders.total is now orders.amount.” Jo “Please tell me we don’t have to rerun everything.” Back to your face. | Say “Wait. Which commit was green?” to the room. |
| 0:29–0:36 | Cut on the chair sliding in. Title over the notebook. One orange dot next to **The Green Check**. | Say the full line aloud. “I’m Tazio Petersen. I built Relay for the AWS Amplify your Ideas Competition.” |
| 0:36–0:48 | Show **Release v1.0**. Hold **Ready**, **2 of 2**, the branch and the old commit together. | Establish who Alice is. The two checks are the contract suite and lead sign-off. |
| 0:48–1:03 | Show **Commit id**, **Save candidate**, **Needs verification**, then expand **Not counted (1)**. Hold run 100 and its success text. | Let “zero” land before revealing that the old test still passed. |
| 1:03–1:20 | Cut to **Impact**. Follow the recorded rename from Orders migration through Orders API to Mobile app and Contract tests. | Give the question a beat before reading the field names. |
| 1:20–1:33 | Keep both documentation rows readable. Show Brand assets under **Not on the list, and why**. | Five downstream items need review. A missing path tells us only what this manifest covers. |
| 1:33–1:45 | Show **Members** with contributor selected, then **Recovery**, **Map it back**, the proposal and lead approval. | The role picker illustrates an invitation. No link is sent. |
| 1:45–1:56 | Cut from Workboard tasks to the completed list. On “Can we ship?” pause on the two notebook ticks, then reveal the zero again. | This is a time cut. The team does the work outside Relay. |
| 1:56–2:08 | Show **Refresh** and **1 of 2**. Hold **Sign off as Alice**, then show **2 of 2** and **Ready** for the new commit. | State that the provider result is simulated. Keep the transition in order. |
| 2:08–2:27 | Show **Release handoff**. Enlarge the revision, change and required checks in turn. Cut back to the desk for the line about the old tab. | Explain the Amplify and PostgreSQL roles in your own voice over the handoff. |
| 2:27–2:34 | One last message from Jo, “Green?” Match cut from the handoff revision to your finger under the second tick. | “Yep. This one.” |
| 2:34–2:40 | Cupboard shuts. Cut to paper with **Relay · Tazio Petersen**, **Built with AWS Amplify**, the verified public address and a small fictional team credit. | Cut sound on the click. Two seconds of quiet. |

## One-room setup

- Shoot the wide, the notebook and the reaction separately on the Note 9. Use a stable shelf or a book stack with a stop behind the phone. Mark the position of the notebook and chair before moving the camera.
- Close the curtains and lock exposure on the lit side of your face. Bounce a pale laptop screen off a light wall. Record ten seconds of room tone, two clean clicks and your own notification sound separately.
- Use paper `#f7f6f2`, charcoal `#181818` and a single orange `#dc4814` dot. Use invented chat graphics and original sound. Keep personal notifications, brand marks and unlicensed assets out of frame.
- Edit on a 1080p timeline. Review at phone size with sound off, then listen without looking. Verify the spoken competition name, disclosure, rights and final length under three minutes. Use the [video description](video-description.md) after filling in the public links.
