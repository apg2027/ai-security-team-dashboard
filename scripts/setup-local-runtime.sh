#!/usr/bin/env bash
set -euo pipefail
export HERMES_HOME="${HOME}/.my-personal-assistant/hermes"
SOURCE="${HOME}/.hermes/hermes-agent"
TARGET="${HERMES_HOME}/hermes-agent"
if [[ ! -f "${TARGET}/hermes" ]]; then
  mkdir -p "${TARGET}"
  rsync -a --exclude=.git --exclude=.venv --exclude=venv \
    --exclude=.hermes --exclude=.hermes-runtime --exclude=node_modules \
    --exclude=__pycache__ --exclude=.pytest_cache "${SOURCE}/" "${TARGET}/"
  python3 "${TARGET}/hermes" pm repair
fi
