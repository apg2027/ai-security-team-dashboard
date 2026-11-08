#!/usr/bin/env bash
# Put the Jarvis LLM wiki on Azure Files and mount it into a Jarvis Container App.
#
# Same layout as Alfred (scripts/provision-ci.sh there): a writable wiki share mounted at
# /opt/obsidian-vault and a read-only sources share at /opt/obsidian-vault/sources, seeded
# with infra/llm-wiki. Seed files are uploaded only when missing, so notes are never
# overwritten. Safe to run again.
#
# Required: RESOURCE_GROUP, CONTAINER_APP, STORAGE_ACCOUNT, DEPLOY_ENVIRONMENT (staging|production)
# Optional: AZURE_STORAGE_KEY (looked up when unset), OBSIDIAN_WIKI_SHARE, OBSIDIAN_SOURCES_SHARE,
#           OBSIDIAN_VAULT_NAME (the Mac vault's name, so "Open in Obsidian" links match it)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${RESOURCE_GROUP:?RESOURCE_GROUP required}"
: "${CONTAINER_APP:?CONTAINER_APP required}"
: "${STORAGE_ACCOUNT:?STORAGE_ACCOUNT required}"
: "${DEPLOY_ENVIRONMENT:?DEPLOY_ENVIRONMENT required (staging or production)}"
[[ "$DEPLOY_ENVIRONMENT" =~ ^(staging|production)$ ]] || { echo 'DEPLOY_ENVIRONMENT must be staging or production.' >&2; exit 2; }
OBSIDIAN_WIKI_SHARE="${OBSIDIAN_WIKI_SHARE:-jarvis-${DEPLOY_ENVIRONMENT}-wiki}"
OBSIDIAN_SOURCES_SHARE="${OBSIDIAN_SOURCES_SHARE:-jarvis-${DEPLOY_ENVIRONMENT}-sources}"
# Never touch Alfred's shares by accident.
[[ "$OBSIDIAN_WIKI_SHARE" =~ ^jarvis-[a-z0-9-]+$ && "$OBSIDIAN_SOURCES_SHARE" =~ ^jarvis-[a-z0-9-]+$ ]] || {
  echo 'Wiki shares must be Jarvis-specific (jarvis-...).' >&2; exit 2; }

if [ -z "${AZURE_STORAGE_KEY:-}" ]; then
  AZURE_STORAGE_KEY="$(az storage account keys list -g "$RESOURCE_GROUP" -n "$STORAGE_ACCOUNT" --query '[0].value' -o tsv --only-show-errors)"
fi
storage=(--account-name "$STORAGE_ACCOUNT" --account-key "$AZURE_STORAGE_KEY" --only-show-errors)

az storage share create --name "$OBSIDIAN_WIKI_SHARE" "${storage[@]}" -o none
az storage share create --name "$OBSIDIAN_SOURCES_SHARE" "${storage[@]}" -o none
# .obsidian marks the share as a vault for Jarvis's checks; sources/ is the read-only mount point.
for directory in .obsidian sources wiki wiki/entities wiki/concepts wiki/projects wiki/sources; do
  az storage directory create --share-name "$OBSIDIAN_WIKI_SHARE" --name "$directory" "${storage[@]}" -o none
done
for directory in inbox archive assets; do
  az storage directory create --share-name "$OBSIDIAN_SOURCES_SHARE" --name "$directory" "${storage[@]}" -o none
done
upload_once() {
  local share="$1" source="$2" remote_path="$3"
  if [ "$(az storage file exists --share-name "$share" --path "$remote_path" "${storage[@]}" --query exists -o tsv)" != true ]; then
    az storage file upload --share-name "$share" --source "$source" --path "$remote_path" "${storage[@]}" --no-progress -o none
  fi
}
for wiki_file in AGENTS.md index.md log.md; do
  upload_once "$OBSIDIAN_WIKI_SHARE" "$ROOT/infra/llm-wiki/$wiki_file" "$wiki_file"
done
upload_once "$OBSIDIAN_WIKI_SHARE" "$ROOT/infra/llm-wiki/page-template.md" "wiki/_page-template.md"
upload_once "$OBSIDIAN_WIKI_SHARE" "$ROOT/infra/llm-wiki/wiki-sources-readme.md" "wiki/sources/README.md"
upload_once "$OBSIDIAN_SOURCES_SHARE" "$ROOT/infra/llm-wiki/sources-readme.md" "README.md"
upload_once "$OBSIDIAN_SOURCES_SHARE" "$ROOT/infra/llm-wiki/inbox-readme.md" "inbox/README.md"

# Register both shares with the app's Container Apps environment, then mount them.
environment_id="$(az containerapp show -g "$RESOURCE_GROUP" -n "$CONTAINER_APP" --query properties.managedEnvironmentId -o tsv --only-show-errors)"
environment="${environment_id##*/}"
environment_group="$(cut -d/ -f5 <<<"$environment_id")"
for entry in "jarvis-wiki:$OBSIDIAN_WIKI_SHARE:ReadWrite" "jarvis-sources:$OBSIDIAN_SOURCES_SHARE:ReadOnly"; do
  IFS=: read -r name share mode <<<"$entry"
  az containerapp env storage set -g "$environment_group" -n "$environment" --storage-name "$name" \
    --azure-file-account-name "$STORAGE_ACCOUNT" --azure-file-account-key "$AZURE_STORAGE_KEY" \
    --azure-file-share-name "$share" --access-mode "$mode" --only-show-errors -o none
done
patch="$(mktemp "${TMPDIR:-/tmp}/jarvis-wiki-patch.XXXXXX")"
trap 'rm -f "$patch"' EXIT
az containerapp show -g "$RESOURCE_GROUP" -n "$CONTAINER_APP" -o json --only-show-errors \
  | python3 "$ROOT/scripts/wiki_mount.py" jarvis-wiki jarvis-sources "${OBSIDIAN_VAULT_NAME:-}" >"$patch"
az containerapp update -g "$RESOURCE_GROUP" -n "$CONTAINER_APP" --yaml "$patch" --only-show-errors -o none
echo "Mounted $OBSIDIAN_WIKI_SHARE (read-write) and $OBSIDIAN_SOURCES_SHARE (read-only) into $CONTAINER_APP at /opt/obsidian-vault."
