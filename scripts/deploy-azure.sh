#!/usr/bin/env bash
# Automated build, test, and zero-collision deployment to Azure Container Apps.
# Wrapped in main() so bash parses the entire script into memory before execution,
# making running deployments immune to concurrent git checkouts or file edits.
#
# Usage:
#   scripts/deploy-azure.sh            # Deploy if main HEAD differs from last deployed SHA
#   scripts/deploy-azure.sh --force    # Force rebuild and deploy even if SHA matches
#   scripts/deploy-azure.sh --check    # Only check for undeployed commits and worktree status

set -euo pipefail

main() {
  # Hard guard: only run from the local macOS development host, never from inside the Azure container itself
  if [ -f /.dockerenv ] || [ "${HERMES_HOME:-}" = "/opt/data" ] || [ -n "${CONTAINER_APP_NAME:-}" ] || [ "$(uname -s)" != "Darwin" ]; then
    echo "[deploy-azure] Skipping: inside container or non-macOS environment."
    exit 0
  fi

  local REPO_DIR
  REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
  cd "$REPO_DIR"

  local ACR_NAME="${AZURE_ACR_NAME:-agentboxsharedacr}"
  local ACR_SERVER="${AZURE_ACR_LOGIN_SERVER:-agentboxsharedacr.azurecr.io}"
  local RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-hermes-dev-migration-rg}"
  local APP_NAME="${AZURE_CONTAINER_APP:-hermes-dev-candidate}"
  local APP_URL="${AZURE_APP_URL:-https://hermes-dev-candidate.bravefield-1d6c8bd2.westeurope.azurecontainerapps.io}"
  local BASE_IMAGE="${HERMES_BASE_IMAGE:-agentboxsharedacr.azurecr.io/hermes-dev-migration:20261107-clean-v4}"
  STATE_FILE="$REPO_DIR/.git/last-azure-deployed-sha"
  LOCK_FILE="$REPO_DIR/.git/deploy-azure.lock"

  local FORCE=0
  local CHECK_ONLY=0
  for arg in "$@"; do
    case "$arg" in
      --force) FORCE=1 ;;
      --check) CHECK_ONLY=1 ;;
    esac
  done

  log() {
    printf '[deploy-azure %s] %s\n' "$(date -u +%H:%M:%S)" "$*"
  }

  update_status() {
    local st="$1" # running, completed, failed
    local step_num="$2"
    local step_name="$3"
    local detail="${4:-}"
    local error_msg="${5:-}"
    python3 -c "
import json, sys, os, datetime
repo_dir = sys.argv[1]
st = sys.argv[2]
step_num = int(sys.argv[3])
step_name = sys.argv[4]
detail = sys.argv[5]
error_msg = sys.argv[6] or None
short_sha = sys.argv[7]
full_sha = sys.argv[8]
revision = sys.argv[9]
image = sys.argv[10]
app_url = sys.argv[11]

data_dir = os.path.join(repo_dir, 'app', 'data')
os.makedirs(data_dir, exist_ok=True)
status_file = os.path.join(data_dir, 'deploy-status.json')

existing = {}
if os.path.exists(status_file):
    try:
        with open(status_file) as f:
            existing = json.load(f)
    except Exception:
        pass

history = existing.get('history', [])
now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

if st in ('completed', 'failed') and existing.get('state') == 'running':
    history.insert(0, {
        'revision': revision,
        'short_sha': short_sha,
        'state': st,
        'started_at': existing.get('started_at', now_iso),
        'finished_at': now_iso,
        'error': error_msg
    })
    history = history[:10]

all_steps = [
    'Pre-flight unit tests (160 tests)',
    'Export clean git archive snapshot',
    'Build image in ACR (agentboxsharedacr)',
    'Deploy revision to Azure Container Apps',
    'Verify live health probe (/healthz)'
]

step_items = []
for idx, name in enumerate(all_steps, 1):
    if idx < step_num:
        step_items.append({'name': name, 'state': 'done'})
    elif idx == step_num:
        step_items.append({'name': name, 'state': 'running' if st == 'running' else ('failed' if st == 'failed' else 'done')})
    else:
        step_items.append({'name': name, 'state': 'pending'})

current = {
    'state': st,
    'step': step_num,
    'total_steps': len(all_steps),
    'step_name': step_name,
    'detail': detail,
    'short_sha': short_sha,
    'full_sha': full_sha,
    'revision': revision,
    'image': image,
    'app_url': app_url,
    'started_at': existing.get('started_at') if st == 'running' and existing.get('started_at') else now_iso,
    'updated_at': now_iso,
    'finished_at': now_iso if st in ('completed', 'failed') else None,
    'health': 'Healthy' if st == 'completed' else ('Unhealthy' if st == 'failed' else 'Checking'),
    'error': error_msg,
    'steps': step_items,
    'history': history
}
tmp_file = status_file + '.tmp'
with open(tmp_file, 'w') as f:
    json.dump(current, f, indent=2)
os.replace(tmp_file, status_file)
" "$REPO_DIR" "$st" "$step_num" "$step_name" "$detail" "$error_msg" "$SHORT_SHA" "$HEAD_SHA" "${NEW_REVISION:-hermes-dev-candidate--jmc-${SHORT_SHA}}" "${FULL_IMAGE:-}" "$APP_URL" 2>/dev/null || true
  }

  # Prevent concurrent deployment runs
  if [ -f "$LOCK_FILE" ]; then
    local lock_pid
    lock_pid="$(cat "$LOCK_FILE" 2>/dev/null || true)"
    if [ -n "$lock_pid" ] && kill -0 "$lock_pid" 2>/dev/null; then
      log "Deployment already in progress (PID $lock_pid). Exiting."
      exit 0
    fi
    rm -f "$LOCK_FILE"
  fi
  echo $$ > "$LOCK_FILE"
  BUILD_CTX_DIR=""
  cleanup() {
    rm -f "${LOCK_FILE:-}"
    if [ -n "${BUILD_CTX_DIR:-}" ] && [ -d "${BUILD_CTX_DIR:-}" ]; then
      rm -rf "$BUILD_CTX_DIR"
    fi
  }
  trap cleanup EXIT

  if [ -f "$REPO_DIR/.git/index.lock" ]; then
    log "Git index.lock present; another git operation is active. Skipping."
    exit 0
  fi

  local HEAD_SHA SHORT_SHA LAST_SHA
  HEAD_SHA="$(git rev-parse HEAD)"
  SHORT_SHA="$(git rev-parse --short=7 HEAD)"
  LAST_SHA="$(cat "$STATE_FILE" 2>/dev/null || true)"

  log "Current HEAD: $SHORT_SHA ($HEAD_SHA)"
  log "Last deployed: ${LAST_SHA:-none}"

  # Report any unmerged commits across other agent worktrees/branches
  local UNMERGED
  UNMERGED="$(git log --all --not main --oneline 2>/dev/null || true)"
  if [ -n "$UNMERGED" ]; then
    log "Note — commits present on non-main branches/worktrees:"
    printf '%s\n' "$UNMERGED" | sed 's/^/  /'
  fi

  if [ "$CHECK_ONLY" -eq 1 ]; then
    if [ "$HEAD_SHA" = "$LAST_SHA" ]; then
      log "Status: UP TO DATE ($SHORT_SHA is already deployed)."
    else
      log "Status: PENDING DEPLOY (${LAST_SHA:0:7} -> $SHORT_SHA)."
    fi
    exit 0
  fi

  if [ "$FORCE" -eq 0 ] && [ "$HEAD_SHA" = "$LAST_SHA" ]; then
    log "HEAD ($SHORT_SHA) is already deployed. Nothing to do."
    exit 0
  fi

  local IMAGE_TAG="${HEAD_SHA}"
  local FULL_IMAGE="${ACR_SERVER}/jarvis:${IMAGE_TAG}"

  # If GitHub Actions already deployed this exact commit and it is Healthy on Azure, sync state and exit cleanly
  if [ "$FORCE" -eq 0 ]; then
    local REMOTE_READY REMOTE_IMAGE REMOTE_HEALTH
    REMOTE_READY="$(az containerapp show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --query properties.latestReadyRevisionName -o tsv 2>/dev/null || true)"
    REMOTE_IMAGE="$(az containerapp show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --query 'properties.template.containers[0].image' -o tsv 2>/dev/null || true)"
    REMOTE_HEALTH=""
    if [ -n "$REMOTE_READY" ]; then
      REMOTE_HEALTH="$(az containerapp revision show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --revision "$REMOTE_READY" --query properties.healthState -o tsv 2>/dev/null || true)"
    fi
    if [ "$REMOTE_HEALTH" = "Healthy" ] && { [ "$REMOTE_IMAGE" = "$FULL_IMAGE" ] || [[ "$REMOTE_READY" == "${APP_NAME}--jmc-${SHORT_SHA}"* ]]; } && curl -fsS "${APP_URL%/}/healthz" >/dev/null 2>&1; then
      NEW_REVISION="$REMOTE_READY"
      FULL_IMAGE="${REMOTE_IMAGE:-$FULL_IMAGE}"
      echo "$HEAD_SHA" > "$STATE_FILE"
      update_status "completed" 5 "Live and Healthy" "${APP_URL}"
      log "HEAD ($SHORT_SHA) is already live and Healthy on Azure (${REMOTE_READY}); synced local deploy state."
      exit 0
    fi
  fi

  # 1. Export clean committed HEAD snapshot so in-progress uncommitted edits never pollute tests or ACR builds
  update_status "running" 1 "Running unit tests (160 tests)" "Verifying local test suite..."
  BUILD_CTX_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jarvis-deploy-ctx.XXXXXX")"
  git archive "$HEAD_SHA" | tar -x -C "$BUILD_CTX_DIR"

  log "Running unit tests against clean HEAD ($SHORT_SHA)..."
  (cd "$BUILD_CTX_DIR" && python3 -m unittest discover -s app -p 'test_*.py')

  # 2. Push main -> origin/master if needed
  update_status "running" 2 "Exporting clean git archive snapshot" "Prepared isolated build directory"
  local ORIGIN_SHA
  ORIGIN_SHA="$(git rev-parse origin/master 2>/dev/null || true)"
  if [ "$HEAD_SHA" != "$ORIGIN_SHA" ]; then
    log "Pushing main ($SHORT_SHA) to origin/master..."
    git push origin main:master
  fi

  # 3. Clean up stale ACR build tarballs to prevent local disk exhaustion (Errno 28)
  if [ -n "${TMPDIR:-}" ] && [ -d "${TMPDIR}" ]; then
    find "$TMPDIR" -maxdepth 1 -name 'build_archive_*.tar.gz' -mmin +10 -delete 2>/dev/null || true
  fi

  # 4. Build image in ACR from clean HEAD snapshot (skip if tag already built unless --force)
  local TAG_EXISTS
  TAG_EXISTS="$(az acr repository show-tags --name "$ACR_NAME" --repository jarvis --query "[?@=='${IMAGE_TAG}'] | length(@)" -o tsv 2>/dev/null || echo 0)"
  update_status "running" 3 "Building container image in ACR" "${FULL_IMAGE}"
  if [ "$FORCE" -eq 1 ] || [ "${TAG_EXISTS:-0}" = "0" ]; then
    log "Building container image ${FULL_IMAGE} in ACR (${ACR_NAME})..."
    az acr build \
      --registry "$ACR_NAME" \
      --image "jarvis:${IMAGE_TAG}" \
      --build-arg "HERMES_BASE_IMAGE=${BASE_IMAGE}" \
      --build-arg "JARVIS_BUILD_SHA=${HEAD_SHA}" \
      "$BUILD_CTX_DIR"
  else
    log "Image ${FULL_IMAGE} already exists in ACR; reusing existing build."
  fi

  # Clean up build archive immediately after ACR upload
  if [ -n "${TMPDIR:-}" ] && [ -d "${TMPDIR}" ]; then
    find "$TMPDIR" -maxdepth 1 -name 'build_archive_*.tar.gz' -delete 2>/dev/null || true
  fi

  # 5. Record active revisions before update
  local OLD_REVISIONS
  OLD_REVISIONS="$(az containerapp revision list \
    --name "$APP_NAME" \
    --resource-group "$RESOURCE_GROUP" \
    --query "[?properties.active].name" -o tsv)"

  local REV_SUFFIX="jmc-${SHORT_SHA}"
  if az containerapp revision show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --revision "${APP_NAME}--${REV_SUFFIX}" --output none 2>/dev/null; then
    REV_SUFFIX="jmc-${SHORT_SHA}-t$(date -u +%H%M%S)"
  fi
  local NEW_REVISION="${APP_NAME}--${REV_SUFFIX}"

  update_status "running" 4 "Deploying revision to Azure Container Apps" "${NEW_REVISION}"
  log "Deploying revision ${NEW_REVISION} with image ${FULL_IMAGE}..."
  az containerapp update \
    --name "$APP_NAME" \
    --resource-group "$RESOURCE_GROUP" \
    --image "$FULL_IMAGE" \
    --revision-suffix "$REV_SUFFIX" \
    --output none

  # 6. Wait until Azure marks this exact revision ready before checking the public URL.
  # Single-revision mode keeps the previous healthy revision serving until this transition.
  update_status "running" 5 "Verifying live health probe (/healthz)" "${APP_URL}"
  log "Waiting for ${NEW_REVISION} to pass health checks..."
  local HEALTHY=0
  local RESTARTED=0
  local attempt STATE RUNNING HEALTH LATEST_READY
  for attempt in $(seq 1 24); do
    STATE="$(az containerapp revision show \
      --name "$APP_NAME" \
      --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" \
      --query "{running:properties.runningState, health:properties.healthState}" -o json 2>/dev/null || echo '{}')"
    RUNNING="$(printf '%s' "$STATE" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("running") or "")')"
    HEALTH="$(printf '%s' "$STATE" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("health") or "")')"
    LATEST_READY="$(az containerapp show \
      --name "$APP_NAME" \
      --resource-group "$RESOURCE_GROUP" \
      --query properties.latestReadyRevisionName -o tsv 2>/dev/null || true)"

    if [ "$HEALTH" = "Healthy" ] && [ "$LATEST_READY" = "$NEW_REVISION" ] && curl -fsS "${APP_URL%/}/healthz" >/dev/null 2>&1; then
      HEALTHY=1
      break
    fi

    if [ "$RUNNING" = "Failed" ] || [ "$HEALTH" = "Unhealthy" ]; then
      if [ "$RESTARTED" -eq 0 ]; then
        log "Revision reported $RUNNING/$HEALTH (likely lock overlap); restarting ${NEW_REVISION}..."
        az containerapp revision restart \
          --name "$APP_NAME" \
          --resource-group "$RESOURCE_GROUP" \
          --revision "$NEW_REVISION" \
          --output none || true
        RESTARTED=1
      fi
    fi
    sleep 5
  done

  if [ "$HEALTHY" -ne 1 ]; then
    log "ERROR: ${NEW_REVISION} failed health verification! Rolling back..."
    update_status "failed" 5 "Health verification failed; rolling back..." "${APP_URL}" "Health check failed after 24 attempts"
    for old_rev in $OLD_REVISIONS; do
      if [ "$old_rev" != "$NEW_REVISION" ]; then
        az containerapp revision activate \
          --name "$APP_NAME" \
          --resource-group "$RESOURCE_GROUP" \
          --revision "$old_rev" \
          --output none || true
      fi
    done
    az containerapp revision deactivate \
      --name "$APP_NAME" \
      --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" \
      --output none || true
    exit 1
  fi

  echo "$HEAD_SHA" > "$STATE_FILE"
  update_status "completed" 5 "Live and Healthy" "${APP_URL}"
  log "SUCCESS: ${NEW_REVISION} (${FULL_IMAGE}) is live and Healthy at ${APP_URL}"
}

main "$@"
exit $?
