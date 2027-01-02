# Relay

#workplace-efficiency

A team signs off on a release. Then somebody changes one line. Relay traces what depends on that change, helps the team agree on a recovery plan and checks which evidence still applies to the commit they intend to ship. The release handoff shows why the team can trust that revision or what still needs checking.

Built by Tazio Petersen, solo, with coding assistance from Claude and ChatGPT and code review from Gemini. Relay uses AWS Amplify for authentication and shared PostgreSQL data.

[Try Relay](https://relay-q8jfpo.amplify.app) · [Read the source](https://github.com/Tazio0/relay) · [Watch the demo]({{VIDEO_URL}})

## Try it without signing in

1. Open [Parcelroom](https://relay-q8jfpo.amplify.app/import?example=parcelroom) or choose **Try without signing in** on the homepage. This fictional project runs in your browser.
2. A developer renamed a database column after sign-off. The earlier results belong to a different commit. Choose **Simulate passing tests**, then **Simulate sign-off** to see the count move from zero to two to three.
3. Select **View the impact**. Follow the path from the database through Orders API to Contract tests. Try **API change** to narrow the list, then **Unmapped file** to see where the map stops.
4. Choose **Start with an empty manifest** to check your own project locally.

The browser example uses a checkout screen and three simulated checks. The video follows a mobile app and two checks in a separate test workspace. New workspaces start empty.
