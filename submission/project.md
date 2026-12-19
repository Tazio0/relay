# Relay

#workplace-efficiency

A team signs off on a release. Then somebody changes one line. Relay traces what depends on that change, helps the team agree on a recovery plan and checks which evidence still applies to the commit they intend to ship. The release handoff shows why the team can trust that revision or what still needs checking.

Built by Tazio Petersen, solo, with coding assistance from Claude and ChatGPT. Relay uses AWS Amplify for authentication and shared PostgreSQL data.

[Try Relay](https://relay-q8jfpo.amplify.app) · [Read the source](https://github.com/Tazio0/relay) · [Watch the demo]({{VIDEO_URL}})

## Try it without signing in

1. Save [this example manifest](https://github.com/Tazio0/relay/blob/main/tests/fixtures/manifests/parcelroom.relay.json) from the repository.
2. On the home page choose **Check a manifest locally**, then **Choose a file** and **Check the manifest**.
3. Enter `db/migrations/rename.sql` under **Changed file paths**. Follow the effect on the Orders API. Add `unmapped/example.txt` on another line and check how Relay reports an unknown path.

This example maps a checkout UI. The recording uses a separate mobile app example in a signed-in test workspace. New workspaces start empty.
