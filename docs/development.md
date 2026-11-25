# Local development and Azure staging

The source dashboard runs locally at `http://127.0.0.1:8898` with the dedicated
Hermes home at `~/.my-personal-assistant/hermes`. The original `~/.hermes` gateway
is separate. Start the local app with:

```bash
./scripts/run-local-dev.sh
```

Before promoting a change, run `./scripts/check-development.sh`, commit it on a
short-lived branch, and merge it into `origin/main` after review. Work card
worktrees also start from `origin/main` unless `JMC_DEVELOPMENT_BASE_REF` is set.

## Promote to Azure staging

The dashboard staging app is `mpa-dashboard-staging` in resource group
`mpa-staging-rg`, with its own `mpa-staging-env` and storage account
`mpastg53a0028b` / share `dashboard-state`. It is separate from the older
`hermes-dev-candidate` Scylax gateway and the original local Hermes gateway.
The staging runtime starts the dashboard and one API-only Hermes gateway,
restores its own state from `/opt/data/state/hermes`. SQLite runs on container-local
disk, completed snapshots are copied atomically to the share, and dashboard state
is persisted under `/opt/data/state/dashboard`.
The public HTTPS site requires its own dashboard token. The initial token is
saved locally in ignored `app/data/staging-access.json` (0600) and in an Azure
Container App secret. Open that file's private `launchUrl` once to establish
the site's authentication cookie.
Staging starts with no model or channel credentials; configure separate staging
accounts before running agent turns or enabling bots.

From a clean checkout of the reviewed `origin/main` commit, run:

```bash
git fetch origin main
git switch --detach origin/main
./scripts/promote-staging.sh
```

Promotion refuses a dirty worktree or a commit that differs from `origin/main`.
It tests a clean archive of that exact commit, builds an image tagged with its
full SHA in ACR, updates staging, waits for revision health and `/healthz`, and
checks the public build SHA, and restores the previous revision if checks fail. It
never pushes a Git branch. `./scripts/promote-staging.sh --check` reports local
deployment state without querying Azure or deploying; `--force` rebuilds and
redeploys the same reviewed commit.

Promotion runs only on an approved development host. The macOS host is always
approved. Any other machine, such as the team's Linux dev VM, must be opted in by
its owner by creating an empty marker file:
`mkdir -p ~/.config/my-personal-assistant && touch ~/.config/my-personal-assistant/deploy-host`.
Inside a container (including the Azure app itself) promotion is always skipped.

Promotion is restricted to this app's name, resource group, purpose tag and port
8900. Its URL is read from Azure. It stops the previous staging revision and
waits for its replica to exit before launching the next, so there is a brief
staging interruption and only one Hermes writer. Its deployment marker and lock
are separate from the historical gateway's files. Initial provisioning uses
`python3 scripts/provision-staging.py --image <mpa-dashboard-image>` after creating
the dedicated group, environment, storage account and pull identity; it refuses
to overwrite an existing app.

The dashboard's work-card staging action currently starts a **local rehearsal**.
Use `promote-staging.sh` for the Azure environment.

The code deployment does not move local channel credentials or conversation
history. Before using staging for Telegram, Slack, Discord, or Teams, configure
those channels in the Azure Hermes home and migrate the intended profile state.
Keep only one active consumer for each bot token while changing channel ownership.
The local development gateway and original Hermes gateway remain independent.

## Match local agents and models

`python3 scripts/sync-staging-agents.py` reads the dedicated local dashboard home
(`~/.my-personal-assistant/hermes`) and stages identities, profile descriptions,
primary models, reasoning settings and configured fallbacks. It excludes local
`.env` and `auth.json` files, channel settings, hooks, MCP commands, jobs and
conversation databases. The next staging runtime start applies a changed bundle
once; later restarts preserve manual staging changes until a new bundle is staged.

Staging uses its approved Azure managed identity with the Vertex federation
metadata in `/opt/data/model-auth/wif.json`. Only the explicitly named model
authentication environment fields and the container's own identity endpoint/header
are passed to its child processes. No local Google refresh token is copied.
OpenAI Codex uses a fresh staging OAuth session for the intended local account;
keep its single auth store at staging's canonical `HOME/.hermes/auth.json` so the
specialists share coordinated token refreshes. Credentials persist in staging's
own `state/hermes` snapshot. Model setup does not enable messaging channels.

## Staging browser sign-in

The dedicated staging app can enable Microsoft work-account sign-in with
`MPA_LOGIN_ENABLED=1`. The feature also requires
`CONTAINER_APP_NAME=mpa-dashboard-staging`, so local and original gateways keep
their existing authentication behaviour. A separate single-tenant web app
registration uses the exact callback
`https://mpa-dashboard-staging.bravepebble-0bea20bd.westeurope.azurecontainerapps.io/auth/callback`.
Configure `MPA_LOGIN_CLIENT_ID`, `MPA_LOGIN_TENANT_ID`, and
`MPA_LOGIN_ALLOWED_USER_ID`, and pass `MPA_LOGIN_CLIENT_SECRET` from a staging-only
Container App secret. The gateway/agent processes do not receive these settings.
`python3 scripts/stage-staging-login.py` reads the private, ignored registration
file at `app/data/staging-login-registration.json`, checks the dedicated target,
stores the web secret and prepares `app/data/staging-login-env.json` for the next
staging rollout. This operation does not restart a gateway or touch any bot secret.

Microsoft's pinned MSAL library owns the authorization-code/PKCE flow and checks
OAuth state and nonce. The dashboard additionally restricts the returned user,
tenant, audience, issuer and expiry. No offline-access permission is requested,
and Microsoft tokens are never written to disk. The browser receives an opaque
`Secure; HttpOnly; SameSite=Lax` cookie with an eight-hour lifetime; only its hash
and expiry are stored in staging's own `web-sessions.db`. Sign out in the Settings
menu revokes that session without signing out of Microsoft globally.

In this mode `/login` replaces the token-link error. Browser token query strings
and legacy `jmc_auth` cookies no longer grant access. Machine clients can still
use `X-Auth-Token`; unauthenticated APIs return JSON 401 rather than an HTML login
page. Sign-in errors show generic messages, and request logs omit query strings.
The Teams webhook retains its separate JWT authentication and `/healthz` remains
public for readiness probes. Built-in Azure Easy Auth is not enabled by this flow.

## Separate staging messaging bots

Telegram, Slack, Teams and Discord remain disabled until explicitly configured.
Use a new bot/application for staging on each service. Reusing the local bot can
steal Telegram updates, divide Slack events, or produce duplicate Discord replies.
The original gateway and its webhook endpoints must remain unchanged.

Keep the private input at `app/data/staging-channels.json` (ignored by Git, mode
`0600`). Its shape is `{"version":1,"channels":{"telegram":{"enabled":true,
"credentials":{"TELEGRAM_BOT_TOKEN":"..."},"allowed_users":"<user-id>",
"routes":[{"chat_id":"<chat-id>","thread_id":"<topic-id>","profile":"watch"}]}}}`.
Slack requires `SLACK_BOT_TOKEN` and `SLACK_APP_TOKEN`; Discord requires
`DISCORD_BOT_TOKEN`; Teams requires `TEAMS_CLIENT_ID`, `TEAMS_CLIENT_SECRET`,
and `TEAMS_TENANT_ID`. Each enabled service requires its own allowed-user IDs.
The Slack app must enable Socket Mode and subscribe to message/app-mention events;
the Discord bot requires Message Content Intent. Install/invite only the staging
apps into the intended test conversations. Unrouted conversations use Atlas.

`python3 scripts/stage-staging-channels.py` checks bot identities against local
gateway credentials, validates profile routes, then stores credentials as secrets
on `mpa-dashboard-staging` and uploads only nonsecret settings to its own share.
It never restarts a gateway. Add the generated secret references from ignored
`app/data/staging-channel-env.json` to the staging container during its normal
single-writer rollout. Runtime accepts only the `MPA_CHANNEL_` credentials and
explicitly enabled services. Telegram uses Hermes polling; dashboard Telegram
polling stays off, and history is read from Hermes gateway sessions.

Teams' registered messaging endpoint is the staging dashboard's HTTPS
`/api/messages`. This exact route forwards at most 1 MiB of JSON to the fixed
loopback adapter on port 3978, preserves the Teams bearer JWT for SDK validation,
and forwards no dashboard cookies or access tokens. It is disabled unless staging
Teams is enabled; all other dashboard endpoints retain dashboard authentication.
The Teams app registration must belong to the intended work tenant. Configure
the Teams bot channel and install its separate Teams app before testing replies.

For an Obsidian wiki in Azure, mount persistent Azure Files shares at
`/opt/obsidian-vault` and `/opt/obsidian-vault/sources`, and set
`OBSIDIAN_VAULT_PATH=/opt/obsidian-vault`. `scripts/provision-wiki.sh` provisions
these mounts for an existing Container App. Azure resources and secrets are not
stored in this repository.

## Staging connections and cloud voice

`staging_runtime.py` forwards non-secret connection configuration (`SCYLAX_KEY_VAULT`,
`SCYLAX_SECRETS`, `SCYLAX_ADO_AUTH`, `SCYLAX_ADO_TENANT`, `SCYLAX_MSSEC_AUTH`,
`SCYLAX_AWS_AUTH`, `SCYLAX_GCP_AUTH`, `OBSIDIAN_VAULT_PATH`, and `OBSIDIAN_VAULT_NAME`)
to its child processes. When `SCYLAX_KEY_VAULT` is unset, `/api/connections` still
returns HTTP 200 and shows Key Vault setup instructions for secret-backed connectors
instead of failing with HTTP 400. To enable Key Vault-backed connectors in staging,
create or choose a dedicated Key Vault, grant `mpa-dashboard-staging`'s managed
identity the `Key Vault Secrets User` role, and set `SCYLAX_KEY_VAULT=<vault-name>`
on the Container App.

The staging container does not bundle a local Kokoro/Piper speech engine. To enable
spoken replies in staging, configure a staging-only Container App secret for either
`GOOGLE_TTS_API_KEY` (Scenario 4, Google Cloud TTS) or `ELEVENLABS_API_KEY` (Scenarios
2–3, ElevenLabs; or enter a staging ElevenLabs key in Settings, which persists under
`JMC_DATA_DIR/.jarvis-secrets/elevenlabs.key`). `staging_runtime.py` sets `MPA_STAGING_RUNTIME=1` for the dashboard process only (and
strips it along with voice API keys from the Hermes gateway environment). Dashboard
state relocation into `JMC_DATA_DIR` (voice settings, motion settings, greeting cache,
content, backups, and UI-saved ElevenLabs keys) and automatic cloud-voice scenario
selection are scoped explicitly to `MPA_STAGING_RUNTIME=1` with
`CONTAINER_APP_NAME=mpa-dashboard-staging`, so local desktop/source runs that set
`JMC_DATA_DIR` keep their existing paths and never silently switch to paid cloud speech.
