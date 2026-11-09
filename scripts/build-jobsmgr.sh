#!/usr/bin/env bash
# Builds the Jobs Manager UI (apps/jobsmgr, from Alfred) into app/jobsmgr_static, which server.py serves
# under /jobsmgr/. The output is not committed; build-runtime.sh runs this for the packaged app.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO/apps/jobsmgr"
OUT="$REPO/app/jobsmgr_static"

cd "$SRC"
if [[ ! node_modules/.package-lock.json -nt package-lock.json ]]; then
  npm ci --no-audit --no-fund
fi
NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_BASE_PATH=/jobsmgr NEXT_PUBLIC_ENABLE_MAGIC_UPLOAD=true npm run build

mkdir -p "$OUT"
rsync -a --delete "$SRC/out/" "$OUT/"
echo "Jobs Manager built into $OUT"
