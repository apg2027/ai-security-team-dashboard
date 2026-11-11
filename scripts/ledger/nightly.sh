#!/bin/bash
# Nightly ledger refresh (launchd: com.scylax.ledger-check). Rewrites the ledger's generated facts block, then checks
# it; when a credential is due within 14 days, or the refresh failed, shows a macOS notification. Reads names and
# dates only, never a secret value.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
PAGE="$HOME/LLM Wiki/wiki/scylax-security-dashboard-ledger.md"
echo "== $(date '+%Y-%m-%d %H:%M:%S')"
if ! /usr/bin/python3 "$HERE/facts.py" --write "$PAGE"; then
  osascript -e 'display notification "The ledger facts could not be refreshed. See ~/Library/Logs/scylax-ledger.log" with title "Scylax ledger"'
  exit 1
fi
out="$(/usr/bin/python3 "$HERE/facts.py" --check "$PAGE")"; code=$?
[ -n "$out" ] && echo "$out"
if [ $code -ne 0 ]; then
  msg="$(printf '%s' "$out" | head -1 | tr '"' "'")"
  osascript -e "display notification \"${msg:-Check the ledger.}\" with title \"Scylax ledger\""
fi
exit 0
