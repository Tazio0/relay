# Relay submission checklist

Tazio Petersen · solo · #workplace-efficiency

[Competition overview](https://builder.aws.com/build/hackathons/f6996585-e410-3e91-911c-cffaf779e7ae/amplify-your-ideas) and [official rules](https://builder.aws.com/build/hackathons/f6996585-e410-3e91-911c-cffaf779e7ae/amplify-your-ideas?tab=rules) reviewed 16 December 2026. Target 14 January. Entries close **15 January 2027 at 23:59 PST**, which is **16 January at 09:59 in Cape Town**. Judging runs through 12 February at 23:59 PST, or 13 February at 09:59 in Cape Town. Check the live rules again before entry.

## Prepared materials

- [x] [Project copy and signed-out walkthrough](project.md), [article draft](article.md), [cost estimate](costs.md), [film plan](the-green-check.md), [caption track](the-green-check.srt) and [description](video-description.md).
- [x] [README](../README.md), [MIT licence](../LICENSE), one category, sole author credit and coding assistance disclosure.
- [x] [Earlier local Amplify run](../docs/evidence/laptop-verification.md) records the use of the Amplify skill. The migration count there describes that run only.
- [x] [Phase 4 results](../docs/evidence/release-checks.md) cover local Amplify sessions, three-account collaboration, permissions, an MCP client process and the isolated browser suites. Git grants and AI provider responses used fixtures.

Run `npm run submission:prepare` offline after editing. It checks the draft and caption text. Verify the recording separately. The placeholder for the public video URL is allowed here. A passing draft check makes no claims about publishing or eligibility.

## Evidence and preview

- [ ] Confirm eligibility, Builder ID, one original and previously unpublished entry, sole authorship, third-party rights and applicable AI disclosures.
- [ ] Keep redacted evidence of the AWS Agent Toolkit installation and use of its AWS Amplify skill during a build. Match it to the revision and the current entry form.
- [x] On 2 January 2027, confirmed the active free plan and deployed revision `e507915` to the authorized [preview](https://preview-o5xb--relay-q8jfpo.amplify.app/import?example=parcelroom). All 25 migrations were already applied. At 360 and 1440 pixels, verified five resources from the direct link and the homepage, the unknown path and the empty import.
- [ ] Finish the [preview checks](../docs/preview.md). The 2 January preflight passed 24 of 26 checks. Preview lacks the dedicated GitHub App configuration and repository permissions. Recheck remaining allowances before launch.
- [ ] Run `npm run release:check -- https://relay-q8jfpo.amplify.app` from the submitted revision. Open the walkthrough directly and from the production homepage. Verify the example, the simulated checks and the empty import before sharing the production link.
- [ ] Verify hosted email sign-in, authenticated reads, roles and revocation. Exercise any advertised provider integrations with authorized accounts or leave them disabled and remove unverified claims.
- [ ] Check actual hosting usage and charges. Update the cost paragraph with the period and distinguish projections from observed amounts.
- [ ] Confirm the film’s narration and first-person article match Tazio’s experience. Review rights, names, credits, the spoken competition disclosure and audio timing.
- [x] Checked the 160-second launch cut, labelled synthetic narration in the description, matched captions to the on-screen text and decoded the closing QR code. It targets the production walkthrough. Retest that link after production approval and deployment.

## Publish only with approval

- [ ] Review history, secrets, dependencies and licence. With approval, publish the reviewed code on the public default branch. Test signed-out access to the code, README, licence and example manifest.
- [ ] With approval, make the Amplify app publicly reachable by judges and automated scoring. In a clean browser run the signed-out walkthrough in the project copy, then verify onboarding. Keep it available throughout judging.
- [ ] Verify the app and repository addresses in the video description. With approval publish the film on YouTube, retaining the first hashtag. Verify signed-out playback and subtitles.
- [ ] Replace the video placeholder in the article and project, verify all three public links, and remove the article draft comment. With approval, publish on AWS Builder Center with the matching tag. Save the public article URL and verify its links while signed out.
- [ ] Review the final form, all links, eligibility and current rules with Tazio. Get separate approval for submission.

Run `npm run submission:check` after the reviews. It checks the public destinations anonymously once the links are filled. A web response alone cannot prove playback, permissions or uptime. Submit only after the checks and approval. Retain the receipt privately and monitor the judging period for finalist updates.
