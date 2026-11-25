#!/usr/bin/env bash
# Explicit promotion of a reviewed origin/main commit to Azure staging.
# Wrapped in main() so bash parses the entire script into memory before execution,
# making running deployments immune to concurrent git checkouts or file edits.
#
# Usage:
#   scripts/deploy-azure.sh            # Promote the checked-out origin/main commit
#   scripts/deploy-azure.sh --force    # Force rebuild and deploy even if SHA matches
#   scripts/deploy-azure.sh --check    # Compare HEAD with the local deployment record

set -euo pipefail

main() {
  # Hard guard: never run from inside a container (the Azure app itself or any Docker image).
  if [ -f /.dockerenv ] || [ "${HERMES_HOME:-}" = "/opt/data" ] || [ -n "${CONTAINER_APP_NAME:-}" ]; then
    echo "[deploy-azure] Skipping: inside a container; deploy from a development host."
    exit 0
  fi
  # Only approved development hosts may deploy: the macOS host, or a machine whose owner
  # opted it in by creating the marker file below (e.g. the team's Linux dev VM).
  local DEPLOY_HOST_MARKER="${XDG_CONFIG_HOME:-$HOME/.config}/my-personal-assistant/deploy-host"
  if [ "$(uname -s)" != "Darwin" ] && [ ! -f "$DEPLOY_HOST_MARKER" ]; then
    echo "[deploy-azure] ERROR: this machine is not an approved deploy host."
    echo "[deploy-azure] To approve it, create: $DEPLOY_HOST_MARKER"
    exit 1
  fi

  local REPO_DIR
  REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
  cd "$REPO_DIR"

  local ACR_NAME="${AZURE_ACR_NAME:-agentboxsharedacr}"
  local ACR_SERVER="${AZURE_ACR_LOGIN_SERVER:-agentboxsharedacr.azurecr.io}"
  # The registry's resource group, given explicitly: without it az looks the registry up by
  # listing every registry in the subscription, which fails on any stale entry (a registry
  # left behind in a deleted resource group) before it reaches ours.
  local ACR_RESOURCE_GROUP="${AZURE_ACR_RESOURCE_GROUP:-scylax-marketing-prod-rg}"
  local RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-mpa-staging-rg}"
  local APP_NAME="${AZURE_CONTAINER_APP:-mpa-dashboard-staging}"
  local APP_URL=""
  local BASE_IMAGE="${HERMES_BASE_IMAGE:-agentboxsharedacr.azurecr.io/hermes-dev-migration@sha256:9ae0765b0486e716c82ec9c6552b3673c4680fd4ccf50726d6677eb5bea75f56}"
  local GIT_COMMON_DIR
  GIT_COMMON_DIR="$(cd "$(git rev-parse --git-common-dir)" && pwd)"
  STATE_FILE="$GIT_COMMON_DIR/last-mpa-staging-deployed-sha"
  LOCK_FILE="$GIT_COMMON_DIR/mpa-staging-deploy.lock"

  local FORCE=0
  local CHECK_ONLY=0
  for arg in "$@"; do
    case "$arg" in
      --force) FORCE=1 ;;
      --check) CHECK_ONLY=1 ;;
      *) echo "Unknown option: $arg" >&2; exit 2 ;;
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
    'Pre-flight unit tests',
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
" "$REPO_DIR" "$st" "$step_num" "$step_name" "$detail" "$error_msg" "$SHORT_SHA" "$HEAD_SHA" "${NEW_REVISION:-${APP_NAME}--jmc-${SHORT_SHA}}" "${FULL_IMAGE:-}" "$APP_URL" 2>/dev/null || true
  }

  # Refuse uncommitted source before touching deployment state or Azure.
  if [ "$RESOURCE_GROUP" != "mpa-staging-rg" ] || [ "$APP_NAME" != "mpa-dashboard-staging" ]; then
    log "ERROR: promotion is restricted to mpa-staging-rg/mpa-dashboard-staging; refusing another gateway."
    exit 1
  fi
  if [ "$CHECK_ONLY" -eq 0 ] && [ -n "$(git status --porcelain)" ]; then
    log "ERROR: working tree is dirty; commit and review changes before promotion."
    exit 1
  fi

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
  TEST_HOME=""
  cleanup() {
    rm -f "${LOCK_FILE:-}"
    if [ -n "${BUILD_CTX_DIR:-}" ] && [ -d "${BUILD_CTX_DIR:-}" ]; then
      rm -rf "$BUILD_CTX_DIR"
    fi
    if [ -n "${TEST_HOME:-}" ] && [ -d "${TEST_HOME:-}" ]; then
      rm -rf "$TEST_HOME"
    fi
  }
  trap cleanup EXIT

  if [ -f "$(git rev-parse --git-path index.lock)" ]; then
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
  UNMERGED="$(git log --all --not origin/main --oneline 2>/dev/null || true)"
  if [ -n "$UNMERGED" ]; then
    log "Note — commits present on non-main branches/worktrees:"
    printf '%s\n' "$UNMERGED" | sed 's/^/  /'
  fi

  if [ "$CHECK_ONLY" -eq 1 ]; then
    if [ "$HEAD_SHA" = "$LAST_SHA" ]; then
      log "Local deployment record matches HEAD ($SHORT_SHA); Azure traffic not queried."
    else
      log "Local deployment record differs from HEAD (${LAST_SHA:0:7} -> $SHORT_SHA); Azure traffic not queried."
    fi
    exit 0
  fi

  # Promotion must never publish source code or silently omit local edits from git archive.
  # The only deployable source is the reviewed commit already present on origin/main.
  git fetch origin main
  local REMOTE_MAIN_SHA
  REMOTE_MAIN_SHA="$(git rev-parse origin/main)"
  if [ "$HEAD_SHA" != "$REMOTE_MAIN_SHA" ]; then
    log "ERROR: HEAD ($SHORT_SHA) is not origin/main (${REMOTE_MAIN_SHA:0:7}); promote the reviewed main commit."
    exit 1
  fi

  local TARGET
  TARGET="$(az containerapp show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
    --query '{host:properties.configuration.ingress.fqdn,port:properties.configuration.ingress.targetPort,purpose:tags.purpose}' -o json)"
  APP_URL="$(printf '%s' "$TARGET" | python3 -c 'import json,sys; d=json.load(sys.stdin); assert d.get("purpose")=="mpa-dashboard-staging" and d.get("port")==8900 and d.get("host"), "Not the dashboard staging app"; print("https://"+d["host"])')"

  local IMAGE_TAG="${HEAD_SHA}"
  local FULL_IMAGE="${ACR_SERVER}/mpa-dashboard:${IMAGE_TAG}"

  served_revision() {
    az containerapp ingress traffic show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" -o json |
      python3 -c 'import json,sys; rules=json.load(sys.stdin); rules=rules.get("traffic",rules) if isinstance(rules,dict) else rules; active=[r for r in rules if r.get("weight")==100 and r.get("revisionName")]; print(active[0]["revisionName"] if len(rules)==1 and len(active)==1 else "")'
  }

  public_health() {
    curl -fsS --max-time 15 "${APP_URL%/}/healthz" |
      python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("ok") is True and d.get("buildSha")==sys.argv[1] else 1)' "$HEAD_SHA"
  }

  # A ready revision is not necessarily receiving public traffic in Multiple mode.
  if [ "$FORCE" -eq 0 ]; then
    local REMOTE_READY REMOTE_IMAGE REMOTE_HEALTH REMOTE_SERVED
    REMOTE_READY="$(az containerapp show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --query properties.latestReadyRevisionName -o tsv 2>/dev/null || true)"
    REMOTE_SERVED="$(served_revision)"
    REMOTE_IMAGE=""
    REMOTE_HEALTH=""
    if [ -n "$REMOTE_READY" ] && [ "$REMOTE_READY" = "$REMOTE_SERVED" ]; then
      REMOTE_HEALTH="$(az containerapp revision show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --revision "$REMOTE_READY" --query properties.healthState -o tsv 2>/dev/null || true)"
      REMOTE_IMAGE="$(az containerapp revision show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --revision "$REMOTE_READY" --query 'properties.template.containers[0].image' -o tsv 2>/dev/null || true)"
    fi
    if [ "$REMOTE_HEALTH" = "Healthy" ] && [ "$REMOTE_IMAGE" = "$FULL_IMAGE" ] && public_health; then
      NEW_REVISION="$REMOTE_READY"
      echo "$HEAD_SHA" > "$STATE_FILE"
      update_status "completed" 5 "Live and Healthy" "${APP_URL}"
      log "HEAD ($SHORT_SHA) is already live and Healthy on Azure (${REMOTE_READY}); synced local deploy state."
      exit 0
    fi
  fi

  # 1. Export clean committed HEAD snapshot so in-progress uncommitted edits never pollute tests or ACR builds
  update_status "running" 1 "Running unit tests" "Verifying local test suite..."
  BUILD_CTX_DIR="$(mktemp -d "${TMPDIR:-/tmp}/jarvis-deploy-ctx.XXXXXX")"
  git archive "$HEAD_SHA" | tar -x -C "$BUILD_CTX_DIR"

  log "Running unit tests against clean HEAD ($SHORT_SHA)..."
  TEST_HOME="$(mktemp -d "${TMPDIR:-/tmp}/jarvis-test-home.XXXXXX")"
  # Resolve host paths BEFORE HOME is pointed at the throwaway test home.
  local PW_BROWSERS="${PLAYWRIGHT_BROWSERS_PATH:-}"
  if [ -z "$PW_BROWSERS" ]; then
    if [ "$(uname -s)" = "Darwin" ]; then PW_BROWSERS="$HOME/Library/Caches/ms-playwright"
    else PW_BROWSERS="$HOME/.cache/ms-playwright"; fi
  fi
  # A host may keep a dedicated test interpreter (e.g. a venv with Playwright for the UI tests);
  # otherwise the system python3 is used, as before.
  local TEST_PYTHON="${XDG_DATA_HOME:-$HOME/.local/share}/my-personal-assistant/test-venv/bin/python3"
  [ -x "$TEST_PYTHON" ] || TEST_PYTHON="python3"
  log "Test interpreter: $TEST_PYTHON"
  (cd "$BUILD_CTX_DIR" && HOME="$TEST_HOME" HERMES_HOME="$TEST_HOME/.hermes" \
    PLAYWRIGHT_BROWSERS_PATH="$PW_BROWSERS" \
    "$TEST_PYTHON" -m unittest discover -s app -p 'test_*.py')

  # 2. The source was already published and verified above. Deployment never pushes git.
  update_status "running" 2 "Exporting clean git archive snapshot" "Prepared isolated build directory"

  # 3. Clean up stale ACR build tarballs to prevent local disk exhaustion (Errno 28)
  if [ -n "${TMPDIR:-}" ] && [ -d "${TMPDIR}" ]; then
    find "$TMPDIR" -maxdepth 1 -name 'build_archive_*.tar.gz' -mmin +10 -delete 2>/dev/null || true
  fi

  # 4. Build image in ACR from clean HEAD snapshot (skip if tag already built unless --force)
  local TAG_EXISTS
  TAG_EXISTS="$(az acr repository show-tags --name "$ACR_NAME" --repository mpa-dashboard --query "[?@=='${IMAGE_TAG}'] | length(@)" -o tsv 2>/dev/null || echo 0)"
  update_status "running" 3 "Building container image in ACR" "${FULL_IMAGE}"
  if [ "$FORCE" -eq 1 ] || [ "${TAG_EXISTS:-0}" = "0" ]; then
    log "Building container image ${FULL_IMAGE} in ACR (${ACR_NAME})..."
    az acr build \
      --registry "$ACR_NAME" \
      --resource-group "$ACR_RESOURCE_GROUP" \
      --image "mpa-dashboard:${IMAGE_TAG}" \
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

  # 5. Record the currently served revision before update. Staging runs in
  # multiple-revision mode; a healthy new revision does not automatically get traffic.
  local REVISION_MODE OLD_TRAFFIC_REVISION
  REVISION_MODE="$(az containerapp show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --query properties.configuration.activeRevisionsMode -o tsv)"
  if [ "$REVISION_MODE" != "Multiple" ]; then
    log "ERROR: expected Azure staging in Multiple revision mode, got $REVISION_MODE."
    exit 1
  fi
  OLD_TRAFFIC_REVISION="$(served_revision)"
  if [ -z "$OLD_TRAFFIC_REVISION" ]; then
    log "ERROR: staging must have one revision receiving 100% traffic before promotion."
    exit 1
  fi
  local REV_SUFFIX="jmc-${SHORT_SHA}"
  if az containerapp revision show --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" --revision "${APP_NAME}--${REV_SUFFIX}" --output none 2>/dev/null; then
    REV_SUFFIX="jmc-${SHORT_SHA}-t$(date -u +%H%M%S)"
  fi
  local NEW_REVISION="${APP_NAME}--${REV_SUFFIX}"

  # Hermes is stateful: stop the old writer and let its shutdown snapshot finish first.
  log "Stopping previous staging writer ${OLD_TRAFFIC_REVISION}..."
  az containerapp revision deactivate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
    --revision "$OLD_TRAFFIC_REVISION" --output none
  local STOPPED=0
  for attempt in $(seq 1 30); do
    if [ "$(az containerapp replica list --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$OLD_TRAFFIC_REVISION" --query 'length(@)' -o tsv)" = "0" ]; then
      STOPPED=1
      break
    fi
    sleep 2
  done
  if [ "$STOPPED" -ne 1 ]; then
    az containerapp revision activate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$OLD_TRAFFIC_REVISION" --output none
    log "ERROR: previous staging writer did not stop; promotion cancelled."
    exit 1
  fi

  update_status "running" 4 "Deploying revision to Azure Container Apps" "${NEW_REVISION}"
  log "Deploying revision ${NEW_REVISION} with image ${FULL_IMAGE}..."
  if ! az containerapp update \
    --name "$APP_NAME" \
    --resource-group "$RESOURCE_GROUP" \
    --image "$FULL_IMAGE" \
    --revision-suffix "$REV_SUFFIX" \
    --output none; then
    az containerapp revision deactivate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" --output none || true
    az containerapp revision activate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$OLD_TRAFFIC_REVISION" --output none
    update_status "failed" 4 "Azure revision update failed" "${APP_URL}" "Container App update failed; previous revision reactivated"
    exit 1
  fi

  # 6. Wait until Azure marks this exact revision ready. Traffic is still pinned
  # to the stopped previous revision; staging is unavailable during this handover.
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

    if [ "$HEALTH" = "Healthy" ] && [ "$LATEST_READY" = "$NEW_REVISION" ]; then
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
    az containerapp revision deactivate \
      --name "$APP_NAME" \
      --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" \
      --output none || true
    az containerapp revision activate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$OLD_TRAFFIC_REVISION" --output none
    exit 1
  fi

  log "Switching staging traffic from ${OLD_TRAFFIC_REVISION} to ${NEW_REVISION}..."
  if ! az containerapp ingress traffic set --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
    --revision-weight "${NEW_REVISION}=100" --output none; then
    log "ERROR: staging traffic switch failed; restoring ${OLD_TRAFFIC_REVISION}."
    az containerapp revision deactivate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" --output none || true
    az containerapp revision activate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$OLD_TRAFFIC_REVISION" --output none
    az containerapp ingress traffic set --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision-weight "${OLD_TRAFFIC_REVISION}=100" --output none || true
    update_status "failed" 5 "Traffic switch failed" "${APP_URL}" "Could not switch staging traffic"
    exit 1
  fi
  local PUBLIC_HEALTHY=0 SERVED_REVISION
  for attempt in $(seq 1 10); do
    SERVED_REVISION="$(served_revision || true)"
    if [ "$SERVED_REVISION" = "$NEW_REVISION" ] && public_health; then
      PUBLIC_HEALTHY=1
      break
    fi
    sleep 3
  done
  if [ "$PUBLIC_HEALTHY" -ne 1 ]; then
    log "ERROR: public staging health failed after traffic switch; restoring ${OLD_TRAFFIC_REVISION}."
    az containerapp revision deactivate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" --output none || true
    az containerapp revision activate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$OLD_TRAFFIC_REVISION" --output none
    if ! az containerapp ingress traffic set --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision-weight "${OLD_TRAFFIC_REVISION}=100" --output none; then
      update_status "failed" 5 "Rollback needs attention" "${APP_URL}" "Public health failed and previous traffic could not be restored"
      log "CRITICAL: previous traffic could not be restored automatically."
      exit 1
    fi
    az containerapp revision deactivate --name "$APP_NAME" --resource-group "$RESOURCE_GROUP" \
      --revision "$NEW_REVISION" --output none || true
    update_status "failed" 5 "Public health failed; previous traffic restored" "${APP_URL}" "Public health check failed after traffic switch"
    exit 1
  fi

  echo "$HEAD_SHA" > "$STATE_FILE"
  update_status "completed" 5 "Live and Healthy" "${APP_URL}"
  log "SUCCESS: ${NEW_REVISION} (${FULL_IMAGE}) is live and Healthy at ${APP_URL}"
}

main "$@"
exit $?
