# Jarvis Development on Azure Container Apps

> This local copy runs independently from GitHub CI/CD. GitHub PR and CI actions and Azure deployment and rollback controls are disabled. Use the repository README for local startup.

Each Work card has a branch and worktree under `JMC_DEVELOPMENT_DIR/worktrees`; Hermes Kanban remains the task record. Jarvis claims a card before starting its worker so Hermes cannot dispatch a competing task. The development directory and repository clone must be on persistent storage mounted into the Container App. Run one active replica for the Development API and worker queue. More replicas require a shared process supervisor and lock service.

Set `JMC_REPOSITORY_PATH` to a writable clone with an `origin` remote, `JMC_DEVELOPMENT_DIR` to a persistent volume, and optionally `JMC_DEVELOPMENT_BASE_REF` (default `origin/master`). The runtime image needs Git, authenticated GitHub CLI access for PRs, Hermes with `dev` and `research` profiles, Python, Node, and Playwright Chromium. Worker and preview processes bind to loopback inside the Container App replica. Browsers reach previews through Jarvis at `/preview/<card>/`. Set `JMC_BIND=0.0.0.0` behind Container Apps HTTPS ingress and enable Jarvis token auth.

## CI and staging

The `checks` job runs `scripts/check-development.sh` on PRs and `master`. Protect `master` with this check. Azure staging is off until the repository variable `ENABLE_AZURE_STAGING` is set to `true`; a manual workflow dispatch on `master` with `deploy_staging` also opts in for one run. After green checks, the staging job builds the exact commit in Azure Container Registry, updates the staging Container App, checks `/healthz`, and restores the previous image if smoke fails. GitHub Actions records the deployment and failed run. The Work card reads successful Azure staging deployments from GitHub and links the run. Roll back Azure staging dispatches the protected staging rollback workflow for the previous successful commit; that workflow smoke checks the restored image and records the rollback deployment.

Set staging environment secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID` for OIDC login. Set variables `AZURE_ACR_NAME`, `AZURE_ACR_LOGIN_SERVER`, `HERMES_BASE_IMAGE` (a pinned Hermes runtime image digest), `AZURE_RESOURCE_GROUP`, `AZURE_STAGING_APP`, and `AZURE_STAGING_URL`. The staging app needs registry pull permission and the persistent storage layout above.

The `Dockerfile` overlays Jarvis on the configured Hermes runtime image. Pin `HERMES_BASE_IMAGE` to a digest and verify it supplies the Hermes CLI and Python. Keep deployment identities and registry credentials in GitHub environments; the Dev worker does not inherit them.

## Knowledge wiki on Azure Files

In the cloud Jarvis cannot open a folder on the Mac, so the Obsidian vault lives on Azure Files, using the same layout as Alfred. `scripts/provision-wiki.sh` creates a writable wiki share (`jarvis-<environment>-wiki`) and a read-only sources share (`jarvis-<environment>-sources`), seeds them from `infra/llm-wiki` without overwriting existing files, registers both with the app's Container Apps environment, and mounts them at `/opt/obsidian-vault` and `/opt/obsidian-vault/sources`. It also sets `OBSIDIAN_VAULT_PATH=/opt/obsidian-vault`. Run it once for each Container App:

```bash
RESOURCE_GROUP=... CONTAINER_APP=... STORAGE_ACCOUNT=... DEPLOY_ENVIRONMENT=staging \
  OBSIDIAN_VAULT_NAME=LLMWiki scripts/provision-wiki.sh
```

When `OBSIDIAN_VAULT_PATH` is set, it replaces the vault chosen in Settings. The Knowledge page, agent note reads and approved note writes all use the mounted share, and Settings shows "Cloud vault" instead of the folder picker. `OBSIDIAN_VAULT_NAME` sets the vault name used in "Open in Obsidian" links, so they open the Mac copy. Image deploys (`az containerapp update --image`) keep the mounts. Agents cannot write to the sources mount. Upload originals to the sources share's `inbox/`.

To edit notes in Obsidian, keep the Mac vault in sync with the wiki share yourself, for example with a scheduled `rclone bisync`. Jarvis does not depend on the Mac being on.

## Production

The `Production release` workflow is manual. Protect its GitHub production environment with required reviewers. It accepts a 40-character SHA, checks that staging runs the matching image, updates the production Container App, and smoke checks `/healthz`. A failed check restores the previous image. Configure the same Azure OIDC secrets and variables `AZURE_RESOURCE_GROUP`, `AZURE_STAGING_APP`, `AZURE_PRODUCTION_APP`, `AZURE_PRODUCTION_URL`, and `AZURE_ACR_LOGIN_SERVER` in the production environment.

Azure Container Apps, Azure Container Registry, persistent volumes, managed identities, OIDC trust, and environment protection must exist before staging or production can deploy. No Azure resource IDs or credentials are stored in this repository.
