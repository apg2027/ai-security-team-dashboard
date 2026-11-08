#!/usr/bin/env python3
"""Post-install self-check: is what we just installed actually the product?

A slimmed-down cousin of the QA fingerprint. Read-only, spends no tokens, and prints
one PASS/FAIL line per check so the installer can show an honest report card.

Exit code = number of CORE failures - the dashboard itself, its routes, its data.
Optional components (the voice, the cached greetings) report as OPTIONAL issues and are
listed honestly, but do not fail the install: a buyer who skipped the voice on purpose,
or whose machine cannot carry it, still has a working product. SC_VOICE=0 in the
environment means the voice was not installed by choice/necessity - those checks SKIP.

    selfcheck.py <project_dir> <port> [voice_port]
"""
import json
import os
import re
import socket
import sys
import urllib.request

proj, port = sys.argv[1], int(sys.argv[2])
vport = int(sys.argv[3]) if len(sys.argv) > 3 else 8767
expect_voice = os.environ.get("SC_VOICE", "1") != "0"
fails = 0
optional_issues = 0


def report(okay, label):
    global fails
    print("   %s %s" % ("PASS" if okay else "FAIL", label))
    if not okay:
        fails += 1


def report_opt(okay, label):
    """An optional component: honest, visible, but never fails the install."""
    global optional_issues
    print("   %s %s" % ("PASS" if okay else "OPTIONAL-ISSUE", label))
    if not okay:
        optional_issues += 1


def get(path, timeout=8):
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path), timeout=timeout) as r:
            return r.status, r.read()
    except Exception:
        return 0, b""


# --- files -----------------------------------------------------------------
for f in ("server.py", "index.html", "script.js", "styles.css", "docs.md",
          "jarvis-dashboard-template.html", "hermes_models.py", "log-task.sh"):
    report(os.path.isfile(os.path.join(proj, f)), "file %s" % f)

# --- routes ----------------------------------------------------------------
for r in ("/", "/api/state", "/api/cron", "/api/content", "/api/models",
          "/api/voice/config", "/api/motion", "/docs.md", "/template", "/script.js",
          "/styles.css", "/favicon.svg"):
    code, _ = get(r)
    report(code == 200, "route %s -> %s" % (r, code or "no answer"))

# --- the state contract ----------------------------------------------------
code, body = get("/api/state", timeout=12)
try:
    st = json.loads(body)
except Exception:
    st = {}
crew = [c.get("name") for c in st.get("crew", [])]
# THIS LIST IS NOT EVIDENCE. It comes from CREW in server.py - fixed data - so comparing it to
# the four names we expect asks the server whether it still contains a constant. QA hid an
# entire profile and this check said PASS while the same payload carried reachable=False for
# that agent. The honest field is `reachable`: it means Hermes answered for that profile.
report(crew == ["Scylax", "DEV", "RESEARCH", "ASSISTANT"], "crew is Scylax/DEV/RESEARCH/ASSISTANT (got %s)" % crew)
unreachable = [c.get("name") for c in st.get("crew", []) if not c.get("reachable")]
report(not unreachable, "every agent answers (unreachable: %s)" % (unreachable or "none"))

# The two files the closing panel tells the buyer to run. Advertising a command that is not
# there is the same class of defect as a route that 404s.
for advertised in ("uninstall.sh", "Dashboard.command"):
    report(os.path.exists(os.path.join(proj, advertised)), "%s is present" % advertised)
for k in ("crew", "box", "sessions", "events", "hourly", "heatmap", "gateway", "capabilities"):
    report(k in st, "state key '%s'" % k)

# --- SSE: streams AND leaves the server answering a second client ----------
try:
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    s.sendall(b"GET /events HTTP/1.1\r\nHost: x\r\nAccept: text/event-stream\r\n\r\n")
    s.settimeout(6)
    head = s.recv(400).decode("utf-8", "replace")
    report("text/event-stream" in head, "/events is a live stream")
    code2, _ = get("/api/state")
    report(code2 == 200, "second client served while the stream is open")
    s.close()
except Exception as e:
    report(False, "/events (%s)" % type(e).__name__)
    report(False, "second client while stream open")

# --- the page really is the product ---------------------------------------
idx = open(os.path.join(proj, "index.html"), encoding="utf-8", errors="replace").read() \
    if os.path.isfile(os.path.join(proj, "index.html")) else ""
views = sorted(set(re.findall(r'data-view="([a-z]+)"', idx)))
report(len(views) == 7, "7 views wired (got %d: %s)" % (len(views), " ".join(views)))
report("TEMPLATE SHIM" not in idx, "no template shim residue")
report("data-motion" in idx, "motion controls present")

# --- greetings: cached ahead of time, so the first click is instant --------
gdir = os.path.join(proj, "greetings")
clips = [f for f in os.listdir(gdir)] if os.path.isdir(gdir) else []
for who in ("default", "dev", "research", "assistant"):
    if expect_voice:
        # size, not existence: a truncated or 0-byte WAV passed this and plays as silence
        cached = [f for f in clips if f.startswith(who + ".")
                  and os.path.getsize(os.path.join(gdir, f)) > 1024]
        report_opt(bool(cached), "greeting cached for %s" % who)
    else:
        print("   SKIP greeting for %s (voice not installed)" % who)

# --- voice -----------------------------------------------------------------
# Answering is not the same as working. This used to accept `loading` as a pass, so a voice
# engine with no model files on disk - permanently loading, 500 on every request - sailed
# through as healthy, and the buyer only found out when clicking an agent played nothing.
# Ask it to actually say something and require real audio back.
if not expect_voice:
    print("   SKIP local voice (not installed - by choice or because this machine cannot run it)")
    answering = False
else:
    try:
        with urllib.request.urlopen("http://127.0.0.1:%d/health" % vport, timeout=6) as r:
            h = json.loads(r.read())
        answering = bool(h.get("ok")) or bool(h.get("loading"))
    except Exception:
        answering = False
    report_opt(answering, "local voice answering on %d" % vport)

if answering:
    spoke = False
    detail = ""
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:%d/say?voice=bm_lewis&speed=1.0" % vport,
            data=b"self check", headers={"Content-Type": "text/plain"}, method="POST")
        with urllib.request.urlopen(req, timeout=90) as r:
            audio = r.read()
        # a WAV starts with RIFF; anything else (JSON error, empty body) is not speech
        spoke = len(audio) > 2000 and audio[:4] == b"RIFF"
        if not spoke:
            detail = " (got %d bytes, not audio)" % len(audio)
    except Exception as e:
        detail = " (%s)" % str(e)[:60]
    report_opt(spoke, "local voice actually speaks%s" % detail)

# --- what the report card never looked at ----------------------------------
# QA deleted the ENTIRE crew - profiles, SOULs, hooks, memories - and this printed
# "0 core failure(s)". Routes answering proves the dashboard is up; it says nothing about
# whether the product around it exists. Each of these is a thing the installer claims to have
# done and never verified afterwards.
import subprocess

hermes_home = os.environ.get("HERMES_HOME") or os.path.join(os.path.expanduser("~"), ".my-personal-assistant", "hermes")

for prof in ("dev", "research", "assistant"):
    report(os.path.isdir(os.path.join(hermes_home, "profiles", prof)),
           "profile %s exists" % prof)

# the workspace each SOUL tells its agent to work in. Missing, the first shell command of the
# agent's first turn fails with exit 126 - which shipped for months.
for rel in ("profiles/dev/projects", "profiles/research/workspace",
            "profiles/assistant/workspace", "workspace"):
    report(os.path.isdir(os.path.join(hermes_home, rel)), "workspace %s exists" % rel)

# the services that make it survive a reboot. "Started" is not "enabled": a job that runs now
# and is not enabled is a product that disappears at the next restart.
def _svc_enabled(unit, label):
    if sys.platform == "darwin":
        plist = os.path.expanduser("~/Library/LaunchAgents/%s.plist" % label)
        return os.path.exists(plist)
    # Container mode (no systemd): the installer leaves a marker in the project and puts a
    # Hermes plugin in HERMES_HOME/plugins; "survives a restart" then means the plugin is on
    # disk AND listed in config.yaml, since Hermes loads only what config lists.
    import shutil
    if (os.environ.get("JMC_IN_CONTAINER") == "1" or os.path.exists(os.path.join(proj, ".container-mode"))) \
            and not shutil.which("systemctl"):
        plug = os.path.join(hermes_home, "plugins", "jarvis_autostart", "__init__.py")
        try:
            listed = "jarvis_autostart" in open(os.path.join(hermes_home, "config.yaml"), encoding="utf-8").read()
        except OSError:
            listed = False
        return os.path.exists(plug) and listed
    try:
        out = subprocess.run(["systemctl", "--user", "is-enabled", unit],
                             capture_output=True, text=True, timeout=10).stdout.strip()
    except Exception:
        return False
    return out == "enabled"

report(_svc_enabled("my-personal-assistant.service",
                    "com.komputermechanic.my-personal-assistant"),
       "dashboard starts again after a reboot")

# the mail/calendar lock: DECLARED is not ARMED, and only the tick proves it
def _lock_armed(profile):
    hermes = os.path.expanduser("~/.local/bin/hermes")
    if not os.path.exists(hermes):
        hermes = "hermes"
    try:
        out = subprocess.run([hermes, "-p", profile, "hooks", "list"],
                             capture_output=True, text=True, timeout=20).stdout
    except Exception:
        return None
    if "no-personal-services" not in out:
        return False
    return "✓ allowed" in out

for prof in ("dev", "research"):
    armed = _lock_armed(prof)
    if armed is None:
        print("   SKIP mail/calendar lock for %s (could not ask Hermes)" % prof)
    else:
        report_opt(armed, "mail/calendar lock armed for %s" % prof)

print("   %d core failure(s), %d optional issue(s)" % (fails, optional_issues))
sys.exit(min(fails, 120))
