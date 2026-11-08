#!/usr/bin/env bash
set -euo pipefail

SOURCE_HERMES_HOME="${JARVIS_SOURCE_HERMES_HOME:-${HOME}/.hermes}"
HERMES_HOME="${HERMES_HOME:-${HOME}/.my-personal-assistant/hermes}"

if [[ "${SOURCE_HERMES_HOME}" == "${HERMES_HOME}" ]]; then
  echo "Refusing to use the original Hermes home as the local copy." >&2
  exit 2
fi

if [[ -e "${HERMES_HOME}" ]]; then
  echo "Dedicated Hermes home already exists; leaving it unchanged."
  exit 0
fi

mkdir -p "${HERMES_HOME}"
if [[ -d "${SOURCE_HERMES_HOME}" ]]; then
  rsync -a \
    --exclude="/hermes-agent/" \
    --exclude="/installs/" \
    --exclude="/tools/" \
    --exclude="/runtime/" \
    --exclude="/gateway*" \
    --exclude="*.pid" \
    --exclude="*.sock" \
    --exclude="*.lock" \
    --exclude="*.db*" \
    --exclude="*.sqlite*" \
    --exclude="*.log" \
    --exclude="/logs/" \
    --exclude="/backups/" \
    --exclude="/cache/" \
    --exclude="/audio_cache/" \
    --exclude="/image_cache/" \
    --exclude="/sessions/" \
    --exclude="/terminal-sessions/" \
    --exclude="/telemetry/" \
    --exclude="/sandboxes/" \
    --exclude="/pending_messages/" \
    --exclude="/plugin-update-checks/" \
    --exclude="/models_dev_cache.json" \
    --exclude="/provider_models_cache.json" \
    "${SOURCE_HERMES_HOME}/" "${HERMES_HOME}/"
fi

chmod 700 "${HERMES_HOME}"
find "${HERMES_HOME}" -type f \( -name ".env" -o -name "auth.json" \) -exec chmod 600 {} +
echo "Dedicated Hermes home initialized at ${HERMES_HOME}."
