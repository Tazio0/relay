# Relay

#workplace-efficiency

A team signs off on a release. Then somebody changes one line. Relay traces what depends on that change, helps the team agree on a recovery plan and checks which evidence still applies to the commit they intend to ship. The release handoff shows why the team can trust that revision or what still needs checking.

Built by Tazio Petersen, solo, with coding assistance from Claude and ChatGPT and code review from Gemini. Relay uses AWS Amplify for authentication and shared PostgreSQL data.

[Try Relay](https://relay-q8jfpo.amplify.app) · [Read the source](https://github.com/Tazio0/relay) · [Watch the demo]({{VIDEO_URL}})

## Try it without signing in

1. Open the [interactive walkthrough on preview](https://preview-o5xb--relay-q8jfpo.amplify.app/import?example=parcelroom). The fictional project runs in your browser.
2. Choose **View the impact**. Follow the database migration through the Orders API to the checkout screen and contract tests.
3. Replace the changed path with `unmapped/example.txt` to see how Relay handles missing evidence. Choose **Start with an empty manifest** to try your own data.

This example maps a checkout UI. The recording uses a separate mobile app example in a signed-in test workspace. New workspaces start empty.
