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

## Phone-first development and staging

Connect the private repository in Codex Cloud and select it when starting a task
from the ChatGPT app. Open a PR from Codex, then review and merge it from GitHub.
The Azure staging workflow runs the development checks on PRs and on main.
Once configured, a successful run on main promotes the tested commit. Use
**Run workflow** on main to retry a promotion.

Verify the existing Container App and registry before provisioning resources.
The promotion script expects Multiple revision mode with a named revision
serving 100% of traffic, a working HTTPS health endpoint, and an accessible
Hermes base image in ACR.

1. Create a GitHub environment named `staging` and restrict it to main.
2. Register an Azure federated credential for the subject
   `repo:AIfactory1011/my-personal-assistant:environment:staging`. Scope its
   access to submitting and reading ACR builds and image tags on the staging
   registry and managing revisions and traffic on the staging Container App.
   Preserve the Container App's own registry pull access.
3. Set the staging environment variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
   `AZURE_SUBSCRIPTION_ID`, `AZURE_ACR_NAME`, `AZURE_ACR_LOGIN_SERVER`,
   `AZURE_RESOURCE_GROUP`, `AZURE_CONTAINER_APP`, `AZURE_APP_URL`, and
   `HERMES_BASE_IMAGE`. Pin the base image by digest where available.
4. Set the repository Actions variable `AZURE_STAGING_ENABLED` to `true`.
   Dispatch the workflow from main and verify the Azure revision and HTTPS
   health check before sharing the staging URL.

The deploy job signs in via OIDC and submits the image build to ACR. Use
Actions as the sole promoter once enabled. Manual promotions do not share
its concurrency lock.
