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

The Azure Container App `hermes-dev-candidate` is the production-shaped staging
environment. Its image contains both the dashboard and Hermes; the container
starts one Hermes gateway and both processes use the same runtime home. Persistent
Hermes state is restored from `/opt/data` and synced back to that volume.

From a clean checkout of the reviewed `origin/main` commit, run:

```bash
git fetch origin main
git switch --detach origin/main
./scripts/promote-staging.sh
```

Promotion refuses a dirty worktree or a commit that differs from `origin/main`.
It tests a clean archive of that exact commit, builds an image tagged with its
full SHA in ACR, updates staging, waits for revision health and `/healthz`, and
keeps or restores traffic to the previous revision if health checks fail. It
never pushes a Git branch. `./scripts/promote-staging.sh --check` reports local
deployment state without querying Azure or deploying; `--force` rebuilds and
redeploys the same reviewed commit.

The dashboard's work-card staging action currently starts a **local rehearsal**.
Use `promote-staging.sh` for the Azure environment.

The code deployment does not move local channel credentials or conversation
history. Before using staging for Telegram, Slack, Discord, or Teams, configure
those channels in the Azure Hermes home and migrate the intended profile state.
Keep only one active consumer for each bot token while changing channel ownership.
The local development gateway and original Hermes gateway remain independent.

For an Obsidian wiki in Azure, mount persistent Azure Files shares at
`/opt/obsidian-vault` and `/opt/obsidian-vault/sources`, and set
`OBSIDIAN_VAULT_PATH=/opt/obsidian-vault`. `scripts/provision-wiki.sh` provisions
these mounts for an existing Container App. Azure resources and secrets are not
stored in this repository.
