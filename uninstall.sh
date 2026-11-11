#!/usr/bin/env bash
# =============================================================================
#  SCYLAX MISSION CONTROL — Uninstaller
#
#  Removes what the installer created: the crew profiles, the dashboard, the
#  local voice, the services and the Telegram routing plugin. NEVER touches
#  Hermes itself, your model login, or your bot token — after this, the machine
#  is back to a plain working Hermes, ready to re-install any time.
#
#  Works on Linux (systemd or not) and macOS (launchd). Asks before each
#  destructive group; JMC_YES=1 answers yes to everything.
# =============================================================================
set -uo pipefail
HH="${HERMES_HOME:-$HOME/.hermes}"
# Where this box keeps the launcher: per-user installs use ~/.local/bin, root installs the
# FHS layout. Resolved here because the cron cleanup below has to call it.
HERMES_BIN="$(command -v hermes 2>/dev/null || true)"
[ -x "$HERMES_BIN" ] || HERMES_BIN="$HOME/.local/bin/hermes"
[ -x "$HERMES_BIN" ] || HERMES_BIN="/usr/local/bin/hermes"
PROJECT="${JMC_DIR:-$HOME/jarvis-mission-control}"
VOICE_DIR="${JMC_VOICE_DIR:-$HOME/jarvis-voice}"
say(){ printf '  %s\n' "$*"; }
yes_to(){ [ -n "${JMC_YES:-}" ] && return 0
  # The prompt goes to STDERR (bash's `read -p` always does), so the old `2>/dev/null` here
  # silently ate every question and the uninstaller looked like it had hung.
  local a=""; printf '  %s [y/N]: ' "$1" > /dev/tty 2>/dev/null || printf '  %s [y/N]: ' "$1"
  read -r a </dev/tty 2>/dev/null || a=""
  case "$a" in y|Y|yes|YES|Yes) return 0 ;; *) return 1 ;; esac; }

echo
say "SCYLAX Mission Control — uninstall"
say "Hermes, your model login and your bot token are NOT touched."
echo

# ---- 1. stop and remove the services (whatever kind this box uses) ----------
if [ "$(uname -s)" = "Darwin" ]; then
  for lbl in com.komputermechanic.jarvis-mission-control com.komputermechanic.jarvis-voice \
             com.komputermechanic.hermes-gateway; do
    launchctl bootout "gui/$(id -u)/$lbl" >/dev/null 2>&1 || true
    rm -f "$HOME/Library/LaunchAgents/$lbl.plist" 2>/dev/null || true
  done
  say "launchd services removed"
else
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=/run/user/$(id -u)/bus}"
  for u in jarvis-mission-control jarvis-voice; do
    systemctl --user stop "$u.service" >/dev/null 2>&1 || true
    systemctl --user disable "$u.service" >/dev/null 2>&1 || true
    rm -f "$HOME/.config/systemd/user/$u.service" 2>/dev/null || true
  done
  systemctl --user daemon-reload >/dev/null 2>&1 || true
  # the no-systemd fallback: its @reboot cron entries and any running processes
  if command -v crontab >/dev/null 2>&1; then
    crontab -l 2>/dev/null | grep -v "# jarvis-managed-reboot" | crontab - 2>/dev/null || true
  fi
  say "services and @reboot entries removed"
fi

# ---- standing orders the crew created --------------------------------------
# These live in Hermes' own scheduler, not ours, so removing our services leaves them
# ARMED: a job owned by an agent that no longer exists, referencing a dashboard that is
# gone, still firing every morning. Name them and let the buyer decide - deleting a
# schedule someone may depend on is not ours to do silently.
# EVERY profile's jobs, not just the default agent's. A standing order a buyer asked SCOUT or
# ASSISTANT for lives in profiles/<name>/cron/jobs.json, which is exactly the normal case - and
# it was being rm -rf'd with the profile, unnamed and unoffered.
_CRON_FILES="$HH/cron/jobs.json"
for _p in orchestrator scout scribe reach dev research assistant; do
  [ -s "$HH/profiles/$_p/cron/jobs.json" ] && _CRON_FILES="$_CRON_FILES $HH/profiles/$_p/cron/jobs.json"
done
if [ -n "$(ls -A $_CRON_FILES 2>/dev/null)" ]; then
  _CRON_LIST="$(python3 - $_CRON_FILES <<'PY' 2>/dev/null || true
import json, sys
jobs = []
for path in sys.argv[1:]:
    try:
        raw = json.load(open(path))
    except Exception:
        continue
    jobs.extend(raw if isinstance(raw, list) else (raw.get("jobs") or []))
for j in jobs:
    if not isinstance(j, dict):
        continue
    if str(j.get("enabled", True)).lower() in ("false", "0"):
        continue
    print("%s|%s|%s" % (j.get("id", "?"), j.get("schedule") or j.get("cron") or "?",
                        (j.get("name") or j.get("prompt") or "")[:60].replace("\n", " ")))
PY
)"
  if [ -n "${_CRON_LIST:-}" ]; then
    say ""
    say "Your crew created these standing orders, and they are still scheduled:"
    printf '%s\n' "$_CRON_LIST" | while IFS='|' read -r _id _sched _what; do
      [ -n "$_id" ] && say "  - $_what  ($_sched)   id $_id"
    done
    if yes_to "Remove them too?"; then
      printf '%s\n' "$_CRON_LIST" | while IFS='|' read -r _id _rest; do
        [ -n "$_id" ] && "$HERMES_BIN" cron remove "$_id" >/dev/null 2>&1 || true
      done
      say "standing orders removed"
    else
      say "left in place — 'hermes cron list' shows them, 'hermes cron remove <id>' deletes one"
    fi
  fi
fi
pkill -f "$PROJECT/server.py" 2>/dev/null || true
pkill -f "$VOICE_DIR/voice-server.py" 2>/dev/null || true

# ---- 2. the dashboard and the voice ----------------------------------------
if yes_to "Remove the dashboard ($PROJECT) and the voice ($VOICE_DIR)?"; then
  rm -rf "$PROJECT" "$VOICE_DIR"
  say "removed $PROJECT and $VOICE_DIR"
else
  say "kept the dashboard and voice directories"
fi

# ---- 3. the crew profiles (SCYLAX's identity on the default profile) --------
if yes_to "Remove the crew profiles (dev, research, assistant) and the SCYLAX identity?"; then
  for a in dev research assistant; do rm -rf "$HH/profiles/$a" 2>/dev/null || true; done
  rmdir "$HH/profiles" 2>/dev/null || true
  # our memory block out of every MEMORY.md, surgically - agents' own memories stay
  for m in "$HH/memories/MEMORY.md"; do
    [ -f "$m" ] && python3 - "$m" <<'PY' 2>/dev/null || true
import re, sys
p = sys.argv[1]; t = open(p).read()
t = re.sub(r"<!-- jarvis-crew-memory START -->.*?<!-- jarvis-crew-memory END -->\n?", "", t, flags=re.S)
open(p, "w").write(t)
PY
    # If our block was the ONLY thing in it, what is left is an empty file that this uninstall
    # created the moment it wrote it back. Removing our own leftover is not touching their data.
    [ -f "$m" ] && [ ! -s "$m" ] && rm -f "$m" 2>/dev/null || true
  done

  # USER.md: the single "Owner: <name>" line is ours - this installer wrote it, and it survived
  # every uninstall so far, leaving the next install (and any other Hermes tool) reading a name
  # from a product that is no longer here. Anything more than that line is the buyer's own note
  # and is left exactly as it is.
  _uf="$HH/memories/USER.md"
  if [ -f "$_uf" ]; then
    if [ "$(grep -c '[^[:space:]]' "$_uf" 2>/dev/null || echo 9)" = "1" ] \
       && grep -qE '^[[:space:]]*Owner:' "$_uf" 2>/dev/null; then
      rm -f "$_uf"
      say "removed the USER.md this installer wrote (just the Owner line)"
    else
      say "kept your USER.md (it has your own notes in it)"
    fi
  fi
  rmdir "$HH/memories" 2>/dev/null || true

  # THE DEFAULT AGENT'S IDENTITY. Removing the three specialists but leaving SCYLAX's SOUL.md
  # in place is not an uninstall: the default agent still introduces itself as your chief of
  # staff, and the next install trips its own existing-setup guard and refuses to run
  # unattended. Two cases, and the difference matters:
  #   * the file is ENTIRELY ours (carries the jarvis-managed marker) -> take it away, and say
  #     what that means: Hermes falls back to its built-in persona.
  #   * we only APPENDED a briefing to the buyer's own SOUL -> strip exactly that block and
  #     leave every word they wrote.
  SOUL="$HH/SOUL.md"
  if [ -f "$SOUL" ]; then
    if grep -q "jarvis-added-briefing" "$SOUL" 2>/dev/null; then
      python3 - "$SOUL" <<'PY' 2>/dev/null && say "stripped the SCYLAX briefing from your own SOUL.md (your text kept)" || true
import re, sys
p = sys.argv[1]; t = open(p).read()
t = re.sub(r"\n*<!-- jarvis-added-briefing:.*", "", t, flags=re.S)
open(p, "w").write(t.rstrip() + "\n")
PY
    elif grep -q "jarvis-managed" "$SOUL" 2>/dev/null; then
      # A copy is only worth keeping when it is the ONLY copy. When SOUL.md.pre-jarvis exists we
      # are about to put the buyer's own file back, so ours is landfill - and it was being
      # written unconditionally, leaving a file behind on an uninstall whose whole promise is
      # that nothing is left behind.
      [ -s "$SOUL.pre-jarvis" ] || cp "$SOUL" "$SOUL.jarvis-uninstall.bak" 2>/dev/null || true
      # Is the "before" copy actually theirs? A .pre-jarvis left by an EARLIER cycle can be one
      # of OURS, and restoring it printed "restored the identity your default agent had before
      # SCYLAX" over a file that reads "Your name is SCYLAX". Check before asserting.
      if [ -s "$SOUL.pre-jarvis" ] && grep -qiE "jarvis-managed|Your name is (jarvis|scylax|atlas)" "$SOUL.pre-jarvis" 2>/dev/null; then
        rm -f "$SOUL" "$SOUL.pre-jarvis"
        say "removed the SCYLAX identity from your default agent"
        say "  (the saved 'before' copy was one of ours too, so it went with it - Hermes uses"
        say "   its built-in persona now)"
      elif [ -s "$SOUL.pre-jarvis" ]; then
        # Their own identity, saved when we replaced it. Deleting ours and leaving nothing
        # behind was destroying a file the buyer never asked us to touch.
        mv -f "$SOUL.pre-jarvis" "$SOUL"
        say "restored the identity your default agent had before SCYLAX"
      else
        rm -f "$SOUL"
        say "removed the SCYLAX identity from your default agent"
        say "  (a copy is at SOUL.md.jarvis-uninstall.bak; Hermes uses its built-in persona now)"
      fi
    fi
  fi
  # The launchers `hermes profile create` puts in ~/.local/bin. Left behind, `dev`, `research`
  # and `assistant` stay on the buyer's PATH and answer "Profile 'dev' does not exist".
  for _a in dev research assistant; do
    _shim="$HOME/.local/bin/$_a"
    if [ -f "$_shim" ] && grep -q "hermes" "$_shim" 2>/dev/null; then
      rm -f "$_shim" && say "removed the $_a shortcut from ~/.local/bin"
    fi
  done
  say "crew profiles removed (your default agent remains, as itself)"

  # The ElevenLabs key the buyer pasted into the dashboard. It is THEIR paid credential and it
  # was being left on disk by an uninstall that claims to remove the product.
  if [ -d "$HOME/.jarvis-secrets" ]; then
    if yes_to "Remove the ElevenLabs key you saved in the dashboard?"; then
      rm -rf "$HOME/.jarvis-secrets" && say "ElevenLabs key removed"
    else
      say "left your ElevenLabs key at ~/.jarvis-secrets"
    fi
  fi

  # What the dashboard's "set up" button installed for mail and calendar. ~/.composio holds a
  # signed-in session, so it is offered rather than assumed - but it must be MENTIONED, since
  # a dangling ~/.local/bin/composio symlink is what once made the dashboard report
  # "composio CLI not found" on a later install.
  if [ -d "$HOME/.composio" ] || [ -L "$HOME/.local/bin/composio" ]; then
    say ""
    say "Mail and calendar (Composio) left these behind:"
    [ -d "$HOME/.composio" ] && say "  ~/.composio  (your signed-in Composio session)"
    [ -L "$HOME/.local/bin/composio" ] && say "  ~/.local/bin/composio  (the CLI on your PATH)"
    for _rc in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.zshrc" \
            "$HOME/.profile" "$HOME/.config/fish/config.fish"; do
      [ -f "$_rc" ] && grep -qi composio "$_rc" 2>/dev/null \
        && say "  a block its installer appended to ${_rc##*/}"
    done
    if yes_to "Remove the Composio CLI and its session too?"; then
      rm -rf "$HOME/.composio" 2>/dev/null || true
      rm -f "$HOME/.local/bin/composio" 2>/dev/null || true
      # Their shell rc files too - the CLI appends a "# Composio CLI" block (and on macOS a
      # duplicate PATH export). Only OUR marked block goes; every other line is left alone.
      for _rc in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.zshrc" \
            "$HOME/.profile" "$HOME/.config/fish/config.fish"; do
        [ -f "$_rc" ] || continue
        grep -qi "composio" "$_rc" 2>/dev/null || continue
        python3 - "$_rc" <<'PY' 2>/dev/null && say "  cleaned the Composio block out of ${_rc##*/}"
import re, sys
p = sys.argv[1]
t = open(p).read()
# Both headers the CLI writes, not just the first one. Each takes the few lines that follow
# it - its PATH export and eval - and nothing else in the file is touched.
# Line by line, and NEVER by a count of following lines. A header of ours is removed together
# with the lines under it that are plainly the CLI's own (they name composio, or export a PATH
# into it) - and the moment a line is not one of those, we stop. A blank line stops it too.
# That way the block goes whether it is 3 lines or 30, and a line the buyer wrote directly
# under it is untouched even when the block sits at the end of the file.
lines = t.splitlines(True)
out, i, removed = [], 0, 0
HEADERS = ("# composio cli", "# created by the composio cli")
while i < len(lines):
    stripped = lines[i].strip().lower()
    if any(stripped.startswith(h) for h in HEADERS):
        i += 1
        removed += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if not nxt:                       # a blank line ends the block
                i += 1
                break
            low = nxt.lower()
            if "composio" in low or low.startswith(("export path=", "eval ", "source ", ".  ")):
                i += 1
                removed += 1
                continue
            break                             # something the buyer wrote: stop here
        continue
    out.append(lines[i])
    i += 1
t2 = "".join(out)
if t2 != t:
    open(p, "w").write(t2)
    raise SystemExit(0)          # 0 = we really did clean something
raise SystemExit(3)              # 3 = nothing of ours was in there
PY
      done
      say "Composio CLI and session removed (the connections stay in your Composio account)"
    else
      say "left in place — 'composio logout' ends the session when you want to"
    fi
  fi
else
  say "kept the crew profiles"
fi

# ---- 4. Telegram routing + the personal-services lock ------------------------
rm -rf "$HH/plugins/telegram_topic_profiles" 2>/dev/null || true
# container mode's autostart plugin: files out, and off the list Hermes loads from
if [ -d "$HH/plugins/jarvis_autostart" ]; then
  command -v hermes >/dev/null 2>&1 && timeout 20 hermes plugins disable jarvis_autostart </dev/null >/dev/null 2>&1 || true
  rm -rf "$HH/plugins/jarvis_autostart" 2>/dev/null || true
fi
rmdir "$HH/plugins" 2>/dev/null || true
rm -rf "$HH/skills/personal-services" 2>/dev/null || true
# SCYLAX's own workspace, which the installer creates because its SOUL names it. Removed ONLY
# when empty: if an agent has written work into it, that is the buyer's, and it stays.
rmdir "$HH/workspace" 2>/dev/null && say "removed the empty SCYLAX workspace" || true
# Deleting the script is NOT enough, and leaving the declaration behind is worse than doing
# nothing: config.yaml still names a pre_tool_call hook, the file it points at is gone, and on
# Hermes >= 0.20 (which honours fail_closed) a hook that cannot run REFUSES the call. QA left a
# box where every single tool call by DEV and RESEARCH was blocked after uninstalling. Take the
# declaration out first, then the script.
_UNW_PY="$HH/hermes-agent/venv/bin/python"
[ -x "$_UNW_PY" ] || _UNW_PY="/usr/local/lib/hermes-agent/venv/bin/python"
[ -x "$_UNW_PY" ] || _UNW_PY="$(command -v python3 || echo python3)"
# EVERY config we may have touched: the root one (that is the default profile, i.e. SCYLAX)
# and every profile's. Both of our hooks, not just the first one.
for _cfg in "$HH/config.yaml" "$HH"/profiles/*/config.yaml; do
  [ -f "$_cfg" ] || continue
  "$_UNW_PY" - "$_cfg" <<'PY' 2>/dev/null || true
import sys
try:
    import yaml
except ImportError:
    sys.exit(1)
path = sys.argv[1]
with open(path) as fh:
    cfg = yaml.safe_load(fh) or {}
if not isinstance(cfg, dict):
    sys.exit(0)
hooks = cfg.get("hooks")
if not isinstance(hooks, dict):
    sys.exit(0)
OURS = ("no-personal-services", "only-allowed-slugs")
entries = [e for e in (hooks.get("pre_tool_call") or [])
           if not (isinstance(e, dict)
                   and any(o in str(e.get("command", "")) for o in OURS))]
if entries:
    hooks["pre_tool_call"] = entries
else:
    hooks.pop("pre_tool_call", None)
if hooks:
    cfg["hooks"] = hooks
else:
    cfg.pop("hooks", None)
    cfg.pop("hooks_auto_accept", None)      # ours, and only ours, set this
with open(path, "w") as fh:
    yaml.safe_dump(cfg, fh, sort_keys=False, default_flow_style=False)
PY
done
rm -f  "$HH/agent-hooks/no-personal-services.sh" 2>/dev/null || true
rm -f  "$HH/agent-hooks/only-allowed-slugs.sh" 2>/dev/null || true
rmdir  "$HH/agent-hooks" 2>/dev/null || true
# any composio login waiter we (or the dashboard) left polling
# ANY composio the installer started, not just the keyed waiter. QA found `composio link gmail`
# and `link googlecalendar` still polling after an uninstall had deleted ~/.composio out from
# under them - the old pattern matched neither.
pkill -f "composio login --key" 2>/dev/null || true
pkill -f "composio link " 2>/dev/null || true
pkill -f "/.composio/composio " 2>/dev/null || true
say "telegram routing and the mail/calendar lock removed"
say "(config keys the installer added can be removed by re-running Hermes setup;"
say " they are harmless if left.)"

echo
say "Done. Hermes itself is untouched - re-install any time with the same command."
