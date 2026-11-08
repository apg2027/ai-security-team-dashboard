#!/usr/bin/env bash
# ── SCYLAX Mission Control — one-click launcher (macOS / Linux) ──
# The dashboard is bound to 127.0.0.1:__PORT__ and is never exposed to the internet, so
# reaching it from another computer needs an SSH tunnel. Reaching it from the machine it
# runs on needs nothing at all.
#
# This file is written for BOTH cases and works out which one it is in, because it is
# handed to buyers in both: a Mac install puts it on the very machine the dashboard runs
# on, where opening an SSH tunnel to yourself fails unless Remote Login is switched on
# (it is off by default on macOS) — so buyers saw an SSH error for a dashboard that was
# already working.
#
# FIRST TIME on Linux: chmod +x Dashboard.command, then ./Dashboard.command
# On macOS: double-click it.
SSH_TARGET="{{SSH_TARGET}}"
PORT=__PORT__
URL="http://localhost:${PORT}"

_open() { open "$URL" 2>/dev/null || xdg-open "$URL" 2>/dev/null || echo "Open $URL in your browser."; }

# Already answering here? Then this IS the machine, and a tunnel would be a detour.
if curl -s -o /dev/null --max-time 2 "$URL" 2>/dev/null; then
  echo "SCYLAX is running on this machine: $URL"
  _open
  exit 0
fi

# Not answering - but is this the machine it lives on? Liveness alone was the whole test, so a
# Mac whose dashboard was merely STOPPED opened an SSH tunnel to itself (which succeeds when
# Remote Login is on) and then printed a cheerful URL for a port with nothing behind it.
_target_host="${SSH_TARGET##*@}"
if [ -n "$_target_host" ] && { [ "$_target_host" = "$(hostname 2>/dev/null)" ] \
     || [ "$_target_host" = "$(hostname -s 2>/dev/null)" ] \
     || [ "$_target_host" = "localhost" ] || [ "$_target_host" = "127.0.0.1" ]; }; then
  echo "SCYLAX lives on this machine, but nothing is answering on port ${PORT}."
  echo "It is not running. Start it with:"
  # one command: the one for the machine this is running on. Printing both and leaving the
  # reader to work out which is theirs is how a bare "systemctl" ended up in a file that
  # ships to Macs untranslated.
  if [ "$(uname -s)" = "Darwin" ]; then
    echo "  launchctl kickstart -k gui/\$(id -u)/com.komputermechanic.my-personal-assistant"
  else
    echo "  systemctl --user restart jarvis-mission-control"
  fi
  echo "Then run this again."
  exit 1
fi

echo "Opening secure tunnel to $SSH_TARGET ..."
ssh -N -L "${PORT}:127.0.0.1:${PORT}" "$SSH_TARGET" &
TUNNEL_PID=$!
trap 'echo; echo "Closing tunnel."; kill $TUNNEL_PID 2>/dev/null' EXIT INT TERM
sleep 2
if ! kill -0 "$TUNNEL_PID" 2>/dev/null; then
  echo
  echo "The tunnel did not open. That usually means one of:"
  echo "  • $SSH_TARGET does not accept SSH from here (on a Mac: System Settings →"
  echo "    General → Sharing → Remote Login)"
  echo "  • the address or your key has changed"
  echo "If the dashboard runs on THIS machine, it may simply not be started yet."
  exit 1
fi
# The tunnel being UP is not the dashboard being up. Check the far end before saying so.
if curl -s -o /dev/null --max-time 5 "$URL" 2>/dev/null; then
  echo "SCYLAX: $URL   (close this window to drop the tunnel)"
  _open
else
  echo "The tunnel to $SSH_TARGET is open, but nothing is answering on port ${PORT} there."
  echo "The dashboard is probably not running on that machine."
fi
wait $TUNNEL_PID
