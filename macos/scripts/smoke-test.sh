#!/usr/bin/env bash
# Launches the built app on a spare port and checks the lifecycle end to end:
#   1. the app starts its own backend and it becomes healthy
#   2. a second copy exits without starting another backend (single instance)
#   3. SIGTERM to the app stops the backend it started and frees the port
# It never touches a backend it did not start.
# build-app.sh removes the loose .app after zipping, so build with MPA_KEEP_BUILD_APP=1 before running this.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="$HERE/build/SCYLAX - AI Security Dashboard.app"
BIN="$APP/Contents/MacOS/MyPersonalAssistant"
PORT="${MPA_PORT:-8897}"
SUPPORT="$HOME/Library/Application Support/My Personal Assistant"
PIDFILE="$SUPPORT/backend.pid"
FAILURES=0

pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; FAILURES=$((FAILURES + 1)); }

healthy() { curl -s -m 2 "http://127.0.0.1:$PORT/healthz" | grep -q '"ok": true'; }
port_open() { lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; }
# PIDs of server.py processes listening on OUR port only. The user's dashboard is a different
# port and must not affect the count.
server_pids() { lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | sort -u | tr '\n' ' '; }

[[ -x "$BIN" ]] || { echo "Build first: macos/scripts/build-app.sh"; exit 2; }
if port_open; then
  echo "Port $PORT is already in use; set MPA_PORT to a free port. Nothing was started."
  exit 2
fi

echo "==> Launch 1"
MPA_PORT="$PORT" "$BIN" >/dev/null 2>&1 &
APP_PID=$!
deadline=$((SECONDS + 90))
until healthy || (( SECONDS >= deadline )); do sleep 1; done
if healthy; then pass "backend healthy on 127.0.0.1:$PORT"; else fail "backend never became healthy"; fi

BACKEND_PID="$(cat "$PIDFILE" 2>/dev/null || true)"
if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
  pass "backend pid $BACKEND_PID recorded by the app"
else
  fail "no live backend pid recorded"
fi

ROOT_BODY="$(curl -s -m 3 "http://127.0.0.1:$PORT/" | head -c 200)"
if [[ "$ROOT_BODY" == *"<!DOCTYPE html>"* ]]; then
  pass "dashboard HTML served at /"
else
  fail "dashboard HTML not served at /"
fi

echo "==> Launch 2 (single instance)"
before="$(server_pids)"
MPA_PORT="$PORT" "$BIN" >/dev/null 2>&1 &
SECOND_PID=$!
sleep 4
if kill -0 "$SECOND_PID" 2>/dev/null; then
  kill -9 "$SECOND_PID" 2>/dev/null
  fail "second copy stayed running"
else
  pass "second copy exited"
fi
after="$(server_pids)"
if [[ "$before" == "$after" ]]; then
  pass "second copy started no backend (listeners unchanged: $after)"
else
  fail "listeners changed from [$before] to [$after]"
fi

echo "==> Quit"
kill -TERM "$APP_PID" 2>/dev/null
for _ in $(seq 1 60); do kill -0 "$APP_PID" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$APP_PID" 2>/dev/null; then
  fail "app did not exit on SIGTERM"
else
  pass "app exited on SIGTERM"
fi
if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
  fail "backend $BACKEND_PID still running after quit"
else
  pass "managed backend stopped"
fi
if port_open; then fail "port $PORT still listening after quit"; else pass "port $PORT released"; fi

echo "==> Result: $FAILURES failure(s)"
exit "$FAILURES"
