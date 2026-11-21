#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_dir/app"
test_home="$(mktemp -d "${TMPDIR:-/tmp}/jarvis-test-home.XXXXXX")"
trap 'rm -rf "$test_home"' EXIT
HOME="$test_home" HERMES_HOME="$test_home/.hermes" \
  PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-${HOME}/Library/Caches/ms-playwright}" \
  python3 -m unittest discover -p 'test_*.py'
port="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"
JMC_PORT="$port" python3 server.py >"${TMPDIR:-/tmp}/jarvis-check-$port.log" 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; rm -rf "$test_home"' EXIT
for _ in $(seq 1 50); do
  if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then break; fi
  sleep .1
done
BASE_URL="http://127.0.0.1:$port" npm test
if [ -f test_work_board_search_ui.cjs ]; then
  BASE_URL="http://127.0.0.1:$port" node test_work_board_search_ui.cjs
fi
