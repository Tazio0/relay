# Optional workspace assistance

[Relay](../README.md) · [Workspace guide](workspaces.md) · [Development](development.md) · [Assistant](assistant.md)

## Ask about a workspace

Open **AI** in the workspace toolbar, then **Preview shared data**. Try asking “Which checks are stale, and which revision do they cover?” Relay reloads the workspace under your current permissions for each request. The preview shows the current snapshot and values can change before the next read. Sharing is optional and read-only. An assistant cannot update a task, approve a release or change Relay’s readiness verdict.

The summary includes your role, the workspace name, visible repositories, monitored branches, check results, release readiness and work counts. It lists up to eight repositories and eight releases. It leaves out restricted releases, their tasks, member records, comments, files, credentials and invite links. Task, resource and change titles require a separate opt-in. Check the preview before sharing. Names and titles can contain sensitive information even with basic redaction. The receiving provider may retain what it receives.

### Use an existing agent

1. Choose **Connect agent → Set up Codex or Claude Code**. Use a trusted MCP client on the same computer, signed in under your own plan. Relay never asks for your subscription login or browser cookies.
2. Download [the bridge](../public/relay-agent.mjs) and select a client. Run the displayed command with Node.js 22 or later from the project where you use your agent. Codex registers the bridge for your profile and Claude Code registers it for that project. It assumes a Unix shell and `$HOME/Downloads`. Adjust the path to where you saved the file and restart the client if necessary. The command registers a local MCP server with that client.
3. Ask the client to call `relay_workspace` with no arguments. Paste the private three-minute code into Relay and choose **Allow agent**. If your browser asks for local network permission, only allow it on a trusted Relay origin.
4. Ask the client to call the tool again. Keep the Relay tab open. The toolbar shows a connected indicator. Open **AI → Disconnect** to stop new reads. Access expires after 15 minutes. Already shared information may remain in client history.

One bridge at a time can use `127.0.0.1:43187`. It accepts the configured browser origin and relays encrypted responses over loopback to the local client. It has no Relay session or database credentials. Closing the client or switching projects may require pairing again. Remove the registration with `codex mcp remove relay` or `claude mcp remove relay -s local` when no longer needed.

### Ask directly using an API key

Choose **Ask with API key**, select OpenAI or Anthropic, enter an API model ID available to your account and paste that provider’s API key. Choose **Ask** to send the question and summary through Relay’s server to the provider. API usage can cost money independently of a chat subscription. Each question stands alone. Relay does not save a conversation or store the key in its database or browser storage. The tab keeps the key in memory for up to 15 minutes. **Disconnect** clears it immediately. Disconnecting cannot recall requests already sent.
