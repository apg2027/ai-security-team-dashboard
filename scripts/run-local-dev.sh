#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export HERMES_HOME="${HERMES_HOME:-${HOME}/.my-personal-assistant/hermes}"
export HERMES_SOURCE="${HERMES_SOURCE:-${HOME}/.hermes/hermes-agent}"
export JMC_REPOSITORY_PATH="${JMC_REPOSITORY_PATH:-${ROOT}}"
export JMC_DEVELOPMENT_DIR="${JMC_DEVELOPMENT_DIR:-${HOME}/.local/share/my-personal-assistant/development}"
export JMC_PORT="${JMC_PORT:-8898}"
export JMC_VOICE_PORT="${JMC_VOICE_PORT:-8768}"
export JMC_NO_TELEGRAM="${JMC_NO_TELEGRAM:-1}"
export PATH="${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"

"${ROOT}/scripts/bootstrap-local-hermes.sh"
cd "${ROOT}/app"
exec python3 server.py