#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# This is a deliberate release action. The deploy script checks that HEAD is
# clean, already on origin/main, tested, and then deploys an immutable SHA image.
exec bash "$ROOT/scripts/deploy-azure.sh" "$@"
