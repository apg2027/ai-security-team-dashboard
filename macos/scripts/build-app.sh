#!/usr/bin/env bash
# Preserve the usual build entry point; the desktop app now wraps the source dashboard.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "$HERE/build-source-app.sh" "$@"
