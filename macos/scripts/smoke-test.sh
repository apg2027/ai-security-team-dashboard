#!/usr/bin/env bash
# Check that the installed desktop shell and browser use the same source dashboard.
set -euo pipefail

APP="$HOME/Applications/AI Security Team Dashboard.app"
if [[ ! -d "$APP" ]]; then
  APP="$HOME/Applications/SCYLAX - AI Security Dashboard.app"
fi
test -x "$APP/Contents/MacOS/MyPersonalAssistant"
test ! -d "$APP/Contents/Resources/runtime"
codesign --verify --deep --strict "$APP"

health="$(curl --fail --silent --show-error http://127.0.0.1:8898/healthz)"
printf '%s' "$health" | python3 -c 'import json,sys; h=json.load(sys.stdin); assert h["ok"] is True and h["runtime"] == "source"'

if lsof -nP -iTCP:8911 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Old packaged dashboard is still listening on 8911" >&2
  exit 1
fi
if lsof -nP -iTCP:8931 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Old packaged gateway is still listening on 8931" >&2
  exit 1
fi
echo "PASS desktop app uses the source dashboard on 8898; no packaged dashboard or gateway is running"
