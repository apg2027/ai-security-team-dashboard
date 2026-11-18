# Hermes chat channels — local test setup (Discord, Slack, Teams)

Goal: run Discord, Slack and Teams on the **local** Hermes gateway (this Mac) for testing,
before moving them to Azure next to Telegram.

## How this works

- One gateway process runs every platform that has credentials in `~/.hermes/.env`.
  Adding a token and restarting the gateway turns that platform on.
- The adapters' Python packages install themselves the first time the gateway starts a platform.
- **Telegram stays off locally on purpose.** `platforms.telegram.enabled: false` in
  `~/.hermes/config.yaml` keeps this Mac from competing with the Azure container
  (`hermes-dev-candidate`) for the same bot token. Leave that line alone.
- **Use separate test bots.** When you move to Azure, either make new bots there or stop the
  local gateway first. Otherwise both copies receive the same messages and reply twice.

Put every secret into `~/.hermes/.env` yourself, or let `hermes gateway setup` prompt you for
them in a terminal. Don't paste tokens into chat.

---

## 1. Discord (easiest)

1. Go to <https://discord.com/developers/applications>, choose **New Application**, then open **Bot** and **Reset Token**.
   Copy the token.
2. On the same **Bot** page, turn on **Message Content Intent**. Discord refuses the connection without it.
3. Invite the bot to your server, replacing `YOUR_APP_ID` with the Application ID:
   `https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot+applications.commands&permissions=309240908864&integration_type=0`
4. In Discord, open **Settings → Advanced** and turn on **Developer Mode**. Right-click yourself and choose
   **Copy User ID**, then right-click each agent channel and choose **Copy Channel ID**.
5. Add these to `~/.hermes/.env`:
   ```
   DISCORD_BOT_TOKEN=...
   DISCORD_ALLOWED_USERS=<your user id>
   DISCORD_HOME_CHANNEL=<channel id for cron/notifications>
   ```

Topics: the closest equivalent to Telegram. Make one channel per agent (`#assistant`, `#dev`,
`#research`). Each @mention starts its own thread automatically, and a route on the channel also
covers every thread inside it.

## 2. Slack (easy, no public URL needed)

1. The app manifest is already generated at `~/.hermes/slack-manifest.json`.
2. Go to <https://api.slack.com/apps>, choose **Create New App → From an app manifest**, pick the workspace and
   paste the file's contents.
3. Open **Basic Information → App-Level Tokens** and create a token with the `connections:write` scope.
   That is the `xapp-…` token. Check that **Socket Mode** is on.
4. Choose **Install App → Install to Workspace**, then copy the **Bot User OAuth Token** (`xoxb-…`).
5. To find your member ID, open your Slack profile, click **⋯** and choose **Copy member ID**. To find a channel ID, open the channel details; the ID is at the bottom.
6. Add these to `~/.hermes/.env`:
   ```
   SLACK_BOT_TOKEN=xoxb-...
   SLACK_APP_TOKEN=xapp-...
   SLACK_ALLOWED_USERS=<your member id>
   ```
7. In each agent channel, type `/invite @Hermes`.

Topics: make one channel per agent. Each conversation becomes a Slack thread (`reply_in_thread`
is on by default).

## 3. Microsoft Teams (needs a tunnel)

Teams sends messages to a **public HTTPS** address, so this Mac needs a tunnel to port 3978.
Both `ngrok` and `cloudflared` are installed.

1. Start the tunnel and leave it running:
   ```
   ngrok http 3978
   ```
   Copy the `https://…` URL. A free ngrok static domain keeps the URL the same between runs.
   Otherwise you have to update the bot endpoint every time the URL changes.
2. Install the Teams CLI and sign in with a **work account** (scylax.ai). Personal Microsoft
   accounts can't upload custom bots, and the tenant must allow custom app upload.
   ```
   npm install -g @microsoft/teams.cli@preview
   teams login
   teams status --verbose      # shows your AAD object ID
   ```
3. Create the bot:
   ```
   teams app create --name "Hermes" --endpoint "https://<tunnel-url>/api/messages"
   ```
   Save the client ID, client secret (shown only once) and tenant ID. It also prints an install link.
4. Add these to `~/.hermes/.env`:
   ```
   TEAMS_CLIENT_ID=...
   TEAMS_CLIENT_SECRET=...
   TEAMS_TENANT_ID=...
   TEAMS_ALLOWED_USERS=<your AAD object id>
   ```
5. Open the install link to add the bot in Teams.

Topics: there's no auto-creation. You can message the bot directly, or @mention it in a channel
or group chat.

---

## 4. Restart and check

```
hermes gateway restart
hermes gateway status
```

Each platform should show `connected` in `~/.hermes/gateway_state.json`.

## 5. Route channels to agents (optional, after channel IDs exist)

Add entries to `gateway.profile_routes` in `~/.hermes/config.yaml`, using the same pattern as the
Telegram topics:

```yaml
  - name: discord-dev
    platform: discord
    chat_id: '<discord #dev channel id>'
    profile: dev
  - name: slack-research
    platform: slack
    chat_id: '<slack #research channel id>'
    profile: research
```

Channels without a route go to the default agent.
