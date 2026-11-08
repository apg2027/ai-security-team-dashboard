#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export HERMES_HOME="${HOME}/.my-personal-assistant/hermes"
export HERMES_SOURCE="${HOME}/.my-personal-assistant/hermes/hermes-agent"
export JMC_HERMES_BIN="${ROOT}/scripts/local-bin/hermes"
export JMC_LOCAL_BIN="${ROOT}/scripts/local-bin"
export ZDOTDIR="${ROOT}/scripts/shell"
export JMC_REPOSITORY_PATH="${JMC_REPOSITORY_PATH:-${ROOT}}"
export JMC_DEVELOPMENT_DIR="${JMC_DEVELOPMENT_DIR:-${HOME}/.local/share/my-personal-assistant/development}"
export JMC_PORT="${JMC_PORT:-8898}"
export JMC_VOICE_PORT="${JMC_VOICE_PORT:-8768}"
export JMC_NO_TELEGRAM="${JMC_NO_TELEGRAM:-1}"
export PATH="${JMC_LOCAL_BIN}:${HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"

"${ROOT}/scripts/bootstrap-local-hermes.sh"
bash "${ROOT}/scripts/setup-local-runtime.sh"
export JMC_HERMES_PYTHON="$(cd "$HERMES_SOURCE" && python3 -c 'from pathlib import Path; from pm.environments import project_python; print(project_python(Path.cwd()))')"
cd "${ROOT}/app"
exec python3 server.py
