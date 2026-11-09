#!/usr/bin/env bash
# Assembles the self-contained runtime that ships inside the app bundle:
#
#   runtime/python/            pinned standalone CPython (PM "python-3.14.7" tool, relocatable)
#   runtime/site-packages/     exact versions from Hermes' uv.lock (extras: all), no resolution at install
#   runtime/backend/app/       the dashboard backend (server.py et al.), no data, no secrets
#   runtime/backend/hermes-agent/  Hermes source, dev-only directories removed
#   runtime/backend/bin/hermes     relocatable launcher: resolves its own location, no shell dotfiles
#   runtime/MANIFEST.json      versions, hashes, and what was excluded
#
# Nothing here reads ~/.hermes, Homebrew, or the Desktop checkout at run time. Those paths are only
# used at build time, and the build records their hashes so the result is reproducible to audit.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
OUT="${MPA_RUNTIME_OUT:-$HERE/build/runtime}"

PM_TOOLS="${MPA_PM_TOOLS:-$HOME/.my-personal-assistant/hermes/tools}"
HERMES_SRC="${MPA_HERMES_SOURCE:-$HOME/.my-personal-assistant/hermes/hermes-agent}"
PY_TOOL="$(ls -d "$PM_TOOLS"/python-3.14.7+*-darwin-arm64 2>/dev/null | head -1)"
UV="$(ls "$PM_TOOLS"/uv-0.13.5-darwin-arm64/uv 2>/dev/null | head -1)"

PY_VERSION_PIN="3.14.7"
UV_VERSION_PIN="0.13.5"

[[ -n "$PY_TOOL" && -x "$PY_TOOL/bin/python3.14" ]] || { echo "Pinned Python not found under $PM_TOOLS" >&2; exit 2; }
[[ -x "$UV" ]] || { echo "Pinned uv $UV_VERSION_PIN not found under $PM_TOOLS" >&2; exit 2; }
[[ -f "$HERMES_SRC/uv.lock" && -f "$HERMES_SRC/hermes" ]] || { echo "Hermes source not found at $HERMES_SRC" >&2; exit 2; }

"$PY_TOOL/bin/python3.14" -c 'import sys; assert sys.version_info[:3] == (3,14,7), sys.version' \
  || { echo "Python is not $PY_VERSION_PIN" >&2; exit 2; }
"$UV" --version | grep -q "uv $UV_VERSION_PIN " || { echo "uv is not $UV_VERSION_PIN" >&2; exit 2; }

echo "==> Cleaning $OUT"
[[ -d "$OUT" ]] && find "$OUT" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
mkdir -p "$OUT/backend/bin"

echo "==> Copying pinned Python ($PY_VERSION_PIN)"
mkdir -p "$OUT/python"
rsync -a --exclude 'lib/python3.14/test/' --exclude 'lib/python3.14/idlelib/' \
  --exclude 'lib/python3.14/tkinter/' --exclude 'share/' --exclude '__pycache__/' \
  "$PY_TOOL/" "$OUT/python/"
# Standalone builds carry their own libs; refuse any absolute dependency on Homebrew or a home dir.
PY_BIN="$OUT/python/bin/python3.14"
if otool -L "$PY_BIN" | tail -n +2 | grep -Ev '^\s+(/usr/lib/|/System/)' | grep -q .; then
  echo "Python links non-system libraries:" >&2; otool -L "$PY_BIN" >&2; exit 3
fi

echo "==> Copying Hermes source (dev-only directories removed)"
mkdir -p "$OUT/backend/hermes-agent"
rsync -a \
  --exclude '/apps/' --exclude '/contributors/' --exclude '/evals/' --exclude '/docker/' \
  --exclude '/.github/' --exclude '/tests/' --exclude '/tests-js/' --exclude '/website/' \
  --exclude '/ui-tui/' --exclude '/nix/' --exclude '/.ruff_cache/' --exclude '/.venv/' \
  --exclude '/venv/' --exclude '/.hermes-runtime/' --exclude '/hermes_agent.egg-info/' \
  --exclude '__pycache__/' --exclude '*.pyc' --exclude '.pytest_cache/' \
  --exclude '/.bytecode-fingerprint' --exclude '/.coderabbit.yaml' --exclude '/CONTRIBUTING*' \
  --exclude '/.dockerignore' --exclude '/.envrc' --exclude '/.env' --exclude '/.env.*' \
  --exclude '/auth.json' --exclude '/state.db*' --exclude '*.db' --exclude '*.log' \
  "$HERMES_SRC/" "$OUT/backend/hermes-agent/"
find "$OUT/backend/hermes-agent" -name '.env' -o -name 'auth.json' | grep . && { echo "secret file leaked into runtime" >&2; exit 4; } || true

echo "==> Building the Jobs Manager UI"
"$REPO/scripts/build-jobsmgr.sh"

echo "==> Copying dashboard backend"
rsync -a \
  --exclude '__pycache__/' --exclude '*.pyc' --exclude 'test_*.py' --exclude 'node_modules/' \
  --exclude '/data/' --exclude '*.db' --exclude '*.db-*' --exclude '.jmc-token' --exclude '*.log' \
  --exclude 'agent-logs.db' --exclude '.env' --exclude '.env.*' --exclude '/package-lock.json' \
  "$REPO/app/" "$OUT/backend/app/"

echo "==> Copying the mail, calendar and GitHub pollers"
mkdir -p "$OUT/backend/personal"
cp "$REPO/personal/comms-poll.py" "$REPO/personal/github-poll.py" "$OUT/backend/personal/"

echo "==> Installing exact locked dependencies (uv.lock, extras: all)"
REQS="$OUT/requirements.lock.txt"
(cd "$HERMES_SRC" && "$UV" export --frozen --no-hashes --extra all --no-emit-project --no-header > "$REQS")
[[ -s "$REQS" ]] || { echo "uv export produced nothing" >&2; exit 5; }
mkdir -p "$OUT/site-packages"
UV_PYTHON_DOWNLOADS=never "$UV" pip install --quiet --no-deps --no-compile \
  --python "$PY_BIN" --target "$OUT/site-packages" -r "$REQS" -r "$HERE/runtime-requirements.txt" \
  -r "$HERE/voice-requirements.txt"

echo "==> Bundling the voice engine (server + Piper voices)"
mkdir -p "$OUT/backend/voice/models" "$OUT/backend/voice/cache"
cp "$HERE/voice/voice-server.py" "$OUT/backend/voice/voice-server.py"
VOICE_SRC="${MPA_VOICE_MODELS:-$HOME/scylax-voice/models}"
for voice in en_GB-alan-medium en_GB-alba-medium en_GB-northern_english_male-medium en_US-ryan-medium; do
  for ext in onnx onnx.json; do
    [[ -f "$VOICE_SRC/$voice.$ext" ]] || { echo "missing voice $voice.$ext in $VOICE_SRC" >&2; exit 6; }
    cp "$VOICE_SRC/$voice.$ext" "$OUT/backend/voice/models/$voice.$ext"
  done
done

echo "==> Writing relocatable launcher"
cat > "$OUT/backend/bin/hermes" <<'LAUNCHER'
#!/bin/sh
# Packaged Hermes CLI. Resolves its own location, so the app bundle can move. Ignores ~/.hermes,
# user site-packages, and shell dotfiles. HERMES_HOME is set by the app (Application Support).
HERE="$(cd "$(dirname "$0")/../.." && pwd -P)"
export PYTHONNOUSERSITE=1
export PYTHONDONTWRITEBYTECODE=1
export PYTHONPATH="$HERE/site-packages:$HERE/backend/hermes-agent"
export HERMES_SOURCE="$HERE/backend/hermes-agent"
exec "$HERE/python/bin/python3.14" -B "$HERE/backend/hermes-agent/hermes" "$@"
LAUNCHER
chmod 755 "$OUT/backend/bin/hermes"

echo "==> Writing manifest"
HERMES_TREE_HASH="$(cd "$OUT/backend/hermes-agent" && find . -type f ! -name '*.pyc' | sort | xargs shasum -a 256 | shasum -a 256 | cut -d' ' -f1)"
LOCK_HASH="$(shasum -a 256 "$HERMES_SRC/uv.lock" | cut -d' ' -f1)"
PY_HASH="$(shasum -a 256 "$PY_BIN" | cut -d' ' -f1)"
REQ_COUNT="$(grep -c '==' "$REQS" || true)"
cat > "$OUT/MANIFEST.json" <<JSON
{
  "python": { "version": "$PY_VERSION_PIN", "source": "PM tool python-3.14.7 (standalone, relocatable)", "binarySha256": "$PY_HASH" },
  "uv": { "version": "$UV_VERSION_PIN", "build_only": true },
  "hermes": { "treeSha256": "$HERMES_TREE_HASH", "lockSha256": "$LOCK_HASH", "lockedPackages": $REQ_COUNT },
  "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON
echo "==> Runtime ready: $OUT ($(du -sh "$OUT" | cut -f1))"
