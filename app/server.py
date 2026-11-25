#!/usr/bin/env python3
"""
Scylax Mission Control — data layer.

Serves one JSON snapshot at GET /api/state describing the crew, their Hermes
sessions, the shared activity log, this machine, and the Hermes gateway.

Design rules this file holds to:
  * Python standard library only. No pip, no frameworks.
  * READ-ONLY against Hermes. Every Hermes database is opened with the SQLite
    ``mode=ro`` URI and is never written to.
  * Binds to 127.0.0.1 by default. Only JMC_BIND (set by the installer's container
    mode, where loopback is unreachable from the VPS) widens that, and then every
    request that does not come from the loopback needs the token in .jmc-token.
  * Every number comes from a real query. Anything not available on disk is
    returned as null, never as a plausible-looking placeholder.
  * ONE aggregation source per figure. Where two overlapping sources exist,
    the chosen one is named in a comment beside the computation.
  * A missing or locked database degrades to null and is reported in
    ``alerts``; it never takes the endpoint down.
  * Every database connection is closed via contextlib.closing.
"""

from __future__ import annotations

# Packaged app: put the bundled, locked dependency set and Hermes source on sys.path before anything
# else imports. Done here, at process start, so every module (including connections.py) sees them.
# Source runs leave sys.path alone and keep their existing discovery.
def _prepend_packaged_runtime() -> None:
    import os as _os
    import sys as _sys
    root = _os.environ.get("MPA_RUNTIME_ROOT")
    if not root:
        return
    for entry in (_os.path.join(root, "backend", "hermes-agent"), _os.path.join(root, "site-packages")):
        if entry not in _sys.path:
            _sys.path.insert(0, entry)


_prepend_packaged_runtime()

# Packaged app launch channel. The app writes ONE JSON document to this process's stdin (a pipe it
# owns) and closes it. It carries the backend's instance token (the HMAC key for the identity challenge
# the app runs against this backend), the voice engine's token (the key this backend uses to verify the
# voice child before sending it any text), and the ElevenLabs key when the user stored one. Nothing
# secret goes in argv, the environment, or a file.
_LAUNCH = {"token": None, "voiceToken": None, "elevenlabsKey": None}


def _read_launch_channel() -> None:
    import json as _json
    import os as _os
    import sys as _sys
    if _os.environ.get("MPA_CHANNEL") != "stdin":
        return
    raw = _sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise SystemExit("launch channel too large")
    doc = _json.loads(raw.decode("utf-8") or "{}")
    _LAUNCH["token"] = str(doc.get("instanceToken") or "") or None
    _LAUNCH["voiceToken"] = str(doc.get("voiceToken") or "") or None
    _LAUNCH["elevenlabsKey"] = str(doc.get("elevenlabsKey") or "").strip() or None


_read_launch_channel()


import contextlib
import datetime
import hashlib
import json
import queue
import secrets
import os
import signal
import pwd
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import avatars
import dashboard_sections

# --------------------------------------------------------------------------
# Paths and constants
# --------------------------------------------------------------------------

HOST = os.environ.get("JMC_BIND", "127.0.0.1")   # widened ONLY in container mode — see the docstring
# The installer moves to a nearby port when 8899 is held by a foreign process;
# the service unit passes the choice down via JMC_PORT.
PORT = int(os.environ.get("JMC_PORT", "8898"))
# Bumped on every wiring card, so a hard refresh instantly shows whether the
# new build landed. The page reads this from /api/state into [data-version];
# the number is never hard-coded in the markup.
VERSION = "v1.2-wingman-setup"


def telegram_disabled():
    """Disable dashboard Telegram access locally without removing shared credentials."""
    return os.environ.get("JMC_NO_TELEGRAM", "").strip().lower() in {"1", "true", "yes", "on"}


def app_gateway_enabled():
    """True when the packaged app runs its own gateway for a bot set up for this app. JMC_NO_TELEGRAM stays on
    there: it switches off the dashboard's own Telegram features (mirroring, topics), not the bot itself."""
    return os.environ.get("MPA_RUNTIME") == "packaged" and os.environ.get("MPA_GATEWAY") == "1"


# --- talking to the crew ---------------------------------------------------
# The Hermes CLI. Every agent turn the dashboard causes goes through this
# binary and the real profile behind it — the dashboard never answers as an
# agent itself.
def _find_hermes_bin() -> str:
    """The hermes launcher, wherever this install put it. Per-user installs use
    ~/.local/bin/hermes; ROOT installs use the FHS layout at /usr/local/bin/hermes.
    Resolution order: explicit env override, PATH, then both known homes.
    Packaged apps set MPA_RUNTIME_ROOT and get only the bundled launcher: no PATH, no home."""
    import shutil as _sh
    if os.environ.get("MPA_RUNTIME_ROOT"):
        bundled = Path(os.environ["MPA_RUNTIME_ROOT"]) / "backend" / "bin" / "hermes"
        if bundled.is_file():
            return str(bundled)
        raise RuntimeError(f"packaged Hermes launcher missing: {bundled}")
    for cand in (os.environ.get("JMC_HERMES_BIN"),
                 "/opt/hermes/.venv/bin/hermes",
                 _sh.which("hermes"),
                 str(Path.home() / ".local" / "bin" / "hermes"),
                 "/usr/local/bin/hermes"):
        if cand and Path(cand).is_file() and os.access(cand, os.X_OK):
            return cand
    return str(Path.home() / ".local" / "bin" / "hermes")

HERMES_BIN = _find_hermes_bin()
# A turn can legitimately take a while (agent.max_turns is 150 in config.yaml).
CHAT_TIMEOUT_SECONDS = 300

# How often the /events stream pushes a fresh snapshot, in seconds.
SSE_INTERVAL = 3

PROJECT_DIR = Path(__file__).resolve().parent
# Writable state root. The packaged app points JMC_DATA_DIR at Application Support; source
# runs keep <app>/data. Everything that used to be written beside server.py lives here now.
DATA_DIR = Path(os.environ.get("JMC_DATA_DIR") or (PROJECT_DIR / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)


def _is_staging_runtime(environ=None):
    """True only when launched by staging_runtime.py for the dedicated Azure staging app."""
    env = os.environ if environ is None else environ
    return env.get("MPA_STAGING_RUNTIME") == "1" and env.get("CONTAINER_APP_NAME") == "mpa-dashboard-staging"


def _state_path(name):
    """Where a settings file or folder lives: beside the source, or in DATA_DIR for the packaged app
    and dedicated Azure staging (MPA_STAGING_RUNTIME=1 on mpa-dashboard-staging). A bundled default
    file is copied across the first time."""
    bundled = PROJECT_DIR / name
    if os.environ.get("MPA_RUNTIME") != "packaged" and not _is_staging_runtime():
        return bundled
    target = DATA_DIR / name
    if bundled.is_file() and not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(bundled.read_bytes())
    return target


ACTIVITY_DB = DATA_DIR / "agent-logs.db"


def _fingerprint(path: Path) -> str:
    """Short, non-identifying tag for a directory. Lets a supervisor tell which home a
    listening backend serves without the healthz route revealing the path itself."""
    import hashlib
    return hashlib.sha256(str(Path(path).resolve()).encode("utf-8")).hexdigest()[:16]


def health_payload() -> dict:
    """Body for /healthz. `ok` and `version` are the contract older probes read; the rest
    lets the native app verify it is adopting a backend for the same Hermes home and data."""
    return {
        "ok": True,
        "version": VERSION,
        "homeFingerprint": _fingerprint(HERMES_HOME),
        "dataFingerprint": _fingerprint(DATA_DIR),
        "runtime": os.environ.get("MPA_RUNTIME", "source"),
        "buildSha": os.environ.get("JARVIS_BUILD_SHA", ""),
    }


def identity_answer(nonce: str):
    """Answer to a fresh challenge. Only a process holding this launch's token can produce the MAC."""
    import mpa_identity
    if not _LAUNCH.get("token") or not mpa_identity.NONCE_RE.match(nonce or ""):
        return None
    # The scope must match BackendSupervisor.verifyOwnBackend exactly, or the app never sees this backend as ready.
    return mpa_identity.answer_challenge(_LAUNCH["token"], nonce, os.getpid(), "backend:" + _fingerprint(HERMES_HOME))


def voice_identity_ok() -> bool:
    """Packaged: the voice child must answer a fresh challenge with the voice token, or voice is off.
    Source runs (no launch channel) keep the existing behaviour."""
    if os.environ.get("MPA_RUNTIME") != "packaged":
        return True
    import mpa_identity
    ok, _ = mpa_identity.verify_identity(KOKORO_URL, _LAUNCH.get("voiceToken") or "", "voice", timeout=2.0)
    return ok

# Hermes' own convention: HERMES_HOME when set (the official container image sets it to
# /opt/data, where ~/.hermes does not exist), else ~/.hermes. Same default as before.
HERMES_HOME = Path(os.environ.get("HERMES_HOME") or (Path.home() / ".my-personal-assistant" / "hermes"))
os.environ.setdefault("HERMES_HOME", str(HERMES_HOME))
os.environ.setdefault("JMC_NO_TELEGRAM", "1")
GATEWAY_STATE_FILE = HERMES_HOME / "gateway_state.json"

# --- the token gate --------------------------------------------------------
# OFF on a normal install: bound to 127.0.0.1, reached through an SSH tunnel, every client on
# the same machine. Container mode binds wider so the VPS host can reach the port, and then
# every other container on that docker network can too, so requests from outside the loopback
# need the token. Loopback stays exempt: only processes inside the container have it, and
# those are the installer's probes and the self-check.
GATE_ON = HOST not in ("127.0.0.1", "localhost", "::1") or bool(os.environ.get("JMC_AUTH"))


def _load_token() -> str:
    """JMC_TOKEN, else .jmc-token beside this file, generated on first run. Generated rather
    than defaulted on purpose: a default would ship as no auth at all."""
    tok = (os.environ.get("JMC_TOKEN") or "").strip()
    if tok:
        return tok
    f = DATA_DIR / ".jmc-token"
    try:
        tok = f.read_text().strip()
        if tok:
            return tok
    except OSError:
        pass
    import secrets
    tok = secrets.token_urlsafe(24)      # 192 bits, and short enough to print on one panel row
    f.write_text(tok + "\n")
    try:
        f.chmod(0o600)
    except OSError:
        pass
    return tok


def _tokens_equal(candidate: str, expected: str) -> bool:
    """Constant-time, bytes-safe ASCII token check for existing auth gates."""
    import hmac
    if not candidate or not expected or not expected.isascii():
        return False
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


TOKEN = _load_token() if GATE_ON else ""

# Window used by the `events` counter — the design labels that figure
# "events · 80h", so this must stay 80.
ACTIVITY_WINDOW_HOURS = 80
# The heat map is a SEPARATE, longer window: the design labels it
# "Hour of day · last 7 days", so it gets seven days, not eighty hours.
# These were the same number and the heat map silently under-reported.
HEATMAP_WINDOW_HOURS = 24 * 7
# `hourly` is a fixed-width sparkline: the last 13 clock hours, oldest first.
HOURLY_BUCKETS = 13
# An agent counts as "active" if it has been seen this recently.
ACTIVE_WITHIN_SECONDS = 15 * 60

# --- uploads ---------------------------------------------------------------
# The design file arrives through the browser at /upload. Only these types are
# accepted, and the saved name is always a bare filename in the project folder.
ALLOWED_UPLOAD_EXTS = {".html", ".png", ".jpg", ".jpeg", ".webp", ".svg"}
# The template is megabytes; this cap is generous but stops a runaway body.
MAX_UPLOAD_BYTES = 64 * 1024 * 1024
# The one file the checklist on /upload watches for. This is also the DESIGN
# SOURCE OF TRUTH: it is served untouched at /template and is never edited.
EXPECTED_TEMPLATE = "jarvis-dashboard-template.html"

# --- static assets ---------------------------------------------------------
# Python's built-in handler sends no cache headers at all, which leaves the
# browser free to cache whatever it likes — and then an edit to script.js
# silently does not appear. Every mutable thing is therefore no-store, and
# only images (which are content-addressed by ETag) get a short max-age.
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".mp4": "video/mp4",
    ".vtt": "text/vtt; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".wasm": "application/wasm",
    ".task": "application/octet-stream",
}
IMAGE_EXTS = {".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico"}
# Public PWA files: URL path -> file under PROJECT_DIR. Fixed map, so no path from the request
# ever reaches the filesystem.
PWA_PUBLIC = {
    "/manifest.webmanifest": "manifest.webmanifest",
    "/sw.js": "sw.js",
    "/icons/icon-192.png": "icons/icon-192.png",
    "/icons/icon-512.png": "icons/icon-512.png",
    "/icons/icon-maskable-512.png": "icons/icon-maskable-512.png",
    "/icons/apple-touch-icon.png": "icons/apple-touch-icon.png",
    "/icons/splash-1320x2868.png": "icons/splash-1320x2868.png",
    "/icons/splash-1290x2796.png": "icons/splash-1290x2796.png",
    "/icons/splash-1206x2622.png": "icons/splash-1206x2622.png",
    "/icons/splash-1179x2556.png": "icons/splash-1179x2556.png",
    "/icons/splash-1284x2778.png": "icons/splash-1284x2778.png",
    "/icons/splash-1170x2532.png": "icons/splash-1170x2532.png",
    "/icons/splash-1125x2436.png": "icons/splash-1125x2436.png",
    "/icons/splash-828x1792.png": "icons/splash-828x1792.png",
    "/icons/splash-750x1334.png": "icons/splash-750x1334.png",
    "/logo.png": "logo.png",
    "/favicon.png": "favicon.png",
    "/splash.mp4": "splash.mp4",
    "/splash-poster.jpg": "splash-poster.jpg",
    "/logo-art.jpg": "logo-art.jpg",
    "/logo-full.jpg": "logo-full.jpg",
}
IMAGE_MAX_AGE = 300         # short: a face should not re-download every render

# --------------------------------------------------------------------------
# Crew identity — FIXED DATA, defined once, in crew order.
# Not read from any database. Only `state`, `model`, `telegram`, `reachable`
# and the counters are measured; everything below is declared.
# --------------------------------------------------------------------------

CREW = [
    {
        "key": "default",
        "name": "Atlas",
        "code": "J-00",
        "initials": "AT",
        "role": "Chief of staff",
        "tagline": "Routes work to the crew, verifies results, owns outcomes.",
        # Declared home channel: each agent has its own topic in the Telegram
        # group. This is the intended wiring, NOT a measurement — the measured
        # value is the `telegram` boolean, computed from real session rows.
        "channel": "telegram",   # nominal; overridden below by what is actually wired
        # Hermes home for this agent. The default profile lives at the root.
        "home": HERMES_HOME,
    },
    {
        "key": "dev",
        "name": "DEV",
        "code": "J-01",
        "initials": "DV",
        "role": "Engineering",
        "tagline": "Builds and maintains the dashboard, the server and the crew's tools.",
        "channel": "telegram",   # nominal; overridden below by what is actually wired
        "home": HERMES_HOME / "profiles" / "dev",
    },
    {
        "key": "research",
        "name": "RESEARCH",
        "code": "J-02",
        "initials": "RS",
        "role": "Intelligence",
        "tagline": "Finds things out from live sources and verifies before repeating.",
        "channel": "telegram",   # nominal; overridden below by what is actually wired
        "home": HERMES_HOME / "profiles" / "research",
    },
    {
        "key": "assistant",
        "name": "ASSISTANT",
        "code": "J-03",
        "initials": "AS",
        "role": "Comms & calendar",
        "tagline": "Runs the day: mail, diary and connected apps. Never acts unasked.",
        "channel": "telegram",   # nominal; overridden below by what is actually wired
        "home": HERMES_HOME / "profiles" / "assistant",
    },
]

# The four above are the core crew and always come first, in that order. Any OTHER Hermes
# profile (~/.hermes/profiles/<name>/) is a specialist and is appended after them, so profiles
# made with `hermes profile create` or the dashboard's Create a specialist appear here too.
# Their name comes from the first "Your name is X." line of their SOUL.md, their role from the
# description in profile.yaml. refresh_crew() rebuilds the list IN PLACE (CREW[:] = ...) so every
# module that imported CREW sees the change without a restart.
CORE_CREW = [dict(member) for member in CREW]
CORE_KEYS = tuple(member["key"] for member in CORE_CREW)
# Scylax is what everything else falls back to, so it is the one core agent that always stays.
ARCHIVABLE_CORE = tuple(key for key in CORE_KEYS if key != "default")
_SOUL_NAME = re.compile(r"^\s*Your name is\s+([^.\n]{1,60})\.", re.I)
PROFILE_KEY = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


def _profile_description(home):
    try:
        import yaml  # optional: the dashboard runs without PyYAML, it just loses the role
        data = yaml.safe_load((home / "profile.yaml").read_text(encoding="utf-8")) or {}
        return " ".join(str(data.get("description") or "").split())
    except Exception:
        return ""


def _profile_display_name(key, home):
    try:
        first = (home / "SOUL.md").read_text(encoding="utf-8", errors="replace")[:400]
        m = _SOUL_NAME.match(first)
        if m:
            name = m.group(1).strip().strip("*_`")
            if name:
                return name
    except OSError:
        pass
    return key.replace("-", " ").replace("_", " ").title()


def _short_role(description):
    """First clause of the description, cut at a word boundary, for the one-line role slot."""
    if not description:
        return "Specialist"
    first = re.split(r"[.;:]", description, maxsplit=1)[0].strip()
    if len(first) <= 40:
        return first
    cut = first[:40].rsplit(" ", 1)[0].rstrip(",")
    return cut + "\u2026"


_PROFILE_SNAPSHOT = {"names": None}


def _open_tasks_for(profile):
    """How many unfinished Work board cards an agent holds, across every board."""
    import work_board
    finished = {"done", "archived", "cancelled", "canceled"}
    return sum(1 for board in work_board.list_boards(HERMES_BIN)
               for task in work_board.snapshot(HERMES_BIN, board["slug"])["tasks"]
               if isinstance(task, dict) and task.get("assignee") == profile
               and str(task.get("status")) not in finished)


def _restart_app_gateway():
    """Make the app's gateway reload its agents and topic routes. Its supervisor starts it again."""
    if not app_gateway_enabled():
        return
    pid = read_gateway([]).get("pid")
    if pid and pid_is_hermes_gateway(pid):
        with contextlib.suppress(OSError):
            os.kill(pid, signal.SIGTERM)


def maybe_refresh_crew():
    """Pick up profiles made outside the dashboard (hermes profile create). Cheap: one listdir,
    and the crew is only rebuilt when the set of profile folders actually changed."""
    root = HERMES_HOME / "profiles"
    try:
        names = tuple(sorted(p.name for p in root.iterdir() if p.is_dir()))
    except OSError:
        names = ()
    if names != _PROFILE_SNAPSHOT["names"]:
        _PROFILE_SNAPSHOT["names"] = names
        refresh_crew()


def discover_specialists():
    root = HERMES_HOME / "profiles"
    if not root.is_dir():
        return []
    found = []
    for home in sorted(root.iterdir(), key=lambda p: p.name):
        key = home.name
        if key in CORE_KEYS or not home.is_dir() or not PROFILE_KEY.match(key):
            continue
        if not ((home / "config.yaml").is_file() or (home / "SOUL.md").is_file()):
            continue      # a stray folder, not a profile Hermes could run
        name = _profile_display_name(key, home)
        words = [w for w in re.split(r"[\s_-]+", name) if w]
        initials = ((words[0][0] + words[1][0]) if len(words) > 1 else name[:2]).upper()
        description = _profile_description(home)
        found.append({
            "key": key, "name": name, "code": "S-%02d" % (len(found) + 1),
            "initials": initials,
            "role": _short_role(description),
            "tagline": description or "A specialist Hermes profile.",
            "channel": "dashboard",
            "home": home,
            "specialist": True,
        })
    return found


def refresh_crew():
    import crew_archive
    retired = crew_archive.retired_profiles(HERMES_HOME)
    CREW[:] = [dict(member) for member in CORE_CREW if member["key"] not in retired] + discover_specialists()
    NAME_TO_KEY.clear()
    NAME_TO_KEY.update({member["name"]: member["key"] for member in CREW})
    NAME_TO_KEY.update({"ATLAS":"default", "SCYLAX":"default", "Scylax":"default", "JARVIS":"default", "Jarvis":"default"})  # Scylax, JARVIS: older log rows
    KEY_TO_NAME.clear()
    KEY_TO_NAME.update({member["key"]: member["name"] for member in CREW})
    return CREW


# The activity log stores DISPLAY NAMES (Scylax, DEV, ...), never profile keys.
# This is the single map used everywhere rows are matched to agents.
NAME_TO_KEY = {}
KEY_TO_NAME = {}
refresh_crew()


# --------------------------------------------------------------------------
# Timestamp normalisation
#
# The sources on disk disagree about how to express a time:
#   * Hermes state.db      -> epoch seconds as REAL floats
#   * kanban.db            -> epoch seconds as INTEGERs
#   * agent-logs.db        -> ISO-8601 strings with a +00:00 offset
#   * gateway_state.json   -> ISO-8601 for `updated_at`, but `start_time` is
#                             boot-relative jiffies, which is NOT a wall clock
#                             (as epoch it reads as January 1970)
# Everything is normalised to one thing HERE — epoch seconds as a float — so
# the page never has to guess. Values that cannot be a wall clock return None.
# --------------------------------------------------------------------------

# Below this, a number cannot plausibly be epoch seconds (1976-01-01). This is
# what rejects the gateway pid-file's boot-relative jiffies.
_MIN_PLAUSIBLE_EPOCH = 2e8


def normalise_ts(value):
    """Return epoch seconds as a float, or None if the value is not a clock."""
    if value is None:
        return None

    if isinstance(value, bool):
        return None

    if isinstance(value, (int, float)):
        seconds = float(value)
        if seconds > 1e12:          # milliseconds
            seconds /= 1000.0
        return seconds if seconds >= _MIN_PLAUSIBLE_EPOCH else None

    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            parsed = datetime.datetime.fromisoformat(text)
        except ValueError:
            try:                    # a number that arrived as a string
                return normalise_ts(float(text))
            except ValueError:
                return None
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=datetime.timezone.utc)
        return parsed.timestamp()

    return None


def iso(epoch):
    """Epoch seconds -> ISO-8601 UTC string, or None."""
    if epoch is None:
        return None
    return datetime.datetime.fromtimestamp(
        epoch, datetime.timezone.utc
    ).isoformat()


def clock(epoch):
    """Epoch seconds -> local HH:MM:SS, or None."""
    if epoch is None:
        return None
    return time.strftime("%H:%M:%S", time.localtime(epoch))


# --------------------------------------------------------------------------
# Read-only database access
# --------------------------------------------------------------------------


@contextlib.contextmanager
def ro_connect(path):
    """Open a SQLite file strictly read-only, and always close it.

    `mode=ro` refuses to create the file and refuses writes. `immutable` is
    deliberately NOT used: Hermes is writing to these files while we read, so
    we need normal locking and WAL visibility, just without write access.

    THE WAL TRAP: these databases run in WAL mode (Hermes sets journal_mode: wal), and a WAL
    reader needs the `-shm` sidecar. Hermes deletes `-wal`/`-shm` on a clean close, and a
    `mode=ro` connection is not allowed to recreate them - so opening an IDLE profile database
    fails outright with "unable to open database file". On a fresh install that meant three of
    the four agents showed "NO SESSION YET" and Home showed zero tokens, seconds after the
    installer had logged four real conversations; only the profile whose database the running
    gateway happened to hold open worked. Fall back to `mode=rw`, which may create the sidecar
    but still cannot CREATE THE DATABASE, and every statement here is a SELECT.
    """
    # WAL-visible read first, as the docstring above requires. An `immutable=1` open ignores the WAL, so the
    # newest committed rows (still in the -wal file until a checkpoint) were invisible: transcripts came back
    # empty and the dashboard could not link a turn to its session.
    try:
        conn = sqlite3.connect(
            f"file:{path}?mode=ro",
            uri=True,
            timeout=2.0,            # a busy writer must not hang the endpoint
            check_same_thread=False,
        )
        conn.execute("SELECT 1").fetchone()      # prove it really opened
    except sqlite3.Error:
        conn = sqlite3.connect(
            f"file:{path}?mode=rw",
            uri=True,
            timeout=2.0,
            check_same_thread=False,
        )
    try:
        conn.row_factory = sqlite3.Row
        yield conn
    finally:
        conn.close()


def scalar(conn, sql, default=None):
    """Run a single-value query, tolerating a missing table."""
    try:
        row = conn.execute(sql).fetchone()
    except sqlite3.Error:
        return default
    if row is None or row[0] is None:
        return default
    return row[0]


# --------------------------------------------------------------------------
# Source 1 — the Hermes state databases (sessions, messages, tokens)
# --------------------------------------------------------------------------


def read_agent_state_db(member, problems):
    """Per-agent totals from that agent's own Hermes state database.

    Each agent has its own store: the default profile uses ~/.hermes/state.db,
    the specialists use ~/.hermes/profiles/<key>/state.db.

    AGGREGATION SOURCE (chosen once, used everywhere):
      sessions/tokens/tool_calls  <- the `sessions` table ONLY.
      The `session_model_usage` table carries the SAME token totals broken
      down per model. Summing both would double-count every token, so this
      file never reads token columns from session_model_usage.
      messages                    <- COUNT(*) of the `messages` table.
    """
    db_path = Path(member["home"]) / "state.db"

    blank = {
        "sessions": 0,
        "messages": 0,
        "tokens": 0,
        "tool_calls": 0,
        "input": 0,
        "output": 0,
        "cache_read": 0,
        "reasoning": 0,
        "telegram": False,
        "reachable": False,
        "last_seen": None,
        "model": None,
        "runtime_model": None,
        "recent": [],
        "sessions_24h": 0,
        "by_model": [],
    }

    if not db_path.exists():
        return blank

    try:
        with ro_connect(db_path) as conn:
            out = dict(blank)
            # `reachable` means: this agent's own session store exists and we
            # could actually open and query it.
            out["reachable"] = True

            out["sessions"] = int(scalar(conn, "SELECT COUNT(*) FROM sessions", 0))
            out["messages"] = int(scalar(conn, "SELECT COUNT(*) FROM messages", 0))

            # All token columns come from `sessions` — see the note above.
            row = conn.execute(
                """
                SELECT COALESCE(SUM(input_tokens),      0) AS input,
                       COALESCE(SUM(output_tokens),     0) AS output,
                       COALESCE(SUM(cache_read_tokens), 0) AS cache_read,
                       COALESCE(SUM(reasoning_tokens),  0) AS reasoning,
                       COALESCE(SUM(tool_call_count),   0) AS tool_calls
                FROM sessions
                """
            ).fetchone()
            out["input"] = int(row["input"])
            out["output"] = int(row["output"])
            out["cache_read"] = int(row["cache_read"])
            out["reasoning"] = int(row["reasoning"])
            out["tool_calls"] = int(row["tool_calls"])
            # `tokens` is defined as input + output — the through-put of the
            # conversation. cache_read and reasoning are reported separately
            # rather than folded in, so nothing is hidden and nothing is
            # counted twice.
            out["tokens"] = out["input"] + out["output"]

            # A live Telegram thread means a session that actually arrived
            # over Telegram. Measured, not declared.
            out["telegram"] = (not telegram_disabled() or app_gateway_enabled()) and bool(
                scalar(
                    conn,
                    "SELECT COUNT(*) FROM sessions WHERE source = 'telegram'",
                    0,
                )
            )

            # Last seen: newest of last_activity_at / started_at, normalised.
            seen = scalar(
                conn,
                "SELECT MAX(COALESCE(last_activity_at, started_at)) FROM sessions",
            )
            out["last_seen"] = normalise_ts(seen)

            # Sessions started in the last 24h. Counted in Python rather than
            # SQL because started_at is a REAL epoch and the cutoff is easier
            # to reason about here than in a datetime() expression.
            cutoff = time.time() - 24 * 3600
            out["sessions_24h"] = sum(
                1
                for (started,) in conn.execute("SELECT started_at FROM sessions")
                if (normalise_ts(started) or 0) >= cutoff
            )

            # Per-model usage, for the "which model" label under the token
            # card. SEPARATE READOUT, NOT A TOTAL: this comes from
            # session_model_usage, whereas every token TOTAL comes from the
            # `sessions` table. These two are never added together — doing so
            # would double-count every token.
            for row in conn.execute(
                """
                SELECT model,
                       COALESCE(SUM(input_tokens), 0) + COALESCE(SUM(output_tokens), 0) AS tokens,
                       COALESCE(SUM(api_call_count), 0) AS api_calls
                FROM session_model_usage
                WHERE model IS NOT NULL AND model <> ''
                GROUP BY model
                """
            ):
                out["by_model"].append(
                    {
                        "model": row["model"],
                        "tokens": int(row["tokens"]),
                        "api_calls": int(row["api_calls"]),
                    }
                )

            # Model actually used, from the most recent session that recorded
            # one. Falls back to the profile's configured default below.
            out["model"] = scalar(
                conn,
                """
                SELECT model FROM sessions
                WHERE model IS NOT NULL AND model <> ''
                ORDER BY started_at DESC LIMIT 1
                """,
            )

            from model_status import latest_runtime_model
            out["runtime_model"] = latest_runtime_model(conn, configured_model(member), configured_provider(member))

            # The dossier's "newest session" block reads title/source/model/
            # messages/tokens off these, so they are selected here rather than
            # left undefined for the page to render as blanks.
            for row in conn.execute(
                """
                SELECT id, started_at, source, model, title,
                       message_count, input_tokens, output_tokens
                FROM sessions
                ORDER BY started_at DESC LIMIT 5
                """
            ):
                started = normalise_ts(row["started_at"])
                out["recent"].append(
                    {
                        "agent": member["key"],
                        "id": row["id"],
                        "started_at": iso(started),
                        # Local wall-clock for the dossier's "most recent
                        # session time" line.
                        "started_local": clock(started),
                        "source": row["source"],
                        "model": row["model"],
                        # Hermes leaves this NULL on every row today; the page
                        # falls back to "<source> session" when it is missing.
                        "title": row["title"],
                        "messages": int(row["message_count"] or 0),
                        # Same definition as everywhere else: input + output.
                        "tokens": int(row["input_tokens"] or 0)
                        + int(row["output_tokens"] or 0),
                    }
                )
            return out

    except sqlite3.Error as exc:
        # Locked or corrupt: degrade to nulls for this agent, keep serving.
        problems.append(f"{member['name']}: state.db unreadable ({exc})")
        unknown = dict(blank)
        unknown.update(
            {
                "sessions": None,
                "messages": None,
                "tokens": None,
                "tool_calls": None,
                "input": None,
                "output": None,
                "cache_read": None,
                "reasoning": None,
                "reachable": False,
            }
        )
        return unknown


def configured_model_block(member):
    """The agent's `model:` block from its own config.yaml, as a dict.

    Parsed with a deliberately narrow reader rather than a YAML library: the
    standard library has no YAML parser and this build installs nothing. Only
    the top-level `model:` block's one-line scalars are read, which is all
    this dashboard needs (`default`, `provider`).
    """
    config_path = Path(member["home"]) / "config.yaml"
    block = {}
    try:
        in_model_block = False
        with open(config_path, "r", encoding="utf-8") as handle:
            for line in handle:
                stripped = line.strip()
                if not stripped or stripped.startswith("#"):
                    continue
                if not line[0].isspace():
                    in_model_block = stripped.startswith("model:")
                    continue
                if in_model_block and ":" in stripped:
                    key, _, value = stripped.partition(":")
                    block[key.strip()] = value.strip().strip("'\"") or None
    except OSError:
        return {}
    return block


def configured_model(member):
    """The model this agent runs on. None when the config does not say."""
    return configured_model_block(member).get("default")


def configured_provider(member):
    """The provider SLUG behind this agent's model. None when unset.

    Must match a slug in the /api/models `providers` list — the page filters
    the model dropdown by comparing these two, so a different shape here
    empties the second dropdown for every agent.
    """
    return configured_model_block(member).get("provider")


# --------------------------------------------------------------------------
# Source 2 — the shared activity log (tasks, failures, ops, heat map)
# --------------------------------------------------------------------------


BOOT_FEED_PER_AGENT = 2      # newest tasks shown per crew card on the boot overlay
BOOT_FEED_CHARS = 30         # the card line is ~32ch wide; longer text is cut with an ellipsis


def boot_feed_payload():
    """Newest tasks per crew member for the boot overlay, read from agent-logs.db.

    Read-only, and it never raises: on any failure every list is empty, so the page keeps its
    built-in copy instead of showing an error on the splash screen."""
    agents = {member["key"]: [] for member in CREW}
    if not ACTIVITY_DB.exists():
        return {"agents": agents}
    try:
        with ro_connect(ACTIVITY_DB) as conn:
            for member in CREW:
                # A crew member can be logged under more than one name (NAME_TO_KEY holds them
                # all), so match every name that maps to this key, not only the display name.
                names = [name for name, key in NAME_TO_KEY.items() if key == member["key"]]
                marks = ",".join("?" * len(names))
                rows = conn.execute(
                    f"""
                    SELECT task_description FROM agent_logs
                    WHERE agent_name IN ({marks}) AND TRIM(COALESCE(task_description, '')) <> ''
                    ORDER BY created_at DESC, id DESC
                    LIMIT ?
                    """,
                    (*names, BOOT_FEED_PER_AGENT),
                ).fetchall()
                lines = []
                for row in rows:
                    text = " ".join(str(row["task_description"]).split())
                    if len(text) > BOOT_FEED_CHARS:
                        text = text[: BOOT_FEED_CHARS - 1].rstrip() + "\u2026"
                    lines.append(text)
                agents[member["key"]] = lines
    except sqlite3.Error:
        pass
    return {"agents": agents}


def read_activity_log(problems):
    """Every row of ~/Scylax-mission-control/agent-logs.db, normalised.

    This is the ONE source for: tasks, failed, mix, events, hourly, the heat
    map and the ops feed. None of those figures are read from Hermes.

    Rows are matched to agents by `agent_name` against the DISPLAY NAME
    (Scylax / DEV / RESEARCH / ASSISTANT) via NAME_TO_KEY. A row whose name
    matches nothing is NOT dropped: it is counted in `unmatched`, surfaced as
    a high alert, and still shown in the ops feed under the name it used.
    """
    result = {
        "rows": [],
        "available": False,
        "unmatched": 0,
        "unmatched_names": [],
    }

    if not ACTIVITY_DB.exists():
        problems.append("activity log agent-logs.db is missing")
        return result

    import crew_archive
    former = {name.casefold() for name in crew_archive.former_names(HERMES_HOME)}  # archived agents' history
    try:
        with ro_connect(ACTIVITY_DB) as conn:
            cursor = conn.execute(
                """
                SELECT id, agent_name, task_description, model_used, status, created_at
                FROM agent_logs
                ORDER BY created_at DESC, id DESC
                """
            )
            for row in cursor:
                name = (row["agent_name"] or "").strip()
                key = NAME_TO_KEY.get(name)
                if key is None and name.casefold() not in former:
                    result["unmatched"] += 1
                    if name not in result["unmatched_names"]:
                        result["unmatched_names"].append(name or "(blank)")
                status = (row["status"] or "").strip().lower()
                result["rows"].append(
                    {
                        "id": row["id"],
                        "name": name,
                        "key": key,                 # None when unmatched
                        "op": row["task_description"],
                        "model": row["model_used"], # nullable by design
                        "status": status,
                        # ISO-8601 strings in this table -> epoch float here.
                        "ts": normalise_ts(row["created_at"]),
                    }
                )
            result["available"] = True
            return result

    except sqlite3.Error as exc:
        problems.append(f"activity log unreadable ({exc})")
        return result


ACTIVITY_HISTORY_DAYS = 371      # 53 weeks: the year view, like a contribution graph


def activity_history():
    """Per-agent event counts for the last 53 weeks, for the activity calendar.

    Counted per UTC hour, sparse: [[hour_index, count], ...] where hour_index is
    epoch seconds // 3600. The page turns hours into its OWN local days, so a day
    boundary is midnight wherever the viewer is, not midnight UTC. Rows that match
    no current agent (archived or unknown names) are left out, the same as the
    hour-of-day heat map.
    """
    problems = []
    log = read_activity_log(problems)
    now = time.time()
    start = now - ACTIVITY_HISTORY_DAYS * 86400
    buckets = {member["key"]: {} for member in CREW}
    for row in log["rows"]:
        key, ts = row["key"], row["ts"]
        if key not in buckets or ts is None or ts < start or ts > now + 3600:
            continue
        hour = int(ts // 3600)
        buckets[key][hour] = buckets[key].get(hour, 0) + 1
    return {
        "now": now,
        "days": ACTIVITY_HISTORY_DAYS,
        "available": log["available"],
        "problems": problems,
        "agents": [
            {"key": member["key"], "name": member["name"],
             "hours": sorted([h, c] for h, c in buckets[member["key"]].items())}
            for member in CREW
        ],
    }


# --------------------------------------------------------------------------
# Source 3 — this machine
# --------------------------------------------------------------------------

_cpu_lock = threading.Lock()
_cpu_previous = None            # (idle_jiffies, total_jiffies)


def _mac_box_stats():
    """(cpu_pct, mem_pct) on macOS, or (None, None). There is no /proc here, so the Linux
    samplers returned None and the page rendered a confident '0%' - a machine at 40% load
    showing 0% is worse than showing nothing."""
    cpu = mem = None
    try:
        out = subprocess.run(["ps", "-A", "-o", "%cpu"], capture_output=True, text=True, timeout=5).stdout
        vals = [float(v) for v in out.split()[1:] if v.replace(".", "", 1).isdigit()]
        cores = os.cpu_count() or 1
        if vals:
            cpu = max(0.0, min(100.0, sum(vals) / cores))
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    try:
        vm = subprocess.run(["vm_stat"], capture_output=True, text=True, timeout=5).stdout
        page = 4096
        head = re.search(r"page size of (\d+)", vm)
        if head:
            page = int(head.group(1))
        counts = dict(re.findall(r"^(.+?):\s+(\d+)\.?$", vm, re.M))
        free = int(counts.get("Pages free", 0)) + int(counts.get("Pages speculative", 0))
        used = sum(int(counts.get(k, 0)) for k in
                   ("Pages active", "Pages wired down", "Pages occupied by compressor"))
        total = (free + used + int(counts.get("Pages inactive", 0))) * page
        if total:
            mem = max(0.0, min(100.0, used * page * 100.0 / total))
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return cpu, mem


def _cpu_sample():
    """Cumulative (idle, total) jiffies from /proc/stat, or None."""
    try:
        with open("/proc/stat", "r", encoding="utf-8") as handle:
            fields = handle.readline().split()
    except OSError:
        return None
    if not fields or fields[0] != "cpu":
        return None
    values = [int(v) for v in fields[1:]]
    idle = values[3] + (values[4] if len(values) > 4 else 0)   # idle + iowait
    return idle, sum(values)


def cpu_percent():
    """CPU busy % between this call and the previous one.

    Cumulative counters need two samples. The first request takes a short
    blocking sample; later requests diff against the previous request, so the
    figure is real rather than instantaneous guesswork.
    """
    global _cpu_previous
    with _cpu_lock:
        current = _cpu_sample()
        if current is None:
            return None
        previous = _cpu_previous
        if previous is None:
            time.sleep(0.1)
            previous, current = current, _cpu_sample()
            if current is None:
                return None
        _cpu_previous = current

        idle_delta = current[0] - previous[0]
        total_delta = current[1] - previous[1]
        if total_delta <= 0:
            return None
        return round(100.0 * (1.0 - idle_delta / total_delta), 1)


def read_box():
    """Live figures for this machine. Any unreadable field returns null."""
    box = {
        "cpu_pct": cpu_percent(),
        "mem_pct": None,
        "disk_pct": None,
        "load1": None,
        "hostname": socket.gethostname(),
        # The page divides load1 by this to draw the load dial; without it the
        # dial sits at 0 forever regardless of real load.
        "cores": os.cpu_count(),
    }

    try:
        meminfo = {}
        with open("/proc/meminfo", "r", encoding="utf-8") as handle:
            for line in handle:
                key, _, rest = line.partition(":")
                meminfo[key] = float(rest.strip().split()[0])   # kB
        total = meminfo.get("MemTotal")
        available = meminfo.get("MemAvailable")
        if total and available is not None:
            box["mem_pct"] = round(100.0 * (1.0 - available / total), 1)
    except (OSError, ValueError, IndexError):
        pass

    # No /proc: this is a Mac. Ask the tools that machine actually has, rather than reporting
    # a confident 0% for both figures on every Mac install.
    if box["cpu_pct"] is None or box["mem_pct"] is None:
        mac_cpu, mac_mem = _mac_box_stats()
        if box["cpu_pct"] is None and mac_cpu is not None:
            box["cpu_pct"] = round(mac_cpu, 1)
        if box["mem_pct"] is None and mac_mem is not None:
            box["mem_pct"] = round(mac_mem, 1)

    try:
        stat = os.statvfs("/")
        total_blocks = stat.f_blocks
        if total_blocks:
            used = total_blocks - stat.f_bfree
            box["disk_pct"] = round(100.0 * used / total_blocks, 1)
    except OSError:
        pass

    try:
        box["load1"] = round(os.getloadavg()[0], 2)
    except OSError:
        pass

    return box


# --------------------------------------------------------------------------
# Source 4 — the Hermes gateway
# --------------------------------------------------------------------------


def pid_is_hermes_gateway(pid):
    """True only if `pid` exists AND is really a Hermes gateway.

    Checking existence alone would be fooled by pid reuse, so the process's
    own cmdline is verified too.
    """
    if not pid:
        return False
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False

    try:
        with open(f"/proc/{pid}/cmdline", "rb") as handle:
            cmdline = handle.read().replace(b"\0", b" ").decode(
                "utf-8", "replace"
            )
    except OSError:
        # macOS has no /proc, so the read above can never succeed there and this
        # returned False for a perfectly healthy gateway - the header read
        # "GATEWAY STOPPED" on every Mac, permanently. ps is portable and still
        # shows the command line, so the pid-reuse check below is unchanged.
        try:
            cmdline = subprocess.run(
                ["ps", "-ww", "-p", str(pid), "-o", "command="],
                capture_output=True, text=True, timeout=5,
            ).stdout
        except (OSError, subprocess.SubprocessError):
            return False
    return "gateway" in cmdline and "hermes" in cmdline.lower()


def read_gateway(problems):
    """Gateway health from gateway_state.json AND a real liveness check.

    Both are needed and neither is sufficient:
      * The file is only rewritten on events, so a perfectly healthy gateway
        routinely shows an hour-old `updated_at`. Judging it by age alone
        produces false alarms all day, so age is reported, never acted on.
      * The file also keeps saying "running" forever after the process dies,
        so the field alone is not proof of life.
    A live degraded gateway remains degraded; a dead process is stopped
    regardless of the state left on disk.
    """
    gateway = {
        "state": "stopped",
        "pid": None,
        "platforms": [],
        # Extra diagnostics beyond the fixed contract, so the two inputs to
        # `state` stay separately visible.
        "file_state": None,
        "pid_alive": False,
        "updated_at": None,
        "file_age_seconds": None,
    }

    # Until a bot is set up, the packaged app runs without a gateway by design: not a fault to report.
    if os.environ.get("MPA_RUNTIME") == "packaged" and not app_gateway_enabled():
        gateway["packaged"] = True
        return gateway

    # A local test copy with Telegram off that has never run a gateway is also not a fault. A gateway
    # that ran and stopped leaves this file behind, so a real outage is still reported as one.
    if (os.environ.get("MPA_RUNTIME") != "packaged" and os.environ.get("JMC_NO_TELEGRAM") == "1"
            and not GATEWAY_STATE_FILE.exists()):
        gateway["local_only"] = True
        return gateway

    try:
        with open(GATEWAY_STATE_FILE, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as exc:
        problems.append(f"gateway_state.json unreadable ({exc})")
        return gateway

    pid = data.get("pid")
    gateway["pid"] = int(pid) if isinstance(pid, int) else None
    gateway["file_state"] = data.get("gateway_state")

    platforms = data.get("platforms")
    if isinstance(platforms, dict):
        # Persisted adapter failures from a previous process must not mark the
        # replacement gateway unhealthy after those adapters were disabled.
        current = {name: value for name, value in platforms.items()
                   if isinstance(value, dict) and value.get("writer_pid", pid) == pid}
        gateway["platforms"] = sorted(current.keys())
        gateway["platform_states"] = {name: value.get("state") for name, value in current.items()}
        gateway["unavailable_platforms"] = [name for name, state in gateway["platform_states"].items() if state != "connected"]

    updated = normalise_ts(data.get("updated_at"))
    gateway["updated_at"] = iso(updated)
    if updated is not None:
        gateway["file_age_seconds"] = int(max(0, time.time() - updated))

    gateway["pid_alive"] = pid_is_hermes_gateway(gateway["pid"])
    from gateway_health import gateway_state
    gateway["state"] = gateway_state(gateway["file_state"], gateway["pid_alive"])
    from local_gateway import gateway_notifications
    gateway["notifications"] = gateway_notifications()
    return gateway


# --------------------------------------------------------------------------
# Assembling the snapshot
# --------------------------------------------------------------------------



# ---- Mail + calendar chips, via the Composio poller's cache ----
# The dashboard NEVER calls Composio inline: /api/state runs every 3s (and on every SSE
# tick), so provider calls run in a separate scheduled poller. comms-poll.py
# polls Gmail every 5 minutes and Calendar every 10, writing comms-cache.json; we only
# read that file. If the cache is missing or old we say so rather than showing a number
# that looks current.
COMMS_POLLER = PROJECT_DIR.parent / "personal" / "comms-poll.py"
# The packaged app's bundle is sealed, so its poller state lives in the data folder (see personal/*-poll.py).
POLLER_STATE_DIR = DATA_DIR / "personal" if os.environ.get("MPA_RUNTIME") == "packaged" or _is_staging_runtime() else COMMS_POLLER.parent
COMMS_CACHE = POLLER_STATE_DIR / "comms-cache.json"
COMMS_REFRESH = POLLER_STATE_DIR / "comms-refresh.json"
STALE_MIN = 25            # older than this and the chip is marked stale
SPAWN_THROTTLE_S = 60     # never fork the poller more than once a minute
COMMS_JOB_TIMEOUT_S = 240 # two bounded provider calls plus process start-up
_comms_spawn_at = 0.0
_comms_lock = threading.Lock()
# The last poller we forked. Popen leaves a defunct child until someone waits on it, and
# `Restart=always` means this service can run for weeks, so the zombies would just pile up.
# NOT solved with signal.SIGCHLD/SIG_IGN: that would break subprocess.run()'s returncode,
# which /api/chat/send and the missions gate both depend on.
_poller_proc = None


def _clip(s, n):
    """Cut long text at a word boundary and say that it was cut. A mission summary that simply
    stops mid-word ("...runs workers in parallel and unlocks the") reads as a broken feed rather
    than a long one."""
    s = (s or "").strip()
    if len(s) <= n:
        return s
    return s[:n].rsplit(" ", 1)[0].rstrip(",;:") + "\u2026"


def _source_age(cache, payload):
    """Age is source-specific; one healthy refresh must not freshen another source."""
    timestamp = payload.get("last_success_at") or cache.get("checked_at")
    if not timestamp:
        return None
    try:
        parsed = datetime.datetime.fromisoformat(timestamp)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=datetime.timezone.utc)
        return max(0, (datetime.datetime.now(datetime.timezone.utc) - parsed).total_seconds() / 60)
    except (ValueError, TypeError):
        return None


def _cap(kind, cache, payload, age):
    return {
        "connected": bool(payload.get("connected")),
        "count": payload.get("unread") if kind == "mail" else payload.get("week"),
        "today": payload.get("today") if kind == "calendar" else None,
        "timezone": payload.get("timezone") if kind == "calendar" else None,
        "next": payload.get("next") if kind == "calendar" else None,
        "checked_at": cache.get("checked_at"),
        "checked_local": cache.get("checked_local"),
        "age_min": round(age, 1) if age is not None else None,
        "stale": bool(age is not None and age > STALE_MIN),
        # "GMAIL_FETCH_EMAILS returned nothing ()" reads as "you have no mail". Say what is
        # actually true when the toolkit was never connected.
        "reason": (("not connected - sign in from Control"
                    if "returned nothing" in str(payload.get("error") or payload.get("last_error") or "")
                    and not payload.get("connected")
                    else payload.get("error") or payload.get("last_error"))),
        "detail": payload.get("query") if kind == "mail" else payload.get("calendar"),
        # the chips are clickable: these are the rows shown in the detail panel
        "items": payload.get("items") or [],
        "capped": bool(payload.get("capped")),
        # true when there was more mail than the poller walked, so the count is a floor
        "partial": bool(payload.get("partial")),
        "refresh_state": payload.get("refresh_state") or ("ok" if payload.get("connected") else "waiting"),
        "connection_status": payload.get("connection_status") or ("connected" if payload.get("connected") else "unknown"),
        "last_attempt_at": payload.get("last_attempt_at"),
        "last_success_at": payload.get("last_success_at") or cache.get("checked_at"),
        "superseded": bool(payload.get("superseded")),
        # one entry per account when there are several, so each can be shown on its own
        "accounts": [{"label": str(label)[:30], "count": entry.get("unread" if kind == "mail" else "week") or 0,
                      "partial": bool(entry.get("partial"))}
                     for label, entry in (payload.get("by_account") or {}).items() if isinstance(entry, dict)],
        "coverage": [{"name": str(source.get("name") or key)[:120],
                      "state": str(source.get("refresh_state") or "unknown")[:30],
                      "partial": bool(source.get("partial")),
                      "age_min": round(_source_age({}, source), 1) if _source_age({}, source) is not None else None}
                     for key, source in (payload.get("calendar_sources") or {}).items()
                     if isinstance(source, dict)] if kind == "calendar" and isinstance(payload.get("calendar_sources"), dict) else [],
    }


def _hide_switched_off(out, blank):
    """Home stops showing a paused or removed service at once, without waiting for the next fetch."""
    try:
        import connections
        settings = connections.load()
    except (OSError, ValueError):
        return
    from comms_sources import home_sources
    sources=home_sources(settings)
    for kind,label in (('mail','Mail'),('calendar','Calendar')):
        provider=sources[kind]['provider']
        if kind=='mail':label={'zoho_mail':'Zoho Mail','outlook':'Microsoft Mail'}.get(provider,'Gmail')
        row = settings.get(provider)
        if isinstance(row, dict) and (row.get("paused") or row.get("removed")):
            out[kind] = {**blank, **sources[kind], "reason": f"{label} is paused or removed in Connections.",
                         "refresh_state": "off", "connection_status": "off"}


def read_capabilities():
    """Mail + calendar counts, straight from the poller's cache. No network here."""
    # Two different "no" answers, because they mean different things to whoever reads the
    # chip: the connector was never set up, versus it is set up and has not reported yet.
    if not COMMS_POLLER.exists():
        reason = "mail and calendar are not connected on this machine"
    else:
        reason = "no reading yet"
    blank = {"connected": False, "count": None, "reason": reason, "stale": True,
             "age_min": None, "items": [], "refresh_state": "waiting",
             "connection_status": "unknown", "last_attempt_at": None,
             "last_success_at": None, "superseded": False}
    out = {"mail": dict(blank), "calendar": dict(blank)}
    try:
        import connections
        from comms_sources import home_sources
        configured_connections=connections.load()
        source_settings=home_sources(configured_connections)
    except (OSError,ValueError,TypeError):
        source_settings={}
        configured_connections={}
    for kind,metadata in source_settings.items():out[kind].update(metadata)
    try:
        cache = json.loads(COMMS_CACHE.read_text())
    except (OSError, json.JSONDecodeError):
        return out
    # VALID JSON IS NOT A VALID CACHE. `json.loads("null")` succeeds and returns None, as do a
    # bare list or string - and the next `.get()` then raised AttributeError straight through
    # build_state, so /api/state answered HTTP 500 and the SSE stream carried no state at all.
    # One corrupt file took every view on the dashboard dark.
    if not isinstance(cache, dict):
        return out
    def _section(key):
        value = cache.get(key)
        return value if isinstance(value, dict) else {}      # "" and 42 are not sections either
    mail = _section("mail")
    calendar = _section("calendar")
    out["mail"] = _cap("mail", cache, mail, _source_age(cache, mail))
    out["calendar"] = _cap("calendar", cache, calendar, _source_age(cache, calendar))
    for kind,metadata in source_settings.items():out[kind].update(metadata)
    if (mail.get('provider','gmail')!=source_settings.get('mail',{}).get('provider','gmail') or
            (source_settings.get('mail',{}).get('provider')=='outlook' and mail.get('mailbox')!=configured_connections.get('outlook',{}).get('mailbox'))):
        out['mail'].update(items=[],count=None,connected=False,superseded=True,refresh_state='pending',reason='Mail source changed. Waiting for a fresh reading.')
    try:
        import connections
        selection = connections.calendar_selection()
        current_revision = selection["revision"]
        if (calendar.get('provider','googlecalendar')!=selection.get('provider','googlecalendar')
                or calendar.get("selection_revision") not in (None, current_revision)
                or (selection["account"] and calendar.get("account_id")
                    not in (None, selection.get("account_key") or selection["account"]))):
            out["calendar"].update(items=[], count=None, connected=False, superseded=True,
                                   refresh_state="pending",reason='Calendar source changed. Waiting for a fresh reading.')
    except (OSError, ValueError, TypeError):
        pass
    _hide_switched_off(out, blank)
    return out


def _pid_alive(pid):
    if not isinstance(pid, int) or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except (OSError, ProcessLookupError):
        return False


def read_comms_refresh():
    """Return a bounded coordinator snapshot without waiting on the worker."""
    blank = {"state": "idle", "id": None, "started_at": None,
             "completed_at": None, "sources": {}, "retry_after_seconds": 0}
    try:
        data = json.loads(COMMS_REFRESH.read_text())
    except (OSError, json.JSONDecodeError):
        return blank
    if not isinstance(data, dict):
        return blank
    state = data.get("state")
    if state not in {"running", "completed", "partial", "failed", "superseded"}:
        return blank
    result = dict(blank)
    result.update({
        "state": state,
        "id": str(data.get("id"))[:80] if data.get("id") else None,
        "started_at": data.get("started_at") if isinstance(data.get("started_at"), str) else None,
        "completed_at": data.get("completed_at") if isinstance(data.get("completed_at"), str) else None,
        "sources": {str(k)[:30]: str(v)[:30] for k, v in (data.get("sources") or {}).items()}
                   if isinstance(data.get("sources"), dict) else {},
    })
    if state == "running":
        age = None
        try:
            age = (datetime.datetime.now(datetime.timezone.utc)
                   - datetime.datetime.fromisoformat(result["started_at"])).total_seconds()
        except (ValueError, TypeError):
            pass
        if not _pid_alive(data.get("pid")) or (age is not None and age > COMMS_JOB_TIMEOUT_S):
            result["state"] = "failed"
            result["reason"] = "the previous refresh stopped before completing"
    return result


def _refresh_due():
    # Keep the scheduler aligned to the two source-specific poll periods.
    try:
        cache = json.loads(COMMS_CACHE.read_text())
        if not isinstance(cache, dict) or not cache.get("checked_at"):
            return True, "initial reading"
    except (OSError, json.JSONDecodeError, AttributeError, KeyError, ValueError, TypeError):
        return True, "initial reading"

    local = datetime.datetime.now().astimezone()
    if not (7 <= local.hour < 23):
        return False, "outside active hours"
    now = datetime.datetime.now(datetime.timezone.utc)
    for name, interval in (("mail", 5), ("calendar", 10)):
        source = cache.get(name) if isinstance(cache.get(name), dict) else {}
        stamp = source.get("last_attempt_at") or source.get("last_success_at") or cache.get("checked_at")
        if not stamp:
            return True, "initial reading"
        try:
            age_min = (now - datetime.datetime.fromisoformat(stamp)).total_seconds() / 60
            if age_min >= interval:
                return True, ""
        except (ValueError, TypeError):
            return True, "invalid source timestamp"
    return False, "cache is current"


def start_comms_refresh(force=False):
    """Start the single background refresh worker and return immediately."""
    global _comms_spawn_at, _poller_proc
    if not COMMS_POLLER.exists():
        return {"ok": False, "state": "unavailable", "reason": "poller is not installed"}
    with _comms_lock:
        if _poller_proc is not None and _poller_proc.poll() is not None:
            _poller_proc = None
        current = read_comms_refresh()
        if current["state"] == "running":
            return {"ok": True, **current, "started": False}
        now = time.monotonic()
        if _comms_spawn_at > 0 and now - _comms_spawn_at < SPAWN_THROTTLE_S:
            retry = max(1, int(SPAWN_THROTTLE_S - (now - _comms_spawn_at)))
            return {"ok": True, "state": "cooldown", "started": False,
                    "retry_after_seconds": retry}
        if not force:
            due, reason = _refresh_due()
            if not due:
                return {"ok": True, "state": "idle", "started": False, "reason": reason}
        import subprocess
        command = [sys.executable, str(COMMS_POLLER)] + (["--force"] if force else [])
        try:
            _poller_proc = subprocess.Popen(command, stdout=subprocess.DEVNULL,
                                            stderr=subprocess.DEVNULL, start_new_session=True)
        except (subprocess.SubprocessError, OSError) as exc:
            _poller_proc = None
            return {"ok": False, "state": "failed", "started": False,
                    "reason": str(exc)[:200]}
        _comms_spawn_at = now
        return {"ok": True, "state": "running", "started": True,
                "pid": _poller_proc.pid, "retry_after_seconds": SPAWN_THROTTLE_S}


def maybe_refresh_comms():
    """Lazy, non-blocking refresh used by state snapshots."""
    try:
        superseded = read_capabilities()["calendar"]["superseded"]
    except (OSError, ValueError, TypeError):
        superseded = False
    return start_comms_refresh(force=superseded)


# ---- GitHub: reviews, PRs, builds and notifications, via its own Composio poller ----
# Same rules as mail and calendar: the dashboard never calls Composio inline. github-poll.py
# makes two read-only calls at most every 15 minutes and writes github-cache.json; /api/state
# only reads that file, and kicks a detached refresh when the reading is old.
GITHUB_POLLER = COMMS_POLLER.parent / "github-poll.py"
GITHUB_CACHE = POLLER_STATE_DIR / "github-cache.json"
GITHUB_STALE_MIN = 40
GITHUB_REFRESH_MIN = 15
_github_spawn_at = 0.0
_github_proc = None
_github_lock = threading.Lock()


def _github_configured():
    try:
        import connections
        row = connections.load().get("github") or {}
        return bool(row.get("account")) and not row.get("paused") and not row.get("removed")
    except Exception:
        return False


def read_github():
    """GitHub section for Home, from the poller's cache. Never a network call."""
    configured = _github_configured()
    blank = {"connected": False, "configured": configured, "reason": "", "stale": True,
             "age_min": None, "error": "", "failures": None, "repos": [], "missing": [],
             "reviews": [], "review_count": 0, "prs": [], "issues": [], "issue_count": 0,
             "notifications": [], "notification_count": 0, "login": "", "picked": [], "recent": []}
    blank["reason"] = ("waiting for the first GitHub reading" if configured
                       else "GitHub is not connected. Connect it in Connections.")
    try:
        cache = json.loads(GITHUB_CACHE.read_text())
    except (OSError, json.JSONDecodeError):
        return blank
    if not isinstance(cache, dict):
        return blank
    out = dict(blank)
    for key in blank:
        if key in cache and isinstance(cache[key], type(blank[key])) and key not in ("configured",):
            out[key] = cache[key]
    if isinstance(cache.get("failures"), int):
        out["failures"] = cache["failures"]
    out["error"] = str(cache.get("error") or "")[:200]
    out["connected"] = bool(cache.get("connected")) and configured and bool(cache.get("last_success_at"))
    try:
        age = (datetime.datetime.now(datetime.timezone.utc)
               - datetime.datetime.fromisoformat(cache.get("last_success_at"))).total_seconds() / 60
        out["age_min"] = round(age, 1)
        out["stale"] = age > GITHUB_STALE_MIN
    except (TypeError, ValueError):
        pass
    if not configured:
        out.update(connected=False, reason=blank["reason"])
    elif not out["connected"]:
        out["reason"] = out["error"] or blank["reason"]
    return out


def start_github_refresh(force=False):
    """Fork the GitHub poller if its reading is old. Detached and throttled; never waits."""
    global _github_spawn_at, _github_proc
    if not GITHUB_POLLER.exists() or not _github_configured():
        return {"ok": False, "state": "unavailable"}
    with _github_lock:
        if _github_proc is not None:
            if _github_proc.poll() is None:
                return {"ok": True, "state": "running", "started": False}
            _github_proc = None
        now = time.monotonic()
        if now - _github_spawn_at < SPAWN_THROTTLE_S:
            return {"ok": True, "state": "cooldown", "started": False}
        if not force:
            prev = None
            try:
                prev = json.loads(GITHUB_CACHE.read_text()).get("checked_at")
            except (OSError, json.JSONDecodeError, AttributeError, TypeError, ValueError):
                pass
            if prev:
                local = datetime.datetime.now().astimezone()
                if not (7 <= local.hour < 23):
                    return {"ok": True, "state": "idle", "started": False}
                try:
                    age = (datetime.datetime.now(datetime.timezone.utc)
                           - datetime.datetime.fromisoformat(prev)).total_seconds() / 60
                    if age < GITHUB_REFRESH_MIN:
                        return {"ok": True, "state": "idle", "started": False}
                except (ValueError, TypeError):
                    pass
        import subprocess
        command = [sys.executable, str(GITHUB_POLLER)] + (["--force"] if force else [])
        try:
            _github_proc = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                            stderr=subprocess.DEVNULL, start_new_session=True)
        except (subprocess.SubprocessError, OSError) as exc:
            _github_proc = None
            return {"ok": False, "state": "failed", "reason": str(exc)[:200]}
        _github_spawn_at = now
        return {"ok": True, "state": "running", "started": True}


DEPLOY_STATUS_FILE = DATA_DIR / "deploy-status.json"
AZURE_DEPLOY_RESOURCE_GROUP = os.environ.get("AZURE_RESOURCE_GROUP", "mpa-staging-rg")
AZURE_DEPLOY_APP = os.environ.get("AZURE_CONTAINER_APP", "mpa-dashboard-staging")
AZURE_DEPLOY_URL = os.environ.get(
    "AZURE_APP_URL",
    "https://mpa-dashboard-staging.bravepebble-0bea20bd.westeurope.azurecontainerapps.io",
)
_DEPLOY_STATUS_CACHE = {"at": 0.0, "value": None}
_DEPLOY_STATUS_LOCK = threading.Lock()
_DEPLOY_STATUS_TTL = 30.0


def _deployment_now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def _deployment_sha(image="", revision="", build_sha=""):
    """Return a display SHA only when it can be derived from a real image/revision."""
    full = str(build_sha or "").lower()
    if not re.fullmatch(r"[0-9a-f]{40}", full):
        full = ""
    if not full:
        tag = str(image or "").rsplit(":", 1)[-1]
        if "-g" in tag:
            tag = tag.rsplit("-g", 1)[-1]
        if re.fullmatch(r"[0-9a-f]{7,40}", tag.lower()):
            full = tag.lower() if len(tag) == 40 else ""
            return tag[:7].lower(), full or None
    if full:
        return full[:7], full
    match = re.search(r"--jmc-([0-9a-f]{7,40})(?:-[a-z0-9-]+)?$", str(revision or ""), re.I)
    if match:
        return match.group(1)[:7].lower(), None
    return None, None


def _read_deployment_file():
    try:
        data = json.loads(DEPLOY_STATUS_FILE.read_text())
        return data if isinstance(data, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def _deployment_unknown(reason, cached=None):
    now = _deployment_now()
    result = {
        "state": "unknown",
        "step": 0,
        "total_steps": 0,
        "step_name": "Azure status unavailable",
        "detail": reason,
        "short_sha": None,
        "full_sha": None,
        "revision": None,
        "serving_revision": None,
        "candidate_revision": None,
        "candidate_short_sha": None,
        "image": None,
        "app_url": AZURE_DEPLOY_URL,
        "health": "Unknown",
        "verified": False,
        "stale": True,
        "source": "unavailable",
        "checked_at": None,
        "updated_at": None,
        "deployed_at": None,
        "reason": reason,
        "steps": [],
        "history": [],
    }
    if not cached:
        return result

    stamp = cached.get("updated_at") or cached.get("finished_at")
    age_seconds = None
    try:
        parsed = datetime.datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=datetime.timezone.utc)
        age_seconds = max(0.0, (datetime.datetime.now(datetime.timezone.utc) - parsed).total_seconds())
    except (TypeError, ValueError):
        pass

    recent = age_seconds is not None and age_seconds <= 300
    prior_state = cached.get("state")
    is_running = recent and prior_state == "running"
    is_recent_failure = recent and prior_state == "failed"
    candidate_revision = cached.get("revision")
    candidate_sha = cached.get("short_sha") or _deployment_sha(
        cached.get("image"), candidate_revision, cached.get("full_sha")
    )[0]
    result.update({
        "state": "running" if is_running else ("failed" if is_recent_failure else "unknown"),
        "step": cached.get("step", 0) if is_running else 0,
        "total_steps": cached.get("total_steps", 0) if is_running else 0,
        "step_name": cached.get("step_name") if is_running else "Last recorded deployment; Azure was not verified",
        "detail": cached.get("detail"),
        "candidate_revision": candidate_revision if is_running else None,
        "candidate_short_sha": candidate_sha if is_running else None,
        "last_known_revision": candidate_revision,
        "last_known_short_sha": candidate_sha,
        "last_state": prior_state,
        "health": "Checking" if is_running else "Unknown",
        "stale": not is_running,
        "source": "local-deploy-tracker",
        "checked_at": stamp,
        "updated_at": stamp,
        "deployed_at": cached.get("finished_at"),
        "reason": reason,
        "steps": cached.get("steps", []) if is_running else [],
        "history": cached.get("history", []),
    })
    return result


def _deployment_from_container_runtime():
    """A Container App can identify the revision that is serving this request."""
    revision = os.environ.get("CONTAINER_APP_REVISION", "").strip()
    app_name = os.environ.get("CONTAINER_APP_NAME", "").strip()
    if not revision or app_name != AZURE_DEPLOY_APP:
        return None
    build_sha = os.environ.get("JARVIS_BUILD_SHA", "")
    short_sha, full_sha = _deployment_sha(revision=revision, build_sha=build_sha)
    now = _deployment_now()
    return {
        "state": "completed",
        "step": 5,
        "total_steps": 5,
        "step_name": "Serving this revision",
        "detail": app_name,
        "short_sha": short_sha,
        "full_sha": full_sha,
        "revision": revision,
        "serving_revision": revision,
        "candidate_revision": None,
        "candidate_short_sha": None,
        "image": None,
        "app_url": AZURE_DEPLOY_URL,
        "health": "Healthy",
        "verified": True,
        "stale": False,
        "source": "container-runtime",
        "checked_at": now,
        "updated_at": now,
        "deployed_at": None,
        "reason": None,
        "steps": [],
        "history": [],
    }


def _run_azure_json(az_path, *args):
    try:
        result = subprocess.run(
            [az_path, *args],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if result.returncode != 0:
            return None
        value = json.loads(result.stdout or "null")
        return value
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def _deployment_from_azure_cli():
    """On the local Mac, use Azure CLI to read the real serving Container App revision."""
    az_path = shutil.which("az")
    if not az_path:
        for candidate in ("/opt/homebrew/bin/az", "/usr/local/bin/az"):
            if Path(candidate).is_file() and os.access(candidate, os.X_OK):
                az_path = candidate
                break
    if not az_path:
        return None

    app = _run_azure_json(
        az_path,
        "containerapp", "show",
        "--name", AZURE_DEPLOY_APP,
        "--resource-group", AZURE_DEPLOY_RESOURCE_GROUP,
        "--query",
        "{image:properties.template.containers[0].image,latestRevision:properties.latestRevisionName,"
        "latestReadyRevision:properties.latestReadyRevisionName,provisioningState:properties.provisioningState,"
        "mode:properties.configuration.activeRevisionsMode,traffic:properties.configuration.ingress.traffic}",
        "-o", "json",
    )
    revisions = _run_azure_json(
        az_path,
        "containerapp", "revision", "list",
        "--name", AZURE_DEPLOY_APP,
        "--resource-group", AZURE_DEPLOY_RESOURCE_GROUP,
        "--query",
        "[].{name:name,active:properties.active,health:properties.healthState,running:properties.runningState,"
        "created:properties.createdTime,image:properties.template.containers[0].image}",
        "-o", "json",
    )
    if not isinstance(app, dict) or not isinstance(revisions, list):
        return None

    by_name = {row.get("name"): row for row in revisions if isinstance(row, dict) and row.get("name")}
    latest_name = app.get("latestRevision")
    ready_name = app.get("latestReadyRevision")
    candidate = by_name.get(latest_name, {})
    serving = by_name.get(ready_name, {})
    traffic = app.get("traffic") or []
    traffic_to_latest = any(
        item.get("latestRevision") is True and int(item.get("weight") or 0) >= 100
        for item in traffic if isinstance(item, dict)
    )
    candidate_health = candidate.get("health") or "Unknown"
    serving_health = serving.get("health") or "Unknown"
    verified = (
        bool(latest_name)
        and latest_name == ready_name
        and app.get("provisioningState") == "Succeeded"
        and candidate_health == "Healthy"
        and candidate.get("active") is True
        and traffic_to_latest
    )
    failed = app.get("provisioningState") == "Failed" or candidate_health in {"Unhealthy", "Failed"}
    state = "completed" if verified else ("failed" if failed else "running")
    serving_revision = ready_name or None
    serving_image = serving.get("image") or (app.get("image") if verified else None)
    short_sha, full_sha = _deployment_sha(serving_image, serving_revision)
    candidate_image = candidate.get("image")
    candidate_sha, candidate_full_sha = _deployment_sha(candidate_image, latest_name)
    now = _deployment_now()

    return {
        "state": state,
        "step": 5 if verified else 4,
        "total_steps": 5,
        "step_name": "Live and healthy" if verified else "Waiting for Azure revision readiness",
        "detail": AZURE_DEPLOY_APP,
        "short_sha": short_sha,
        "full_sha": full_sha,
        "revision": serving_revision,
        "serving_revision": serving_revision,
        "candidate_revision": latest_name if latest_name != ready_name else None,
        "candidate_short_sha": candidate_sha if latest_name != ready_name else None,
        "candidate_full_sha": candidate_full_sha if latest_name != ready_name else None,
        "image": serving_image,
        "candidate_image": candidate_image if latest_name != ready_name else None,
        "app_url": AZURE_DEPLOY_URL,
        "health": serving_health if verified else candidate_health,
        "serving_health": serving_health,
        "verified": verified,
        "stale": False,
        "source": "azure-cli",
        "checked_at": now,
        "updated_at": now,
        "deployed_at": serving.get("created"),
        "reason": None if verified else ("Azure revision is not ready yet" if not failed else "Latest Azure revision is unhealthy"),
        "steps": [] if verified else [
            {"name": "Build image", "state": "done"},
            {"name": "Wait for Azure traffic and health", "state": "running" if not failed else "failed"},
        ],
        "history": [],
    }


def read_deployment():
    """Return verified live Azure state, or an explicitly unverified local record."""
    now = time.time()
    with _DEPLOY_STATUS_LOCK:
        cached = _DEPLOY_STATUS_CACHE.get("value")
        if cached is not None and now - _DEPLOY_STATUS_CACHE["at"] < _DEPLOY_STATUS_TTL:
            return dict(cached)

        data = _deployment_from_container_runtime() or _deployment_from_azure_cli()
        if data is None:
            reason = "Azure CLI is unavailable or not authenticated; live revision could not be checked"
            data = _deployment_unknown(reason, _read_deployment_file())
        _DEPLOY_STATUS_CACHE.update({"at": now, "value": data})
        return dict(data)


def trigger_azure_deploy():
    """Trigger deliberate promotion to the dedicated dashboard staging app."""
    lock_file = PROJECT_DIR.parent / ".git" / "mpa-staging-deploy.lock"
    if lock_file.exists():
        try:
            pid = int(lock_file.read_text().strip())
            os.kill(pid, 0)
            return {"ok": False, "error": f"Deployment already running (PID {pid})"}
        except (ValueError, OSError):
            pass

    script = PROJECT_DIR.parent / "scripts" / "deploy-azure.sh"
    if not script.exists():
        return {"ok": False, "error": "deploy-azure.sh not found"}

    def _run():
        import subprocess
        subprocess.run(["bash", str(script), "--force"], cwd=str(PROJECT_DIR.parent))

    t = threading.Thread(target=_run, daemon=True)
    t.start()
    return {"ok": True, "started": True, "message": "Deployment initiated"}



# ---- is Telegram actually connected, right now ------------------------------------------
# The crew's per-agent `telegram` flag answers "has this agent ever been reached over
# Telegram" - a historical fact that latches true forever. During a real 21-minute Telegram
# outage on a live box this dashboard showed "all systems operational" throughout, because
# nothing here ever measured the connection. Hermes' adapter fails intermittently at startup
# and retries forever without recovering (only a process restart clears it), so "the gateway
# is running" is not the same as "the bot is listening".
_TG_LIVE_CACHE = {"at": 0.0, "value": None}
_TG_LIVE_TTL = 45


def telegram_live():
    """(state, detail): 'up' | 'down' | 'unknown' | 'disabled'."""
    if telegram_disabled() and not app_gateway_enabled():
        return "disabled", "Telegram is disabled for this local dashboard."
    now = time.time()
    if _TG_LIVE_CACHE["value"] and now - _TG_LIVE_CACHE["at"] < _TG_LIVE_TTL:
        return _TG_LIVE_CACHE["value"]
    result = ("unknown", "")
    try:
        # No gateway, no Telegram. Saying "up" while the gateway is stopped is the same lie
        # in a different place.
        if read_gateway([]).get("state") != "running":
            _TG_LIVE_CACHE.update({"at": now, "value": ("down", "the gateway is not running")})
            return _TG_LIVE_CACHE["value"]
        log = HERMES_HOME / "logs" / "gateway.log"
        raw = []
        if log.exists():
            with open(log, "rb") as handle:          # tail only: this file reaches hundreds of MB
                handle.seek(0, 2)
                handle.seek(max(0, handle.tell() - 200_000))
                raw = handle.read().decode("utf-8", "replace").splitlines()[-400:]
        lines = [ln for ln in raw if "Telegram" in ln or "telegram" in ln]
        if lines:
            last = lines[-1]
            if re.search(r"Failed to connect to Telegram|no connected platforms", last, re.I):
                reason = last.split("Failed to connect to Telegram:")[-1].strip()[:120]
                result = ("down", reason or "the gateway could not connect")
            else:
                result = ("up", "")
    except OSError:
        pass
    _TG_LIVE_CACHE.update({"at": now, "value": result})
    return result


# ---- is the speech engine actually alive -------------------------------------------------
# Control claimed "SCENARIO 1 - ACTIVE - Kokoro answers on this machine" with the voice service
# stopped, and /api/state raised no alert: nothing anywhere probed the port. The buyer found out
# by clicking and hearing silence.
_VOICE_UP_CACHE = {"at": 0.0, "up": None}
_VOICE_UP_TTL = 20


def _restart_voice_cmd():
    """The command that restarts the voice service ON THIS MACHINE.

    Printing both platforms' commands and leaving the buyer to work out which is theirs was
    the old shape; it also put a bare "systemctl" into a payload that ships to macOS
    untranslated, which the generator's payload lint catches.
    """
    if sys.platform == "darwin":
        return "launchctl kickstart -k gui/$(id -u)/com.komputermechanic.my-personal-assistant-voice"
    return "systemctl --user restart my-personal-assistant-voice"


def voice_installed():
    """Is there a local voice engine ON THIS BOX at all, or did the buyer decline it?

    `JMC_NO_VOICE=1` leaves an empty ~/Scylax-voice with a logs/ directory and nothing else -
    no server, no venv, no launch agent. Treating that as "the engine is down" produced a
    high-severity alert, on every page, pointing at a service that was never installed.
    """
    runtime = os.environ.get("MPA_RUNTIME_ROOT")
    if runtime:
        # Packaged: the voice engine is part of the bundle. Installed means its server and voices are present.
        base = Path(runtime) / "backend" / "voice"
        return (base / "voice-server.py").exists() and (base / "models").is_dir()
    base = Path(os.environ.get("JMC_VOICE_DIR", str(Path.home() / "jarvis-voice")))
    return (base / "voice-server.py").exists() and (base / ".venv").exists()


def voice_engine_up():
    now = time.time()
    if _VOICE_UP_CACHE["up"] is not None and now - _VOICE_UP_CACHE["at"] < _VOICE_UP_TTL:
        return _VOICE_UP_CACHE["up"]
    up = False
    if not voice_identity_ok():
        _VOICE_UP_CACHE.update({"at": now, "up": False})
        return False
    try:
        local_url = f"{KOKORO_URL}/health"
        with urllib.request.urlopen(local_url, timeout=2) as r:
            # 200 is not "healthy": this service answers 200 with {"ok": false, "error":
            # "Model file not found"} when its model is missing or half-downloaded. Reading
            # only the status code reported a working voice that could not speak a word.
            body = json.loads(r.read().decode("utf-8", "replace") or "{}")
            up = r.status == 200 and body.get("ok") is not False
    except Exception:      # noqa: BLE001 - any failure means "not answering"
        up = False
    _VOICE_UP_CACHE.update({"at": now, "up": up})
    return up


def _channel_for(member, telegram_ready):
    """What channel this agent ACTUALLY has, not the one the roster was written with.

    Every dossier row read "CHANNEL — TELEGRAM" even on an install with no Telegram at all
    (JMC_NO_TELEGRAM leaves no plugin, no topics.json, and /api/state reporting telegram:false).
    A dashboard that names a channel the buyer has not got is describing someone else's install.
    """
    if telegram_ready:
        return "telegram"
    return "dashboard"


def build_state():
    """Build the whole /api/state payload. Never raises for missing data."""
    maybe_refresh_crew()
    now = time.time()
    problems = []           # collected into `alerts`
    notes = []              # collected into `events`

    log = read_activity_log(problems)
    rows = log["rows"]

    window_start = now - ACTIVITY_WINDOW_HOURS * 3600

    # ---- per-agent counters from the activity log ------------------------
    per_key = {
        member["key"]: {
            "tasks": 0,
            "failed": 0,
            "events": 0,
            "mix": {"completed": 0, "running": 0, "failed": 0},
            "last_log": None,
        }
        for member in CREW
    }

    for row in rows:
        key = row["key"]
        if key is None:
            continue                        # counted in log["unmatched"]
        bucket = per_key[key]
        bucket["tasks"] += 1
        if row["status"] == "failed":
            bucket["failed"] += 1
        if row["status"] in bucket["mix"]:
            bucket["mix"][row["status"]] += 1
        if row["ts"] is not None:
            if row["ts"] >= window_start:
                bucket["events"] += 1
            if bucket["last_log"] is None or row["ts"] > bucket["last_log"]:
                bucket["last_log"] = row["ts"]

    matched_tasks = sum(b["tasks"] for b in per_key.values())

    # Per-agent sparkline over the same 13 clock hours as the crew-wide one.
    # The Agents view's stat cards sit beside a feed that is filtered to one
    # agent, so they need that agent's own counts rather than the crew total.
    hour_now = int(now // 3600)
    for member in CREW:
        buckets = [0] * HOURLY_BUCKETS
        for row in rows:
            if row["key"] != member["key"] or row["ts"] is None:
                continue
            offset = hour_now - int(row["ts"] // 3600)
            if 0 <= offset < HOURLY_BUCKETS:
                buckets[HOURLY_BUCKETS - 1 - offset] += 1
        per_key[member["key"]]["hourly"] = buckets

    # Each agent's state database is read exactly ONCE per request, and the
    # result is reused for both the crew cards and the session totals. Reading
    # it twice would double the open/close churn for no benefit.
    hermes_by_key = {
        member["key"]: read_agent_state_db(member, problems) for member in CREW
    }

    # ---- crew ------------------------------------------------------------
    crew = []
    for member in CREW:
        hermes = hermes_by_key[member["key"]]
        bucket = per_key[member["key"]]

        last_seen_candidates = [
            value
            for value in (hermes["last_seen"], bucket["last_log"])
            if value is not None
        ]
        last_seen = max(last_seen_candidates) if last_seen_candidates else None

        if last_seen is None:
            state = "idle"
        elif now - last_seen <= ACTIVE_WITHIN_SECONDS:
            state = "active"
        elif now - last_seen <= ACTIVITY_WINDOW_HOURS * 3600:
            state = "standby"
        else:
            state = "idle"

        # `share` is this agent's percentage of all crew activity, where "crew
        # activity" is defined as rows in the activity log. ONE source: the
        # activity log. It is not blended with session counts.
        share = (
            int(round(100.0 * bucket["tasks"] / matched_tasks))
            if matched_tasks
            else 0
        )

        crew.append(
            {
                "key": member["key"],
                "name": member["name"],
                "code": member["code"],
                "initials": member["initials"],
                "role": member["role"],
                "tagline": member["tagline"],
                "state": state,
                # Configured default first (what it runs on), falling back to
                # the model its last session actually recorded.
                "model": configured_model(member) or hermes["model"],
                "configuredModel": configured_model(member),
                "configuredProvider": configured_provider(member),
                "runtimeModel": hermes["runtime_model"],
                # what this agent ACTUALLY has, not what the roster was written with
                "channel": _channel_for(member, hermes["telegram"]),
                "telegram": hermes["telegram"],
                # its routed Telegram topic id, if it has one (the Specialists list shows it)
                "telegram_topic": telegram_topic_for(member["key"]),
                # routed to a topic that was deleted in Telegram (found by check_topic_health)
                "telegram_topic_lost": any(t in _TOPIC_HEALTH["dead"] for t in _telegram_profile_topics(member["key"])),
                "reachable": hermes["reachable"],
                "share": share,
                "sessions": hermes["sessions"],
                "messages": hermes["messages"],
                "tokens": hermes["tokens"],
                "tasks": bucket["tasks"],
                "failed": bucket["failed"],
                "events": bucket["events"],
                "mix": bucket["mix"],
                "last_seen": iso(last_seen),
                # Local wall-clock of this agent's newest activity, for the
                # dossier's "most recent session time" line.
                "last_seen_local": clock(last_seen),
                "hourly": bucket["hourly"],
                "sessions_24h": hermes["sessions_24h"],
            }
        )

    # Kick the mail/calendar poller if its cache is stale. Detached and throttled by
    # maybe_refresh_comms itself, so this snapshot never waits on a network call.
    maybe_refresh_comms()
    start_github_refresh()

    # ---- ops feed (activity log, newest first) ---------------------------
    ops = []
    for row in rows[:60]:
        ops.append(
            {
                # NOTE: the key is "t", not "at".
                "t": clock(row["ts"]),
                "agent": row["name"] or "UNKNOWN",
                "op": row["op"],
                "state": "failed" if row["status"] == "failed" else "ok",
                "model": row["model"],
            }
        )

    # ---- session totals (Hermes state databases) -------------------------
    totals = {
        "sessions": 0,
        "messages": 0,
        "tokens": 0,
        "tool_calls": 0,
        "input": 0,
        "output": 0,
        "cache_read": 0,
        "reasoning": 0,
        # Sessions started in the last 24h, summed from the same `sessions`
        # tables the session count comes from.
        "sessions_24h": 0,
        # Cost in dollars is NOT derivable from disk. Every session records
        # actual_cost_usd = NULL, cost_status = 'included', pricing_version =
        # NULL: the provider is an openai-codex subscription, so Hermes does
        # not price these tokens. Returning 0 would read as "free"; the truth
        # is "not measured". Hence null. See the matching alert.
        "cost": None,
    }
    recent = []
    by_model = {}
    for member in CREW:
        hermes = hermes_by_key[member["key"]]
        for entry in hermes["by_model"]:
            bucket = by_model.setdefault(
                entry["model"], {"model": entry["model"], "tokens": 0, "api_calls": 0}
            )
            bucket["tokens"] += entry["tokens"]
            bucket["api_calls"] += entry["api_calls"]
        for field in ("sessions", "messages", "tokens", "tool_calls",
                      "input", "output", "cache_read", "reasoning",
                      "sessions_24h"):
            value = hermes[field]
            # If ANY agent's store was unreadable, the total is unknowable —
            # it becomes null rather than a quietly-too-small number.
            if value is None:
                totals[field] = None
            elif totals[field] is not None:
                totals[field] += value
        recent.extend(hermes["recent"])

    recent.sort(key=lambda item: item["started_at"] or "", reverse=True)
    recent = recent[:12]

    # Busiest model first — this is the label under the token card, not a total.
    models = sorted(by_model.values(), key=lambda m: m["tokens"], reverse=True)

    # ---- heat map: hour-of-day buckets across the last 7 days -------------
    # Bucketed in UTC ON PURPOSE. This box runs Etc/UTC, so server-local would
    # look right here and be wrong on any viewer whose clock is not UTC. The
    # page rotates these buckets by the BROWSER's own UTC offset before it
    # draws them, so the heat map reads in whoever is looking at it's time
    # zone. `meta.heatmap_basis` records that contract.
    heat_window_start = now - HEATMAP_WINDOW_HOURS * 3600
    heat_rows = []
    heat_max = 0
    heat_total = 0
    hour_totals = [0] * 24
    for member in CREW:
        counts = [0] * 24
        for row in rows:
            if row["key"] != member["key"] or row["ts"] is None:
                continue
            if row["ts"] < heat_window_start:
                continue
            hour = time.gmtime(row["ts"]).tm_hour
            counts[hour] += 1
            hour_totals[hour] += 1
        total = sum(counts)
        heat_total += total
        heat_max = max(heat_max, max(counts) if counts else 0)
        heat_rows.append(
            {
                "key": member["key"],
                "name": member["name"],
                "counts": counts,
                "total": total,
            }
        )

    heatmap = {
        "rows": heat_rows,
        "max": heat_max,
        "total_events": heat_total,
        # null rather than 0 when there is nothing to peak at — hour 0 is a
        # real hour and would be a lie here.
        "peak_hour": (
            max(range(24), key=lambda h: hour_totals[h]) if heat_total else None
        ),
    }

    # ---- hourly sparkline: the last 13 clock hours, oldest first ---------
    hourly = [0] * HOURLY_BUCKETS
    hour_now = int(now // 3600)
    for row in rows:
        if row["ts"] is None:
            continue
        offset = hour_now - int(row["ts"] // 3600)
        if 0 <= offset < HOURLY_BUCKETS:
            hourly[HOURLY_BUCKETS - 1 - offset] += 1

    # ---- machine and gateway --------------------------------------------
    box = read_box()
    gateway = read_gateway(problems)
    tg_state, tg_detail = telegram_live()
    gateway["telegram"] = tg_state
    gateway["telegram_detail"] = tg_detail
    if not voice_engine_up():
        # A high-severity alert telling the buyer to "restart the Scylax-voice service" is a lie
        # on a JMC_NO_VOICE install: there is no such service to restart, nothing is broken, and
        # the remedy is impossible. Deliberate absence is a setting, not a fault.
        if voice_installed():
            problems.append(
                "The voice engine is not answering: greetings and push-to-talk will be silent. "
                "Fix: restart the Scylax-voice service"
            )
        elif not _google_tts_key() and not read_el_key():
            notes.append(
                "Voice is not installed on this machine, so the crew answers in text only. "
                "Everything else works normally."
            )
    if tg_state == "down":
        problems.append(
            "Telegram is not connected: messages you send the bot will go unanswered "
            f"({tg_detail}). Fix: hermes gateway restart"
        )

    # ---- events ----------------------------------------------------------
    if gateway["state"] in ("running", "degraded"):
        notes.append(
            f"Gateway {gateway['state']} (pid {gateway['pid']}), "
            f"platforms: {', '.join(gateway['platforms']) or 'none'}"
        )
    else:
        notes.append(
            f"Gateway not confirmed running "
            f"(file says {gateway['file_state']}, pid alive: {gateway['pid_alive']})"
        )

    if log["available"]:
        notes.append(f"Activity log: {len(rows)} rows, {matched_tasks} matched to crew")
    else:
        notes.append("Activity log unavailable")

    if log["unmatched"]:
        notes.append(
            f"{log['unmatched']} activity rows matched no known agent: "
            f"{', '.join(log['unmatched_names'])}"
        )

    reachable = sum(1 for member in crew if member["reachable"])
    notes.append(f"{reachable}/{len(crew)} agents have a readable session store")
    for row in rows[:3]:
        notes.append(f"{row['name']}: {row['op']} ({row['status']})")

    # ---- alerts ----------------------------------------------------------
    alerts = []
    if gateway["state"] == "degraded":
        alerts.append({"level": "warn", "text": "Hermes gateway degraded; unavailable platforms: " + ", ".join(gateway.get("unavailable_platforms", []))})
    elif gateway["state"] != "running" and not gateway.get("packaged") and not gateway.get("local_only"):
        alerts.append({"level": "high", "text": "Hermes gateway is not confirmed running"})
    if log["unmatched"]:
        alerts.append(
            {
                "level": "high",
                "text": (
                    f"{log['unmatched']} activity-log rows use an unknown agent name "
                    f"({', '.join(log['unmatched_names'])}) and are excluded from "
                    "per-agent figures"
                ),
            }
        )
    for member in crew:
        if not member["reachable"]:
            alerts.append(
                {"level": "info", "text": f"{member['name']} has no readable session store yet"}
            )
    if not any(member["telegram"] for member in crew):
        alerts.append(
            {"level": "info", "text": "No agent has a Telegram-sourced session yet"}
        )
    alerts.append(
        {
            "level": "info",
            "text": "Cost in USD is null: this provider records no per-token price on disk",
        }
    )
    for problem in problems:
        alerts.append({"level": "high", "text": problem})

    # A mirror that failed within the last hour is news the owner needs on screen: the turn
    # succeeded on the dashboard, so nothing else on this page would ever hint that Telegram
    # did not get it.
    if _MIRROR_FAIL["text"] and time.time() - _MIRROR_FAIL["at"] < 3600:
        alerts.append({
            "level": "high",
            "text": f"Telegram mirror failed for {_MIRROR_FAIL['agent']}: "
                    f"{_MIRROR_FAIL['text']} - the reply was NOT sent to Telegram",
        })

    return {
        "crew": crew,
        "ops": ops,
        "sessions": {"totals": totals, "recent": recent, "by_model": models},
        # Mail and calendar chips, read from the poller's cache - never a live call.
        # With Composio unconnected there is no cache, and read_capabilities() reports
        # not-connected with the reason rather than inventing a 0.
        "capabilities": read_capabilities(),
        "comms_refresh": read_comms_refresh(),
        "github": read_github(),
        "deployment": read_deployment(),
        "heatmap": heatmap,
        "hourly": hourly,
        "hourly_peak": max(hourly) if hourly else 0,
        "box": box,
        "gateway": gateway,
        "events": notes,
        "alerts": alerts,
        "version": VERSION,
        # Extra, outside the fixed contract: what the numbers mean.
        "meta": {
            "generated_at": iso(now),
            "activity_window_hours": ACTIVITY_WINDOW_HOURS,
            "heatmap_window_hours": HEATMAP_WINDOW_HOURS,
            # The page must rotate heatmap counts by its own UTC offset.
            "heatmap_basis": "utc_hour_of_day",
            "activity_rows": len(rows),
            "activity_unmatched": log["unmatched"],
            "token_definition": "tokens = input + output (cache_read and reasoning reported separately)",
        },
    }


# --------------------------------------------------------------------------
# Talking to the crew — history, and running a real turn
# --------------------------------------------------------------------------


def member_by_key(key):
    for member in CREW:
        if member["key"] == key:
            return member
    return None


# The conversations the owner talks in. A scheduled job (cron), a one-shot and every other integration start
# sessions of their own; "the newest session" of ANY source let the morning brief take over the chat, so the
# next dashboard message landed in the job's conversation and the agent had forgotten the owner's (2026-10-19,
# vault _shared/dashboard-chat-standard.md).
TALK_SOURCES = ("telegram", "cli", "whatsapp", "discord", "slack", "signal", "matrix", "mattermost", "sms", "email")
DASHBOARD_CHAT_SESSIONS = DATA_DIR / "dashboard-chat-sessions.json"
DASHBOARD_CHAT_RESET = DATA_DIR / "dashboard-chat-reset.json"
_dashboard_chat_sessions_lock = threading.Lock()


def _dashboard_chat_reset_at():
    """Keep older Hermes conversations intact while starting a fresh dashboard chat."""
    try:
        value = json.loads(DASHBOARD_CHAT_RESET.read_text(encoding="utf-8"))
        return float(value.get("reset_at", 0)) if isinstance(value, dict) else 0
    except (OSError, ValueError, TypeError):
        return 0


def _dashboard_session_id(member):
    try:
        remembered = json.loads(DASHBOARD_CHAT_SESSIONS.read_text(encoding="utf-8"))
        return remembered.get(member["key"]) if isinstance(remembered, dict) else None
    except (OSError, ValueError, TypeError):
        return None


def _remember_dashboard_session(member, cli_stderr, cli_stdout="", user_text=""):
    match = re.search(r"(?m)^session_id:\s*([A-Za-z0-9_-]+)\s*$", cli_stderr or "")
    if not match:
        match = re.search(r"hermes --resume\s+([A-Za-z0-9_-]+)", cli_stdout or "")
    if not match:
        match = re.search(r"(?m)^Session:\s*([A-Za-z0-9_-]+)\s*$", cli_stdout or "")
    if not match and user_text:
        # Oneshot mode prints only the answer, so there is no session line to read. Fall back to the
        # newest oneshot session whose user message is exactly the text that was just sent.
        try:
            with ro_connect(Path(member["home"]) / "state.db") as conn:
                row = conn.execute(
                    "SELECT s.id FROM sessions s JOIN messages m ON m.session_id = s.id "
                    "WHERE s.source = 'oneshot' AND m.role = 'user' AND m.content = ? "
                    "ORDER BY s.started_at DESC LIMIT 1",
                    (user_text,),
                ).fetchone()
        except sqlite3.Error:
            row = None
        if row:
            match = re.match(r"(.+)", row[0])
    if not match:
        return
    session_id = match.group(1)
    if not user_text:
        return
    try:
        with ro_connect(Path(member["home"]) / "state.db") as conn:
            found = conn.execute(
                "SELECT 1 FROM sessions s JOIN messages m ON m.session_id = s.id "
                "WHERE s.id = ? AND s.source IN ('oneshot', 'cli', 'api_server') "
                "AND m.role = 'user' AND m.content = ? LIMIT 1",
                (session_id, user_text),
            ).fetchone()
        if not found:
            return
    except sqlite3.Error:
        return
    with _dashboard_chat_sessions_lock:
        try:
            remembered = json.loads(DASHBOARD_CHAT_SESSIONS.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            remembered = {}
        if not isinstance(remembered, dict):
            remembered = {}
        remembered[member["key"]] = session_id
        DASHBOARD_CHAT_SESSIONS.parent.mkdir(parents=True, exist_ok=True)
        temp = DASHBOARD_CHAT_SESSIONS.with_suffix(".json.new")
        temp.write_text(json.dumps(remembered), encoding="utf-8")
        os.replace(temp, DASHBOARD_CHAT_SESSIONS)


def newest_session(member):
    """(session_id, source) of the conversation this agent and the owner used most recently, or (None, None).

    Most recent by its last message, not by when it started: a long Telegram conversation started weeks ago is
    still the live one. Read-only, like every other look at Hermes' own state.
    """
    db_path = Path(member["home"]) / "state.db"
    if not db_path.exists():
        return None, None
    try:
        with ro_connect(db_path) as conn:
            dashboard_session = _dashboard_session_id(member)
            reset_at = _dashboard_chat_reset_at()
            q = ",".join("?" * len(TALK_SOURCES))
            row = conn.execute(
                "SELECT s.id, s.source, MAX(m.timestamp) AS last FROM sessions s "
                "LEFT JOIN messages m ON m.session_id = s.id "
                "WHERE (s.source IN (%s) OR s.id = ?) AND COALESCE(s.started_at, 0) > ? GROUP BY s.id "
                "ORDER BY COALESCE(MAX(m.timestamp), s.started_at) DESC LIMIT 1" % q,
                (*TALK_SOURCES, dashboard_session, reset_at)
            ).fetchone()
            return (row["id"], row["source"]) if row else (None, None)
    except sqlite3.Error:
        return None, None


def session_uses_profile_model(member, session_id):
    """Whether a resumed session still uses this profile's selected model.

    Hermes pins the launch model in each session and rejects a different -m on
    --resume. Starting a new session keeps the older conversation intact.
    """
    selected_model = configured_model(member)
    if not session_id or not selected_model:
        return True
    try:
        with ro_connect(Path(member["home"]) / "state.db") as conn:
            row = conn.execute("SELECT model, model_config FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if not row or not row["model"]:
            return True
        if row["model"] != selected_model:
            return False
        metadata = json.loads(row["model_config"] or "{}")
        runtime = metadata.get("gateway_runtime") or {} if isinstance(metadata, dict) else {}
        provider = configured_provider(member)
        return (not provider or not isinstance(runtime, dict)
                or not runtime.get("provider") or runtime["provider"] == provider)
    except (OSError, ValueError, TypeError, sqlite3.Error):
        return True  # Preserve the existing session when its metadata is unreadable.


def session_has_current_identity(member, session_id):
    """Whether a session started after this agent's SOUL.md last changed.

    Hermes freezes the system prompt when a session starts, so an older session keeps answering
    with the identity it began with. Starting a new session keeps the older conversation intact.
    """
    try:
        changed = (Path(member["home"]) / "SOUL.md").stat().st_mtime
        with ro_connect(Path(member["home"]) / "state.db") as conn:
            row = conn.execute("SELECT started_at FROM sessions WHERE id = ?", (session_id,)).fetchone()
        return not row or not row["started_at"] or row["started_at"] >= changed
    except (OSError, TypeError, sqlite3.Error):
        return True  # Preserve the existing session when either side is unreadable.


def session_can_resume(member, session_id):
    return session_uses_profile_model(member, session_id) and session_has_current_identity(member, session_id)


def chat_history(member):
    """That agent's newest conversation, in the shape the page reads.

    Only the conversation itself: roles `user` and `assistant` with actual
    text. Tool calls, tool results and system notices are not messages and
    would turn the transcript into a log file, so they are excluded in SQL.

    `ts` is epoch MILLISECONDS. The page hands it straight to `new Date()`,
    which reads milliseconds — returning seconds would date every message to
    January 1970. Hermes stores `messages.timestamp` as a REAL epoch in
    seconds, so the conversion happens here, in the server.
    """
    session_id, source = newest_session(member)
    out = {"session": session_id, "telegram": source == "telegram", "messages": []}
    if not session_id:
        return out

    db_path = Path(member["home"]) / "state.db"
    try:
        with ro_connect(db_path) as conn:
            for row in conn.execute(
                """
                SELECT role, content, timestamp
                FROM messages
                WHERE session_id = ?
                  AND role IN ('user', 'assistant')
                  AND content IS NOT NULL AND TRIM(content) <> ''
                  AND tool_call_id IS NULL
                  AND tool_calls   IS NULL
                  AND tool_name    IS NULL
                ORDER BY timestamp ASC, id ASC
                """,
                (session_id,),
            ):
                seconds = normalise_ts(row["timestamp"])
                out["messages"].append(
                    {
                        # The page's two roles. Hermes calls it "assistant".
                        "role": "user" if row["role"] == "user" else "agent",
                        "text": row["content"],
                        # MILLISECONDS. The field is "ts" — the renderer reads
                        # that exact name.
                        "ts": int(seconds * 1000) if seconds is not None else None,
                    }
                )
    except sqlite3.Error:
        pass
    return out


def strip_cli_framing(raw):
    """Return just the agent's answer from `hermes chat -q` output.

    A resumed session prints a banner first ("↻ Resumed session …", the YOLO
    notice, a rule) and a session summary afterwards ("Resume this session
    with: …", Session/Duration/Messages). Neither belongs in a chat bubble.

    The answer itself is printed inside a box:
        ╭─ ⚕ Hermes ──────╮
        the answer
        ╰─────────────────╯
    so the box is the primary parse. The line-filter below it is the fallback
    for any output that arrives without one.

    A model that writes a line before calling a tool ("Step 1 of 1 - Searching…")
    gets that line printed in a box of its own ahead of the answer's box, so the
    LAST box is the answer; taking the first returned only the agent's plan.
    """
    text = (raw or "").replace("\r", "")
    lines = text.split("\n")

    top = next(
        (i for i in range(len(lines) - 1, -1, -1) if lines[i].lstrip().startswith("╭")), None
    )
    if top is not None:
        end = next(
            (i for i in range(top + 1, len(lines)) if lines[i].lstrip().startswith("╰")),
            len(lines),
        )
        body = lines[top + 1:end]
    else:
        body = []
        in_query = False
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("Query:"):
                in_query = True
                continue
            if in_query:
                if not stripped:
                    in_query = False
                continue
            if stripped.startswith(
                ("↪", "⚠", "↻", "⚡", "Initializing agent", "☤ Hermes")
            ):
                continue
            if stripped and set(stripped) <= set("─"):
                continue
            if stripped.startswith("Resume this session with:"):
                break
            if stripped.startswith(("Session:", "Duration:", "Messages:")):
                break
            body.append(line)

    # A future CLI version may draw side borders; tolerate them either way.
    cleaned = []
    for line in body:
        stripped = line.strip()
        if stripped.startswith("│") and stripped.endswith("│"):
            line = stripped[1:-1]
        cleaned.append(line.rstrip())

    while cleaned and not cleaned[0].strip():
        cleaned.pop(0)
    while cleaned and not cleaned[-1].strip():
        cleaned.pop()
    return "\n".join(cleaned).strip()


def log_activity(agent_name, description, status, model=None):
    """Write one row to the activity log, exactly as an agent's own logger does.

    Without this a Comms turn spends real tokens that never appear in the task
    counts, the ops feed or the heat map on the very same page.

    This is the ONE database this server writes to; it is the project's own
    log, not Hermes' state.
    """
    try:
        conn = sqlite3.connect(ACTIVITY_DB, timeout=5)
        try:
            with conn:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS agent_logs(
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        agent_name TEXT NOT NULL,
                        task_description TEXT NOT NULL,
                        model_used TEXT,
                        status TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                conn.execute(
                    """
                    INSERT INTO agent_logs
                        (agent_name, task_description, model_used, status, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        agent_name,
                        description[:500],
                        model,
                        status,
                        datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    ),
                )
        finally:
            conn.close()
    except sqlite3.Error as exc:
        print(f"activity log write failed: {exc}", flush=True)


# ---------------------------------------------------------------- telegram mirror
TOPICS_JSON = HERMES_HOME / "plugins" / "telegram_topic_profiles" / "topics.json"

# Two ways an install routes Telegram topics to agents:
#   * the telegram_topic_profiles plugin and its topics.json (what the installer wires), or
#   * Hermes' own gateway.profile_routes list in config.yaml (newer Hermes; what this machine uses).
# A plugin install keeps topics.json. Without it, every read and write below goes to
# profile_routes, written through Hermes' own round-trip YAML writer (hermes_models.py routes).
_ROUTES_LOCK = threading.RLock()
_ROUTES_CACHE = {"sig": None, "routes": []}


def _routes_mode():
    return "plugin" if TOPICS_JSON.exists() else "profile_routes"


def telegram_profile_routes():
    """The telegram entries of gateway.profile_routes, as plain dicts with string ids. Cached
    on the file's mtime and size, because /api/state reads it on every poll."""
    if telegram_disabled() and not app_gateway_enabled():
        return []
    path = HERMES_HOME / "config.yaml"
    try:
        st = path.stat()
        sig = (st.st_mtime_ns, st.st_size)
    except OSError:
        return []
    if sig != _ROUTES_CACHE["sig"]:
        routes = []
        try:
            import yaml
            data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
            raw = ((data.get("gateway") or {}).get("profile_routes") or []) if isinstance(data, dict) else []
            for r in raw if isinstance(raw, list) else []:
                if isinstance(r, dict) and r.get("platform") == "telegram" and r.get("profile"):
                    routes.append({"name": str(r.get("name") or ""), "profile": str(r["profile"]),
                                   "chat_id": str(r.get("chat_id") or ""),
                                   "thread_id": str(r.get("thread_id") or ""),
                                   "enabled": r.get("enabled", True) is not False})
        except Exception:                    # noqa: BLE001 - unreadable config: no routes, not a crash
            routes = []
        _ROUTES_CACHE.update({"sig": sig, "routes": routes})
    return [dict(r) for r in _ROUTES_CACHE["routes"]]


def telegram_group_id():
    """The group the crew's topics live in: the chat every existing topic route points at.
    None when there is no group, or when the routes disagree (no safe guess then)."""
    if telegram_disabled() and not app_gateway_enabled():
        return None
    if _routes_mode() == "plugin":
        try:
            return str(json.loads(TOPICS_JSON.read_text(encoding="utf-8")).get("chat_id") or "").strip() or None
        except (OSError, ValueError):
            return None
    chats = {r["chat_id"] for r in telegram_profile_routes() if r["chat_id"] and r["thread_id"]}
    return chats.pop() if len(chats) == 1 else None


def _telegram_token():
    """TELEGRAM_BOT_TOKEN from Hermes' .env. Never logged, never put in an error message."""
    if telegram_disabled():
        return None
    try:
        for line in (HERMES_HOME / ".env").read_text(encoding="utf-8", errors="replace").splitlines():
            m = re.match(r"\s*(?:export\s+)?TELEGRAM_BOT_TOKEN\s*=\s*(.*)$", line)
            if m:
                value = m.group(1).strip().strip("\"'")
                return value or None
    except OSError:
        pass
    return None


def _google_tts_key():
    """GOOGLE_TTS_API_KEY from the environment, else from Hermes' .env (where the key actually
    lives on this machine; the launchd job does not export it). Read per call so a key added
    while the server runs is picked up. Never logged, never put in an error message."""
    value = os.environ.get("GOOGLE_TTS_API_KEY", "").strip()
    if value:
        return value
    try:
        for line in (HERMES_HOME / ".env").read_text(encoding="utf-8", errors="replace").splitlines():
            m = re.match(r"\s*(?:export\s+)?GOOGLE_TTS_API_KEY\s*=\s*(.*)$", line)
            if m:
                return m.group(1).strip().strip("\"'")
    except OSError:
        pass
    return ""


def _bot_api(method, params, timeout=15):
    """Call the Telegram Bot API as Hermes' own bot. Returns (result, error). The token is in the
    URL, so no exception text is passed on: it could carry the URL with it."""
    if telegram_disabled():
        return None, "Telegram is disabled for this local dashboard."
    token = _telegram_token()
    if not token:
        return None, "no Telegram bot token in Hermes' .env"
    data = urllib.parse.urlencode(params).encode("utf-8")
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/{method}", data=data,
                                    timeout=timeout) as r:
            body = json.loads(r.read().decode("utf-8", "replace") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            body = json.loads(exc.read().decode("utf-8", "replace") or "{}")
        except ValueError:
            body = {"description": f"HTTP {exc.code}"}
    except (OSError, ValueError):
        return None, "could not reach Telegram"
    if not body.get("ok"):
        return None, str(body.get("description") or "Telegram refused the request")[:200]
    return body.get("result"), None


_TG_GROUP_CACHE = {"at": 0.0, "value": None}


def telegram_create_info():
    """Can Create a specialist also make a Telegram topic, and where. One getChat and one
    getChatMember, cached ten minutes, so opening the dialog never hammers Telegram."""
    if telegram_disabled():
        return {"available": False, "group_id": None, "group_title": None,
                "reason": "Telegram is disabled for this local dashboard."}
    now = time.time()
    if _TG_GROUP_CACHE["value"] and now - _TG_GROUP_CACHE["at"] < 600:
        return _TG_GROUP_CACHE["value"]
    group = telegram_group_id()
    info = {"available": False, "group_id": group, "group_title": None, "reason": ""}
    if not group:
        info["reason"] = "No Telegram group with agent topics is set up yet."
    elif not _telegram_token():
        info["reason"] = "Hermes has no Telegram bot token."
    else:
        chat, error = _bot_api("getChat", {"chat_id": group})
        if error:
            info["reason"] = "Telegram: " + error
        elif not chat.get("is_forum"):
            info["reason"] = "The Telegram group does not have topics turned on."
        else:
            info["group_title"] = chat.get("title") or group
            token = _telegram_token() or ""
            me, error = _bot_api("getChatMember", {"chat_id": group, "user_id": token.split(":", 1)[0]})
            if error:
                info["reason"] = "Telegram: " + error
            elif me.get("status") == "creator" or (me.get("status") == "administrator" and me.get("can_manage_topics")):
                info["available"] = True
            else:
                info["reason"] = "The bot is not allowed to manage topics in that group."
    _TG_GROUP_CACHE.update({"at": now, "value": info})
    return info


def _write_profile_routes(profile, routes, fallback_group=None):
    """Set one profile's Telegram routes (thread ids) in gateway.profile_routes. Keeps a copy of
    config.yaml in Agent setup's saved versions first. Raises ValueError with a readable reason."""
    import resource_files
    # The saved group is for restoring after every agent's routes were archived, leaving none to read it from.
    group = telegram_group_id() or fallback_group
    if routes and not group:
        raise ValueError("there is no Telegram group to route to")
    config = HERMES_HOME / "config.yaml"
    spec = json.dumps({"config": str(config), "profile": profile,
                       "routes": [{"name": f"scylax-{profile}-topic", "chat_id": group, "thread_id": str(t)}
                                  for t in routes]})
    with _ROUTES_LOCK:
        resource_files.backup_copy(config)
        try:
            done = subprocess.run([hermes_python(), MODEL_BRIDGE, "routes", spec], capture_output=True,
                                  text=True, timeout=60, cwd=str(PROJECT_DIR), env=_bridge_env())
            result = json.loads(done.stdout or "{}")
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            raise ValueError(f"could not run Hermes to update the routes: {type(exc).__name__}") from exc
        if result.get("error") or not result.get("ok"):
            raise ValueError(str(result.get("error") or "Hermes did not update the routes").replace("ValueError: ", ""))
        _ROUTES_CACHE["sig"] = None


def telegram_topic_for(profile):
    """This agent's Telegram topic id, or None. A topic found deleted in Telegram counts as
    none, so the agent offers + Telegram again instead of pointing at nothing."""
    for thread, owner in _telegram_profile_topics(profile).items():
        if thread in _TOPIC_HEALTH["dead"]:
            return None
        return thread
    return None


# Is a routed topic still there? Telegram has no "get topic" call, so: reopenForumTopic.
#   TOPIC_NOT_MODIFIED -> it exists and is open (nothing changed)
#   ok                 -> it exists and WAS closed: closed again at once, so the net effect is nil
#   TOPIC_ID_INVALID   -> deleted
# Anything else (offline, rate limit) is "unknown" and treated as alive, so a hiccup never
# makes a duplicate topic.
_TOPIC_HEALTH = {"dead": set(), "at": 0.0, "running": False}
_TOPIC_HEALTH_TTL = 600


def topic_alive(thread, group=None):
    if telegram_disabled():
        return None
    group = group or telegram_group_id()
    if not group or not thread:
        return None
    _, error = _bot_api("reopenForumTopic", {"chat_id": group, "message_thread_id": thread})
    if error is None:
        _bot_api("closeForumTopic", {"chat_id": group, "message_thread_id": thread})
        alive = True
    elif "TOPIC_NOT_MODIFIED" in error:
        alive = True
    elif "TOPIC_ID_INVALID" in error or "thread not found" in error.lower():
        alive = False
    else:
        return None
    (_TOPIC_HEALTH["dead"].discard if alive else _TOPIC_HEALTH["dead"].add)(str(thread))
    return alive


def check_topic_health(force=False):
    """Probe every routed topic, at most every ten minutes, off the request thread."""
    if telegram_disabled():
        return
    if _TOPIC_HEALTH["running"] or (not force and time.time() - _TOPIC_HEALTH["at"] < _TOPIC_HEALTH_TTL):
        return
    _TOPIC_HEALTH["running"] = True

    def run():
        try:
            group = telegram_group_id()
            for r in telegram_profile_routes():
                if r["chat_id"] == group and r["thread_id"]:
                    topic_alive(r["thread_id"], group)
        finally:
            _TOPIC_HEALTH.update({"at": time.time(), "running": False})
    threading.Thread(target=run, name="topic-health", daemon=True).start()


def gateway_running():
    return read_gateway([]).get("state") == "running"


def create_telegram_topic(profile, name):
    """Make a topic for a new specialist in the crew's group and route it to the profile.
    Returns (info, error); the profile itself already exists either way."""
    info = telegram_create_info()
    if not info["available"]:
        return None, info["reason"] or "Telegram topics are not available"
    topic, error = _bot_api("createForumTopic", {"chat_id": info["group_id"], "name": name[:128]})
    if error:
        _TG_GROUP_CACHE["value"] = None       # permissions may have changed: look again next time
        return None, "Telegram did not create the topic: " + error
    thread = str(topic.get("message_thread_id") or "")
    if not thread:
        return None, "Telegram did not return a topic id"
    try:
        _write_profile_routes(profile, [thread])
    except ValueError as exc:
        # An unrouted topic would send its messages to Scylax, so take it back out.
        _, gone = _bot_api("deleteForumTopic", {"chat_id": info["group_id"], "message_thread_id": thread})
        return None, (f"routing the new topic failed ({exc}), so " +
                      ("the topic was removed from Telegram again." if gone is None else
                       f"it was not routed. Delete the topic “{name[:128]}” in Telegram ({gone})."))
    print(f"telegram topic created: {profile} -> {info['group_id']}:{thread}", flush=True)
    return {"thread_id": thread, "group_title": info["group_title"], "topic": name[:128],
            "gateway_running": gateway_running()}, None


_CREW_ARCHIVE_LOCK = threading.RLock()


def _telegram_profile_topics(profile):
    """Return topic routes owned by a profile without exposing unrelated routing config."""
    if telegram_disabled() and not app_gateway_enabled():
        return {}
    if _routes_mode() == "profile_routes":
        return {r["thread_id"]: r["profile"] for r in telegram_profile_routes()
                if r["profile"] == profile and r["thread_id"]}
    try:
        data = json.loads(TOPICS_JSON.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as exc:
        raise ValueError("Telegram topic routing could not be read safely") from exc
    topics = data.get("topics") if isinstance(data, dict) else None
    if not isinstance(topics, dict):
        return {}
    return {str(topic): str(owner) for topic, owner in topics.items() if str(owner) == profile}


def _update_telegram_profile_topics(profile, routes, restore=False, group=None):
    """Remove a profile's routes, or restore saved topic ids when they remain available."""
    if _routes_mode() == "profile_routes":
        if restore:
            mine = [t for t, owner in (routes or {}).items() if str(owner) == profile]
            if mine and not (telegram_group_id() or group):
                raise ValueError("Telegram topic routing is no longer configured")
            if mine:
                _write_profile_routes(profile, mine, group)   # refuses a topic now routed to someone else
        elif _telegram_profile_topics(profile):
            _write_profile_routes(profile, [])
        return
    try:
        data = json.loads(TOPICS_JSON.read_text(encoding="utf-8"))
    except FileNotFoundError:
        if restore and routes:
            raise ValueError("Telegram topic routing is no longer configured")
        return
    except (OSError, ValueError) as exc:
        raise ValueError("Telegram topic routing could not be updated safely") from exc
    if not isinstance(data, dict):
        raise ValueError("Telegram topic routing has an invalid format")
    topics = data.setdefault("topics", {})
    if not isinstance(topics, dict):
        raise ValueError("Telegram topic routing has an invalid format")
    if restore:
        for topic, owner in (routes or {}).items():
            if topic in topics and str(topics[topic]) != profile:
                raise ValueError("a Telegram topic was assigned to another agent while this one was archived")
            topics[topic] = profile
    else:
        for topic in list(topics):
            if str(topics[topic]) == profile:
                del topics[topic]
    fd, temporary = tempfile.mkstemp(prefix=".topics-archive.", dir=str(TOPICS_JSON.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(data, stream, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o600)
        os.replace(temporary, TOPICS_JSON)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def _crew_archive_cleanup_loop():
    import crew_archive
    while True:
        try:
            with _CREW_ARCHIVE_LOCK:
                crew_archive.purge_expired(HERMES_HOME)
        except Exception as exc:
            print(f"crew archive cleanup failed: {type(exc).__name__}: {exc}", flush=True)
        time.sleep(60 * 60)


def _telegram_target(member):
    """'telegram:<chat>:<thread>' for this agent's channel, or None if not wired.

    Scylax's thread lives under `default_thread` rather than in `topics`, because the router
    reads `topics` as profile mappings and routes anything unlisted to the default agent -
    listing Scylax there would hijack its own channel.
    """
    if telegram_disabled():
        return None
    if _routes_mode() == "profile_routes":
        key = str(member.get("key"))
        for r in telegram_profile_routes():
            if r["profile"] == key and r["enabled"] and r["chat_id"] and r["thread_id"]:
                return f"telegram:{r['chat_id']}:{r['thread_id']}"
        # Scylax has no route of its own: unrouted messages reach it, in the group's General.
        group = telegram_group_id() if key == "default" else None
        return f"telegram:{group}" if group else None
    try:
        data = json.loads(TOPICS_JSON.read_text())
    except (OSError, ValueError):
        return None                       # Telegram was never wired: nothing to mirror to
    chat = str(data.get("chat_id") or "").strip()
    if not chat:
        return None
    key = member.get("key")
    if key == "default":
        thread = str(data.get("default_thread") or "").strip()
        # thread 1 IS General; omitting the id posts there, which is where Scylax lives unless
        # the buyer made it a topic of its own.
        return f"telegram:{chat}" if thread in ("", "1") else f"telegram:{chat}:{thread}"
    for thread_id, profile in (data.get("topics") or {}).items():
        if str(profile) == str(key):
            return f"telegram:{chat}:{thread_id}"
    return None


# The last mirror failure, surfaced in /api/state so a broken mirror is VISIBLE. It used to be
# invisible twice over: the exit code of `hermes send` was never looked at, and the one message
# that was printed went to a log nobody reads. A buyer then saw a turn answered on the dashboard,
# nothing in Telegram, and no explanation anywhere - indistinguishable from the feature not
# existing. Silence is the bug; the send failing is just a fact.
_MIRROR_FAIL = {"text": None, "at": 0.0, "agent": None}


def mirror_to_telegram(member, text, reply):
    """Post a dashboard turn into the agent's Telegram topic. Never raises."""
    if telegram_disabled():
        return
    target = _telegram_target(member)
    if not target:
        return                            # Telegram was never wired: nothing to mirror to
    mirror_env = {**os.environ, "HERMES_DISABLE_SEND_MIRROR": "1"}
    for body in (f"\U0001F5A5 {text}", reply):      # what was said, then the answer
        if not (body or "").strip():
            continue
        try:
            # --json, NOT -q: with -q a failure is a bare exit 1 with no reason, and with
            # --json a failure comes back as {"error": ...} while STILL EXITING 0. Neither
            # signal is trustworthy alone, so the only honest test is "did Telegram hand back
            # a message_id".
            done = subprocess.run([HERMES_BIN, "send", "-t", target, "--no-mirror", "--json", body[:3500]],
                                  capture_output=True, text=True, timeout=30, env=mirror_env)
        except (OSError, subprocess.SubprocessError) as exc:
            # A mirror that fails must never affect the conversation that already succeeded -
            # but it must never be silent either.
            _mirror_failed(member, f"{type(exc).__name__}: {exc}")
            return
        try:
            result = json.loads(done.stdout or "{}")
        except ValueError:
            result = {}
        if not (result.get("success") and result.get("message_id")):
            why = (result.get("error")
                   or (done.stderr or "").strip().splitlines()[-1:] or [f"hermes send exited {done.returncode}"])
            _mirror_failed(member, (why if isinstance(why, str) else why[0])[:200])
            return
    _MIRROR_FAIL.update({"text": None, "at": 0.0, "agent": None})   # a good send clears it


def _mirror_failed(member, why):
    _MIRROR_FAIL.update({"text": why, "at": time.time(), "agent": member.get("name")})
    print(f"telegram mirror failed ({member.get('name')}): {why}", flush=True)


ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")


def _cli_diagnostics(stdout):
    """The CLI's own chatter, with the echoed question and the agent's reply removed.

    Everything before `Initializing agent...` is the buyer's question echoed back. Everything
    from the `─ Hermes ─` header onwards is the reply. What is left in between is the only part
    Hermes itself wrote about how the call went, and the only part safe to judge a turn by.
    """
    text = ANSI.sub("", stdout or "").replace("\r", "\n")
    lines = text.splitlines()

    first = 0
    for n, line in enumerate(lines[:40]):
        if "Initializing agent" in line:
            first = n + 1
            break
    else:
        # no init line (older CLI, or a very early failure): drop just the echoed query block
        for n, line in enumerate(lines[:40]):
            if line.startswith("Query:"):
                first = n + 1
            elif first:
                break

    last = len(lines)
    for n in range(first, len(lines)):
        # the reply box header: a rule, the word Hermes, another rule
        if "Hermes" in lines[n] and lines[n].count("─") >= 3:
            last = n
            break
    return "\n".join(lines[first:last])


def _jev_agents():
    """The active crew as Jev sees it: who runs on which provider and model."""
    return [{"key": m["key"], "provider": configured_provider(m), "model": configured_model(m)} for m in CREW]


def _jev_current_conv(key):
    member = member_by_key(key)
    return newest_session(member)[0] if member else None


def _jev_route_for(member, conversation, text):
    """Return an optional Jev choice only when this agent's provider matches the pair."""
    try:
        import jev
        jev.set_roster(_jev_agents, _jev_current_conv)
        provider = configured_provider(member)
        if not provider or not jev.ready():
            return None
        return jev.route_for(member["key"], conversation, text or "", source=jev.SOURCE, provider=provider)
    except Exception:
        # Routing is optional; a Jev outage must not interrupt ordinary agent turns.
        return None


def _jev_record(member, route):
    if not route:
        return
    try:
        import jev
        jev.record(member["key"], newest_session(member)[0], route)
    except Exception:
        pass


def run_agent_turn(member, text, route_out=None):
    """Run ONE real turn with a real Hermes profile. Returns (reply, error).

    With Jev routing on (Settings > Jev routing) this turn may run on the owner's light or strong
    model instead of the agent's own; that choice is passed as `-m/--provider` for this turn only and
    is reported through `route_out` (a dict) when given. The agent's config.yaml is never touched.

    RESUMES the agent's newest session rather than starting a fresh one, so it
    answers with everything it already knows. This matters more than it looks:
    `-z/--oneshot` returns from the CLI *before* --resume/--continue is ever
    handled (hermes_cli/main.py: the oneshot branch runs and exits above the
    `if args.resume or args.continue_last` line), so -z ALWAYS starts a new
    session. Verified on this machine: `-z --continue` and `-z --resume` both
    created new session rows and the agent had no memory of the previous turn.
    `chat --resume <id> -q` genuinely resumes — it logs "↻ Resumed session"
    and appends to the same session.
    """
    session_id, _ = newest_session(member)
    if session_id and not session_can_resume(member, session_id):
        session_id = None
    route = _jev_route_for(member, session_id, text)
    if route_out is not None and route:
        route_out.update(route)

    command = [HERMES_BIN]
    # The default profile IS ~/.hermes; it has no profiles/ subdirectory, so it
    # is selected by passing no -p at all.
    if member["key"] != "default":
        command += ["-p", member["key"]]
    command += ["chat"]
    if session_id:
        command += ["--resume", session_id]
    if route:
        command += ["-m", route["name"]]
        if route.get("provider"):
            command += ["--provider", route["provider"]]
    command += ["-q", text]

    try:
        env = dict(os.environ)
        if "HERMES_HOME" not in env:
            env["HERMES_HOME"] = str(HERMES_HOME)
        env["HERMES_ACCEPT_HOOKS"] = "1"
        library = _with_library(member)
        if library:
            env["HERMES_EPHEMERAL_SYSTEM_PROMPT"] = library
        # Same stall retry as the streaming path: Hermes otherwise waits 180 s on a silent Gemini stream, which
        # used most of CHAT_TIMEOUT_SECONDS and left no time for the retry that usually answers quickly.
        import voice_runtime
        env["HERMES_STREAM_STALE_TIMEOUT"] = voice_runtime.STALL_RETRY_SECONDS
        completed = subprocess.run(
            command,
            capture_output=True,
            text=True,
            timeout=CHAT_TIMEOUT_SECONDS,
            cwd=str(PROJECT_DIR),
            env=env,
        )
    except subprocess.TimeoutExpired:
        return None, f"{member['name']} did not answer within {CHAT_TIMEOUT_SECONDS}s"
    except OSError as exc:
        return None, f"could not run the Hermes CLI: {exc}"

    reply = strip_cli_framing(completed.stdout)
    # A non-zero exit whose stdout happens to be non-empty was being served to the buyer AS the
    # agent's answer - the CLI prints its own error banner there, so "📝 Error: HTTP 400 ..."
    # arrived on the dashboard as if the agent had said it, was logged as completed, and was
    # mirrored into Telegram.
    # WHERE you look matters more than what you look for. Three versions of this check have
    # now been broken by the same mistake - scanning the CLI's ENTIRE output - and each broke
    # in a different direction:
    #   * matching the first words missed banners that open with "Query:" (failures served as
    #     replies),
    #   * trusting the exit code missed provider errors, because `hermes chat -q` exits 0 on a
    #     hard HTTP 400,
    #   * matching error words anywhere failed HEALTHY turns, because the CLI echoes the buyer's
    #     question back into stdout and the reply itself may legitimately contain an error - QA
    #     pasted "HTTP 404: {...}" into DEV, which is the single most likely thing anyone ever
    #     asks DEV, and got a 502.
    #
    # The CLI's real structure, measured rather than guessed:
    #     Query: <the buyer's text, echoed>
    #     Initializing agent...
    #     <CLI diagnostics: retries, provider, endpoint, abort>     <- only this region is ours
    #     ─ Hermes ────────────
    #     <the reply>
    #     ────────────────────
    # So: read ONLY between the echo and the reply box. The buyer's words are not in it, and
    # neither is the model's answer.
    banner = _cli_diagnostics(completed.stdout or "")
    # "API call failed (attempt 1/3)" alone is NOT failure - the CLI retries and often succeeds,
    # and failing those turns would be the same bug in the other direction. Aborting is failure.
    looks_failed = any(m in banner for m in ("❌", "Non-retryable", "Aborting."))
    if looks_failed:
        detail = ""
        for line in banner.splitlines():
            # prefer the line that says WHAT went wrong over the "attempt 1/3" retry notice
            if "📝 Error:" in line or ("HTTP" in line and "{" in line):
                detail = line.strip().lstrip("📝").strip()
                break
        if not detail:
            for line in banner.splitlines():
                if "❌" in line:
                    detail = line.strip().lstrip("❌").strip()
                    break
        return None, (detail or f"{member['name']} could not answer (the model rejected the request)")[:200]
    if completed.returncode != 0:
        print(f"[chat] {member['name']} turn failed (rc={completed.returncode}):\n  cmd={command}\n  stdout={completed.stdout}\n  stderr={completed.stderr}", flush=True)
        detail = (completed.stderr or "").strip().splitlines()
        if not detail and reply and reply != "Goodbye! ☤":
            detail = reply.strip().splitlines()
        return None, (detail[0][:200] if detail else
                      f"{member['name']} failed (exit {completed.returncode})")
    if completed.returncode != 0 and not reply:
        detail = (completed.stderr or "").strip().splitlines()
        return None, f"{member['name']} failed: {detail[-1] if detail else 'no output'}"
    if not reply:
        return None, f"{member['name']} returned an empty reply"
    _remember_dashboard_session(member, completed.stderr, completed.stdout, text)
    _jev_record(member, route)
    return reply, None


_voice_approvals = {}
_voice_approval_lock = threading.Lock()


def _env_file_value(home, wanted):
    try:
        for line in (Path(home) / '.env').read_text().splitlines():
            name, sep, value = line.partition('=')
            if sep and name.strip() == wanted:
                return value.strip().strip("\"'")
    except OSError:
        pass
    return ''


# GatewaySupervisor.swift picks from this range and rewrites the port and keys at every gateway launch.
PACKAGED_GATEWAY_PORTS = range(8931, 8941)


def _packaged_gateway_port():
    """The port of this app's own gateway API, or None when it has none."""
    if os.environ.get("MPA_GATEWAY") != "1" or not os.environ.get("MPA_RUNTIME_ROOT"):
        return None
    try:
        port = int(_env_file_value(HERMES_HOME, 'API_SERVER_PORT'))
    except ValueError:
        return None
    return port if port in PACKAGED_GATEWAY_PORTS else None


def _voice_api_key(member):
    # A packaged home starts with keys copied from another Hermes install, whose API would accept them. Only a
    # port the app assigned means the key in this home is the app's own; without one, turns use the bundled CLI.
    if os.environ.get("MPA_RUNTIME") == "packaged" and _packaged_gateway_port() is None:
        return ""
    # A source run with no gateway of its own must not answer through whichever Hermes holds the default port.
    if os.environ.get("MPA_RUNTIME") != "packaged":
        gateway = read_gateway([])
        from gateway_health import configured_api_port
        if (not gateway.get("pid_alive") or gateway.get("platform_states", {}).get("api_server") != "connected"
                or not configured_api_port(HERMES_HOME)):
            return ""
    return _env_file_value(member['home'], 'API_SERVER_KEY') or (
        os.environ.get('API_SERVER_KEY', '').strip() if member['key'] == 'default' else '')


def _voice_api_url(member, path):
    port = _packaged_gateway_port() if os.environ.get("MPA_RUNTIME") == "packaged" else None
    if os.environ.get("MPA_RUNTIME") != "packaged":
        from gateway_health import configured_api_port
        port = configured_api_port(HERMES_HOME)
        if not port:
            raise ValueError("The local Hermes API port is not configured")
    base = f'http://127.0.0.1:{port}' if port else os.environ.get('HERMES_API_BASE_URL', 'http://127.0.0.1:8642').rstrip('/')
    prefix = '' if member['key'] == 'default' else '/p/' + urllib.parse.quote(member['key'], safe='')
    return base + prefix + path


def _voice_api_opener():
    """Packaged: open requests only to the app's own gateway. Source runs keep using urllib directly."""
    import voice_runtime
    port = _packaged_gateway_port() if os.environ.get("MPA_RUNTIME") == "packaged" else None
    return voice_runtime.proven_opener(port, voice_runtime.gateway_command(os.environ["MPA_RUNTIME_ROOT"])) if port else None


def stream_agent_turn(member, text):
    """Prefer the warm native API; preserve CLI sessions and never retry an accepted turn."""
    import voice_runtime
    session_id, source = newest_session(member)
    key = _voice_api_key(member)
    if not key:
        yield from _stream_cli_agent_turn(member, text)
        return
    # Nothing to resume: open the new conversation on the running Hermes, not by starting another one.
    # Hermes admits API turns only to API/bot-room sessions. A valid model and
    # identity do not make a CLI, job or Telegram conversation API-owned.
    # Open a separate conversation; leave the other surface's history intact.
    new_conversation = (not session_id or source not in ("api_server", "bot_room")
                        or not session_can_resume(member, session_id))
    if new_conversation:
        session_id = None
    route = _jev_route_for(member, session_id, text)
    if route:
        yield from _stream_cli_agent_turn(member, text, prepared=(session_id, route))
        return
    if new_conversation:
        try:
            session_id = voice_runtime.create_session(_voice_api_url(member, '/api/sessions'), key,
                                                      opener=_voice_api_opener())
        except voice_runtime.Unavailable:
            yield from _stream_cli_agent_turn(member, text, prepared=(None, None))
            return
    events = voice_runtime.session_events(_voice_api_url(member,
        '/api/sessions/' + urllib.parse.quote(session_id, safe='') + '/chat/stream'), key, text,
        timeout=CHAT_TIMEOUT_SECONDS, instructions=_with_library(member, voice_runtime.VOICE_INSTRUCTION),
        opener=_voice_api_opener())
    tokens = []
    try:
        for kind, data in events:
            if kind == 'approval':
                token = secrets.token_urlsafe(24)
                with _voice_approval_lock:
                    _voice_approvals[token] = (member, data.get('run_id'), data.get('request_id'), time.monotonic())
                tokens.append(token)
                data = {'token': token, 'tool': str(data.get('tool') or data.get('tool_name') or ''),
                        'message': str(data.get('message') or data.get('description') or ''),
                        'command': str(data.get('command') or ''),
                        'choices': [choice for choice in data.get('choices', []) if choice in ('once', 'deny')]}
            elif kind == 'done':
                sid = data.pop('session_id', None) or session_id
                _remember_dashboard_session(member, 'session_id: ' + sid, user_text=text)
                log_activity(member['name'], 'Comms: ' + text, 'completed', configured_model(member))
                threading.Thread(target=mirror_to_telegram, args=(member, text, data['reply']), daemon=True).start()
            yield kind, data
    except voice_runtime.Unavailable:
        yield from _stream_cli_agent_turn(member, text, prepared=(None if new_conversation else session_id, route))
    finally:
        events.close()
        with _voice_approval_lock:
            for token in tokens:
                _voice_approvals.pop(token, None)


def _stream_cli_agent_turn(member, text, prepared=None):
    """Yield safe voice-turn events from the same Hermes profile and session as chat/send."""
    import voice_runtime
    if prepared is None:
        session_id, _ = newest_session(member)
        if session_id and not session_can_resume(member, session_id):
            session_id = None
        route = _jev_route_for(member, session_id, text)
    else:
        session_id, route = prepared
    command = [HERMES_BIN]
    if member["key"] != "default":
        command += ["-p", member["key"]]
    command += ["chat"]
    if session_id:
        command += ["--resume", session_id]
    if route:
        command += ["-m", route["name"]]
        if route.get("provider"):
            command += ["--provider", route["provider"]]
    command += ["-q", text, "--format", "stream-json"]
    env = dict(os.environ)
    env.setdefault("HERMES_HOME", str(HERMES_HOME))
    env["HERMES_ACCEPT_HOOKS"] = "1"
    env["HERMES_EPHEMERAL_SYSTEM_PROMPT"] = _with_library(member, voice_runtime.VOICE_INSTRUCTION)
    env["HERMES_STREAM_STALE_TIMEOUT"] = voice_runtime.STALL_RETRY_SECONDS
    with tempfile.TemporaryFile(mode="w+t") as stderr:
        try:
            proc = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=stderr,
                                    text=True, encoding="utf-8", errors="replace", bufsize=1,
                                    cwd=str(PROJECT_DIR), env=env)
        except OSError:
            yield "error", {"error": "could not start the Hermes CLI"}
            return
        lines = queue.Queue()

        def read_lines():
            try:
                for line in proc.stdout:
                    lines.put(line)
            finally:
                lines.put(None)

        threading.Thread(target=read_lines, daemon=True).start()
        final = None
        first_ms = None
        started = time.monotonic()
        try:
            while True:
                if time.monotonic() - started > CHAT_TIMEOUT_SECONDS:
                    yield "error", {"error": f"{member['name']} did not answer within {CHAT_TIMEOUT_SECONDS}s"}
                    return
                try:
                    line = lines.get(timeout=1)
                except queue.Empty:
                    yield "keepalive", {}
                    continue
                if line is None:
                    break
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if event.get("type") == "text" and isinstance(event.get("text"), str):
                    if first_ms is None:
                        first_ms = round((time.monotonic() - started) * 1000)
                    yield "delta", {"text": event["text"]}
                elif event.get("type") == "tool_use":
                    yield "tool", {"phrase": voice_runtime.tool_phrase(event.get("name"), event.get("input"))}
                elif event.get("type") == "result":
                    final = event
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                yield "error", {"error": f"{member['name']} did not finish the reply"}
                return
            if not final or proc.returncode != 0 or final.get("exit_code") != 0 or not str(final.get("text") or "").strip():
                yield "error", {"error": f"{member['name']} could not complete the reply"}
                return
            reply = str(final["text"]).strip()
            stderr.seek(0)
            _remember_dashboard_session(member, stderr.read(), user_text=text)
            _jev_record(member, route)
            log_activity(member["name"], "Comms: " + text, "completed",
                         route.get("name") if route else configured_model(member))
            # Telegram can take two separate 30-second sends. Finish the voice
            # stream as soon as the answer is complete; mirroring reports its
            # own failure through _MIRROR_FAIL.
            threading.Thread(target=mirror_to_telegram, args=(member, text, reply), daemon=True).start()
            yield "done", {"reply": reply, 'timing': {'transport': 'cli',
                'first_text_ms': first_ms, 'total_ms': round((time.monotonic() - started) * 1000)}}
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.wait()
            if proc.stdout:
                proc.stdout.close()


# --------------------------------------------------------------------------
# Voice — three scenarios, chosen on the server so every device agrees
#
#   1 LOCAL        browser hears, Kokoro speaks. Free, private, Chrome/Edge.
#   2 BETTER VOICE browser hears, ElevenLabs speaks. Costs credits.
#   3 ANY BROWSER  ElevenLabs hears AND speaks. Works in Firefox/Safari.
#
# THE BROWSER NEVER RECEIVES THE KEY. Every ElevenLabs call is made from here.
# --------------------------------------------------------------------------

# The home of the user this SERVICE runs as — not whatever HOME happens to be
# in the environment. If this ever ran as root, `~` would be /root and a key
# sitting in a human's home would be invisible; resolving through the uid
# makes that impossible to get silently wrong.
SERVICE_HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)
SERVICE_USER = pwd.getpwuid(os.getuid()).pw_name


def _el_key_path(environ=None):
    """Where the ElevenLabs key file lives: DATA_DIR in dedicated Azure staging so snapshots persist it,
    otherwise the existing SERVICE_HOME/.jarvis-secrets/elevenlabs.key location."""
    return (
        DATA_DIR / ".jarvis-secrets" / "elevenlabs.key"
        if _is_staging_runtime(environ)
        else SERVICE_HOME / ".jarvis-secrets" / "elevenlabs.key"
    )


EL_KEY_PATH = _el_key_path()

VOICE_CONFIG_FILE = _state_path("voice-config.json")

# ---------- motion preference -------------------------------------------------------------
# Kept on the SERVER, not in the browser. localStorage is per-origin, is wiped by "clear site
# data on exit", and is flushed lazily enough that a restart right after the click loses it -
# all three of which look identical to the owner: "I turned motion off and it came back".
MOTION_CONFIG_FILE = _state_path("motion-config.json")
MOTION_KEYS = ("all", "scene", "windows", "citydrift", "turbines", "lights",
               "globe", "particles", "pulses", "transitions", "boot")


def read_motion_config():
    try:
        data = json.loads(MOTION_CONFIG_FILE.read_text())
    except (OSError, json.JSONDecodeError, TypeError):
        return None
    if not isinstance(data, dict):
        return None
    # only known switches, only booleans - the file is owner-editable and a stray key would
    # otherwise become an <html> class nobody styles
    return {k: bool(v) for k, v in data.items() if k in MOTION_KEYS}


def write_motion_config(state):
    clean = {k: bool(v) for k, v in (state or {}).items() if k in MOTION_KEYS}
    tmp = MOTION_CONFIG_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(clean, indent=2))
    os.replace(tmp, MOTION_CONFIG_FILE)     # atomic, same as the voice config
    return clean


KOKORO_URL = "http://127.0.0.1:%s" % os.environ.get("JMC_VOICE_PORT", "8768")
KOKORO_VOICE = "bm_lewis"

EL_API = "https://api.elevenlabs.io/v1"
EL_TTS_MODEL = "eleven_turbo_v2_5"
EL_STT_MODEL = "scribe_v1"
EL_TIMEOUT = 60

# ONE voice map for the whole crew, in an editable file. Everything the crew
# speaks — greetings and replies alike — resolves its voice through here, so
# four agents never end up sharing one voice.
VOICES_FILE = PROJECT_DIR / "voices.json"
GREETING_CACHE = _state_path("greetings")


def load_voices():
    """The voice map, read at request time so edits take effect immediately."""
    try:
        with open(VOICES_FILE, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError) as exc:
        print(f"voices.json unreadable ({exc}) — falling back to engine defaults", flush=True)
        return {}


def agent_voice(agent_key, engine):
    """(voice_id, note) for one agent on one engine.

    A missing id falls back to the engine default rather than failing
    silently, and says which one it used.
    """
    cfg = load_voice_config()
    override = (cfg.get("cast") or {}).get(agent_key, {})
    voice = str(override.get(engine) or "").strip() if isinstance(override, dict) else ""
    config = load_voices()
    entry = (config.get("agents") or {}).get(agent_key) or {}
    voice = voice or (entry.get(engine) or "").strip()
    if voice:
        return voice, None
    fallback = ((config.get("defaults") or {}).get(engine) or "").strip()
    if fallback:
        return fallback, f"no {engine} voice set for {agent_key}; used the engine default {fallback}"
    return "", f"no {engine} voice for {agent_key} and no default configured"


def spoken_name(agent_key, display_name):
    """The name as it should be SAID.

    A speech engine reads a short all-caps token as an initialism — "DEV"
    comes out "D-E-V", spelled letter by letter. Caps stay on screen; the
    audio gets natural case.
    """
    entry = (load_voices().get("agents") or {}).get(agent_key) or {}
    said = (entry.get("spoken_name") or "").strip()
    if said:
        return said
    text = str(display_name or agent_key)
    return text.capitalize() if text.isupper() else text


OWNER_FILE = HERMES_HOME / "memories" / "USER.md"
# What a first name can look like. Deliberately strict: greeting nobody is fine,
# greeting the wrong person by name is not.
NAME_PATTERN = re.compile(r"[A-Za-z][a-zA-Z'’\-]{1,19}")   # lowercase unix usernames are names too
# Labels the line may open with. USER.md on this machine begins
# "Owner: Ada, runs a design studio…", so the LITERAL first word is "Owner:".
# Reading that literally would return an empty name on a machine where the name
# is plainly on disk — the same failure as caching a key's absence. The label is
# skipped, then the next token is validated as a name like any other.
OWNER_LABEL = re.compile(r"^\s*(?:(?:owner|user)\s+name(?:\s+confirmed)?|owner|user|name|about)\s*[:\-]\s*(.*)$", re.I)
# Capitalisation alone is not enough: an unlabelled first line like "The crew is
# configured for production use." yields "The", and "Hey The, Scylax here" is
# precisely the greeting-the-wrong-person failure this is meant to prevent.
# These are the words a sentence opens with, not the words a person is called.
# Words that are not a name, compared CASEFOLDED. They were capitalised, and the test was
# case-sensitive - which was safe only while NAME_PATTERN itself demanded a capital. Relaxing
# that pattern to read lowercase unix usernames quietly disarmed this list: "Owner: the owner"
# (this installer's own fallback when it cannot work out who you are) yielded the name "the",
# and every agent greeted the buyer "Hey the" - in text AND in the cached speech, because the
# greeting clips are generated from it.
NOT_A_NAME = {w.casefold() for w in (
    "The", "This", "That", "These", "Those", "A", "An", "It", "Its", "I", "We",
    "You", "Your", "My", "Our", "His", "Her", "Their", "They", "He", "She",
    "All", "Some", "Every", "No", "Not", "Notes", "Note", "Owner", "User",
    "Name", "About", "Hermes", "Agent", "Agents", "Crew", "Dashboard", "If",
    "When", "There", "Here", "Do", "Does", "Is", "Are", "Was", "Were", "Has",
    "Have", "Prefers", "Runs", "Uses", "Works", "Timezone", "Working",
    # the accounts a machine is often set up under: a name, but never the buyer's
    "root", "ubuntu", "admin", "administrator", "debian", "ec2-user", "pi",
    "vagrant", "centos", "fedora", "azureuser", "opc", "hermes", "Scylax", "Atlas",
)}


def owner_first_name():
    """The owner's first name, READ from ~/.hermes/memories/USER.md. "" if unsure.

    Never hard-coded, and re-read on every request so editing that file is
    enough to change it.
    """
    try:
        text = OWNER_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return ""
    if not text:
        return ""

    first_line = text.splitlines()[0]
    label = OWNER_LABEL.match(first_line)
    if label:
        first_line = label.group(1)

    token = re.split(r"[\s,;.:]+", first_line.strip())[0] if first_line.strip() else ""
    if not NAME_PATTERN.fullmatch(token) or token.casefold() in NOT_A_NAME:
        return ""
    return token


def greeting_line(agent_key):
    """That agent's greeting, with the owner's real first name filled in.

    With no name, the placeholder AND its trailing comma are removed, so the
    line reads "Hey Scylax here." rather than "Hey , Scylax here.".
    """
    config = load_voices()
    entry = (config.get("agents") or {}).get(agent_key) or {}
    template = entry.get("greeting")
    if not template:
        return None
    name = owner_first_name()
    if name:
        return template.replace("{name}", name)
    return re.sub(r"\s*\{name\}\s*,?\s*", " ", template).strip()


def display_greeting(agent_key):
    """The same words, for the SCREEN: the agent's name in caps.

    The page and the audio must agree on the WORDS; only the case differs,
    because caps are a screen convention and a speech engine should never see
    them. Both come from this one source rather than a second copy in the page.
    """
    line = greeting_line(agent_key)
    if not line:
        return None
    said = (load_voices().get("agents") or {}).get(agent_key, {}).get("spoken_name")
    return line.replace(said, said.upper()) if said else line


def _measure_lufs(path):
    """Integrated loudness of a file in LUFS, or None if it cannot be read."""
    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-nostats", "-i", str(path),
             "-af", "ebur128", "-f", "null", "-"],
            capture_output=True, text=True, timeout=120,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    tail = result.stderr[result.stderr.rfind("Summary"):]
    found = re.search(r"I:\s*(-?[\d.]+)\s*LUFS", tail)
    return float(found.group(1)) if found else None


_docs_seed_cache = {"mtime": None, "text": None}


def docs_seed():
    """The manual the design ships inside index.html's docs-seed block.

    Read from the markup rather than copied, so there is one source: if the
    design's manual changes, this follows it. Cached on the file's mtime.
    """
    path = PROJECT_DIR / "index.html"
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    if _docs_seed_cache["mtime"] == mtime:
        return _docs_seed_cache["text"]
    try:
        html = path.read_text(encoding="utf-8")
    except OSError:
        return None
    found = re.search(
        r'<script[^>]*id="docs-seed"[^>]*>(.*?)</script>', html, re.S
    )
    text = found.group(1).strip() if found else None
    _docs_seed_cache.update({"mtime": mtime, "text": text})
    return text


def normalise_loudness(audio, suffix):
    """Level a clip to the configured EBU R128 target with a true-peak ceiling.

    Raw engine output can sit several decibels apart, which makes one agent
    sound further away than another for no reason. ffmpeg is already on this
    box; if it is missing or fails, the original audio is returned unchanged
    rather than the clip being lost.
    """
    target = load_voices().get("loudness") or {}
    i = float(target.get("i", -16.0))
    tp = float(target.get("tp", -1.5))
    lra = float(target.get("lra", 11.0))

    # ffmpeg's loudnorm resamples to 192 kHz internally and, left alone, WRITES
    # at 192 kHz — an 8x larger file for audio that gains nothing. Pin the
    # output back to the source rate.
    rate = 44100 if suffix == ".mp3" else 24000
    if suffix == ".wav":
        try:
            import io
            import wave
            with wave.open(io.BytesIO(audio)) as probe:
                rate = probe.getframerate()
        except Exception:                          # noqa: BLE001 - keep the default
            pass

    import tempfile
    try:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / f"in{suffix}"
            dst = Path(tmp) / f"out{suffix}"
            src.write_bytes(audio)

            # MEASURE, then GAIN, then LIMIT — in that order, and not with
            # loudnorm's own normalisation. Two things were learned the hard
            # way here, both measured rather than assumed:
            #   * Single-pass loudnorm is dynamic and needs time to settle. On
            #     a two-second greeting it never does, and it SPREAD the four
            #     clips from 1.1 dB apart to 6.8 dB apart.
            #   * loudnorm with linear=true clamps its gain to the true-peak
            #     ceiling, so a peaky voice (bm_fable measured +0.4 dBFS raw)
            #     gets pulled 6 dB below target to satisfy the ceiling. The
            #     ceiling ends up setting the loudness, which is backwards.
            # Applying the gain first and catching only the peaks with a
            # limiter hits the loudness target AND respects the ceiling.
            measured = _measure_lufs(src)
            if measured is None:
                gain_db = 0.0
            else:
                gain_db = i - measured
            ceiling = 10 ** (tp / 20.0)            # dBFS -> linear amplitude
            # level=disabled matters: alimiter's auto-level is ON by default
            # and pushes the output back up to full scale, which silently
            # undoes the ceiling — measured peaks came back at 0.0/+0.4 dBFS
            # with it left on.
            chain = f"volume={gain_db:.2f}dB,alimiter=limit={ceiling:.4f}:level=disabled"

            completed = subprocess.run(
                ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                 "-i", str(src), "-af", chain, "-ar", str(rate), str(dst)],
                capture_output=True, timeout=120,
            )
            if completed.returncode == 0 and dst.exists() and dst.stat().st_size > 0:
                return dst.read_bytes(), None
            detail = (completed.stderr or b"").decode("utf-8", "replace").strip()[:160]
            return audio, f"loudness normalisation skipped: {detail or 'ffmpeg failed'}"
    except (OSError, subprocess.TimeoutExpired) as exc:
        return audio, f"loudness normalisation skipped: {exc}"

# The resolved ElevenLabs voice list. Keyed by a fingerprint of the key, with
# a short TTL. ABSENCE IS NEVER CACHED — the key file is stat'd on every
# request, so a key added after this server started is picked up immediately.
_el_voices_cache = {"fingerprint": None, "voices": None, "at": 0.0, "error": None}
_el_voices_lock = threading.Lock()
EL_VOICES_TTL = 60


def validate_el_key(key):
    """(ok, detail) for an ElevenLabs key. Never raises, never logs the key.

    Validation happens BEFORE the key is written. Saving first and checking later would leave a
    machine advertising premium voices it cannot actually use, which is worse than refusing.
    """
    key = (key or "").strip()
    if not key:
        return False, "no key given"
    def _call(path):
        """(status, body_or_text). status None means the network never got there."""
        req = urllib.request.Request(
            "https://api.elevenlabs.io/v1/" + path,
            headers={"xi-api-key": key, "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read().decode("utf-8", "replace") or "{}")
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read().decode("utf-8", "replace") or "{}")
            except Exception:
                return e.code, {}
        except (urllib.error.URLError, OSError):
            return None, {}
        except (ValueError, UnicodeDecodeError):
            return -1, {}

    def _missing_permission(body):
        """True when the key is GOOD but not scoped for that endpoint."""
        d = (body or {}).get("detail") or {}
        msg = d.get("message") if isinstance(d, dict) else str(d)
        return "missing the permission" in str(msg or "")

    # /v1/user first: when the key is scoped for it, the plan name is worth showing. A missing
    # permission here is NOT a failure - it only means the key is scoped, which is now normal.
    status, body = _call("user")
    if status is None:
        return False, "could not reach ElevenLabs - check this machine's internet connection"
    if status == 200 and "subscription" in body:
        sub = body.get("subscription") or {}
        return True, str(sub.get("tier") or sub.get("status") or "active")
    if status in (401, 403) and not _missing_permission(body):
        return False, "ElevenLabs rejected that key"

    # The check that actually matters: this product reads voices and speaks. /v1/voices needs
    # only voices_read, costs nothing, and no key that can do text-to-speech lacks it.
    status, body = _call("voices")
    if status is None:
        return False, "could not reach ElevenLabs - check this machine's internet connection"
    if status == 200 and isinstance(body.get("voices"), list):
        return True, "scoped key, voices readable"
    if status in (401, 403):
        if _missing_permission(body):
            return False, ("that key is valid but not allowed to read voices - "
                           "give it the voices and text-to-speech permissions")
        return False, "ElevenLabs rejected that key"
    return False, f"ElevenLabs returned HTTP {status}"


# A key held by the native app's Keychain. The app passes it to this process at launch (env) or the
# dashboard sends it with store="keychain". It lives only in memory here and is never written to disk.
_EL_KEY_NATIVE = {"key": _LAUNCH.get("elevenlabsKey"), "cleared": False}
_LAUNCH["elevenlabsKey"] = None   # held in memory by _EL_KEY_NATIVE only


def save_el_key(key, store=None):
    """Write a VALIDATED key, 0600 in a 0700 directory. Returns (ok, detail).

    store="keychain": the native app keeps the key in the macOS Keychain; this process only holds it
    in memory, so nothing is written to disk.
    """
    key = (key or "").strip()
    if not key:                                  # deliberate removal, e.g. a revoked key
        _EL_KEY_NATIVE.update({"key": None, "cleared": True})
        try:
            EL_KEY_PATH.unlink()
        except FileNotFoundError:
            pass
        except OSError as e:
            return False, f"could not remove the stored key: {e}"
        return True, "removed"
    ok, detail = validate_el_key(key)
    if not ok:
        return False, detail                     # never write a key that does not work
    if store == "keychain":
        _EL_KEY_NATIVE.update({"key": key, "cleared": False})
        return True, detail
    try:
        EL_KEY_PATH.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(EL_KEY_PATH.parent, 0o700)
        EL_KEY_PATH.write_text(key, encoding="utf-8")
        os.chmod(EL_KEY_PATH, 0o600)
        _EL_KEY_NATIVE["cleared"] = False
    except OSError as e:
        return False, f"could not save the key: {e}"
    return True, detail


# ---------------------------------------------------------------- composio, from the dashboard
COMPOSIO_BIN_PATH = Path.home() / ".composio" / "composio"
COMPOSIO_USER_DATA = Path.home() / ".composio" / "user_data.json"
_COMPOSIO_INSTALLING = {"running": False, "error": None}
_COMPOSIO_LOGIN_POLL = {"running": False, "key": None, "pid": None}
_ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
_BOXGLYPHS = re.compile("[\u2500-\u257f]")


def _composio_run(args, timeout=90, pid_holder=None):
    """Run the CLI under a PTY and return its cleaned output.

    A pty is not optional. The CLI detects the absence of a terminal and prints nothing at all -
    exit 0, empty stdout, empty stderr - so a plain subprocess.run() here returns success with no
    URL and no way to tell why.
    """
    import os
    import pty
    if not COMPOSIO_BIN_PATH.exists():
        return ""
    chunks = []

    def _read(fd):
        data = os.read(fd, 2048)
        chunks.append(data)
        return data

    try:
        pid, fd = pty.fork()
        if pid == 0:                                  # child: exec and never return
            try:
                env = dict(os.environ, TERM="xterm-256color", COLUMNS="220", LINES="48")
                os.execve(str(COMPOSIO_BIN_PATH), [str(COMPOSIO_BIN_PATH)] + list(args), env)
            finally:
                os._exit(127)
        # A fresh pty has no window size. The CLI's TUI then wraps at ~13 columns and prints
        # URLs one character per line, which no parser can recover.
        try:
            import fcntl
            import struct
            import termios
            fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 48, 220, 0, 0))
        except OSError:
            pass
        if pid_holder is not None:
            pid_holder["pid"] = pid
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                data = os.read(fd, 2048)
            except OSError:
                break
            if not data:
                break
            chunks.append(data)
        try:
            os.close(fd)
        except OSError:
            pass
        try:
            os.waitpid(pid, os.WNOHANG)
        except OSError:
            pass
    except (OSError, ValueError):
        return ""
    text = _ANSI.sub("", b"".join(chunks).decode("utf-8", "replace"))
    return _BOXGLYPHS.sub(" ", text)


def refresh_comms_if_newly_connected(status):
    """A toolkit that has just gone ACTIVE leaves the chips holding a "not connected"
    verdict recorded BEFORE the connection existed, and the poller's own ten-minute floor
    keeps it there. The dashboard then shows a dash for ten minutes after a successful
    connect, which reads as "it did not work" - the one moment the answer has to be
    immediate. When Composio says ACTIVE and the cache still says otherwise, that cache is
    stale by definition, so refresh it now: once, detached, throttled like every other fork.
    """
    if not COMMS_POLLER.exists():
        return
    try:
        cache = json.loads(COMMS_CACHE.read_text())
    except (OSError, ValueError):
        cache = {}
    if not isinstance(cache, dict):
        cache = {}
    if not any(status.get(toolkit) == "ACTIVE"
               and not (cache.get(chip) or {}).get("connected")
               for toolkit, chip in (("gmail", "mail"), ("googlecalendar", "calendar"))):
        return
    return start_comms_refresh(force=True)


def composio_status():
    """Compatibility summary for the original voice/control integrations UI."""
    import connections
    status=connections.snapshot()
    by_id={c['id']:c for c in status['connections']}
    return {'cli':status['cli'],'logged_in':status['signed_in'],
            'installing':False,'install_error':None,
            **{key:'ACTIVE' if by_id[key]['status']=='connected' else None for key in ('gmail','googlecalendar')}}


def composio_install_cli():
    """Fetch the CLI in the background. Same traps the installer handles, for the same reasons."""
    import subprocess
    import tempfile
    _COMPOSIO_INSTALLING["running"] = True
    _COMPOSIO_INSTALLING["error"] = None
    work = tempfile.mkdtemp(prefix="jmc-composio-", dir=str(Path.home() / ".cache"))
    try:
        env = dict(os.environ)
        # /tmp is a small tmpfs on many boxes and their unpack of ~170MB dies there.
        env["TMPDIR"] = os.path.join(work, "tmp")
        os.makedirs(env["TMPDIR"], exist_ok=True)
        if not shutil.which("unzip"):
            # Their installer hard-requires unzip; python3 is always here, so stand one in.
            # Flags arrive BUNDLED (unzip -oqd <dir> <zip>), and the executable bit has to be
            # restored or a 120MB binary lands that cannot run.
            binp = os.path.join(work, "bin")
            os.makedirs(binp, exist_ok=True)
            with open(os.path.join(binp, "unzip"), "w") as fh:
                fh.write("#!/bin/sh\nexec python3 -c '\n"
                         "import os,sys,zipfile\n"
                         "a=sys.argv[1:];d=\".\";arcs=[];i=0\n"
                         "while i<len(a):\n"
                         "    x=a[i]\n"
                         "    if x.startswith(\"-\"):\n"
                         "        if \"d\" in x.lstrip(\"-\") and i+1<len(a): d=a[i+1];i+=2;continue\n"
                         "        i+=1;continue\n"
                         "    arcs.append(x);i+=1\n"
                         "for f in arcs:\n"
                         "    with zipfile.ZipFile(f) as z:\n"
                         "        for n in z.infolist():\n"
                         "            p=z.extract(n,d);m=n.external_attr>>16\n"
                         "            if m: os.chmod(p,m)\n' \"$@\"\n")
            os.chmod(os.path.join(binp, "unzip"), 0o755)
            env["PATH"] = binp + os.pathsep + env.get("PATH", "")
        r = subprocess.run(["bash", "-c", "curl -fsSL https://composio.dev/install | bash"],
                           env=env, capture_output=True, text=True, timeout=600)
        if not COMPOSIO_BIN_PATH.exists():
            tail = (r.stderr or r.stdout or "").strip().splitlines()[-3:]
            _COMPOSIO_INSTALLING["error"] = " / ".join(tail) or "the download did not produce a CLI"
    except Exception as e:                            # never let this kill the thread silently
        _COMPOSIO_INSTALLING["error"] = str(e)[:200]
    finally:
        shutil.rmtree(work, ignore_errors=True)
        _COMPOSIO_INSTALLING["running"] = False


def _pending_login():
    """(url, key) the CLI itself recorded. Its TUI is a rendering, not a data format."""
    try:
        data = json.loads((COMPOSIO_BIN_PATH.parent / "pending-login-session.json").read_text())
    except (OSError, ValueError):
        return None, None
    url = str(data.get("loginUrl") or "").strip()
    key = str(data.get("key") or "").strip()
    if not url.startswith("https://"):
        return None, None
    expires = str(data.get("expiresAt") or "")
    try:
        if expires:
            stamp = datetime.datetime.fromisoformat(expires.replace("Z", "+00:00"))
            if stamp <= datetime.datetime.now(datetime.timezone.utc):
                return None, None
    except ValueError:
        pass
    return url, key


def _composio_login_poll(key):
    """Sit on the pending login until the browser half completes it.

    `login --no-wait` prints the URL and EXITS, so nothing on this machine is
    listening when the user approves in their browser: the CLI never receives the
    session key, never writes user_data.json, and the dashboard goes on reporting
    "sign-in needed" forever while showing a link that has already been used.
    `--poll` waits on that same cached pending key and completes the login, which
    is what actually puts the api_key on disk for composio_status() to find.
    """
    if _COMPOSIO_LOGIN_POLL["running"]:
        if _COMPOSIO_LOGIN_POLL["key"] == key:
            return                       # already waiting on this exact session
        # Clicking Sign In again issues a NEW session; a waiter still sitting on the
        # OLD key can never complete it, and silently swallowing the new poll is how
        # the second attempt looks just as dead as the first one did.
        old_pid = _COMPOSIO_LOGIN_POLL.get("pid")
        if old_pid:
            try:
                os.kill(old_pid, signal.SIGTERM)
            except (OSError, ProcessLookupError):
                pass
    _COMPOSIO_LOGIN_POLL.update({"running": True, "key": key, "pid": None})
    try:
        # `--key` waits on THIS session rather than "whatever is cached", and the CLI
        # rejects --poll combined with any other flag, so this stays bare.
        _composio_run(["login", "--key", key], timeout=660,
                      pid_holder=_COMPOSIO_LOGIN_POLL)
    finally:
        _COMPOSIO_LOGIN_POLL.update({"running": False, "key": None, "pid": None})


def composio_link_url(what):
    """(url, error). `what` is 'login', 'gmail' or 'googlecalendar'."""
    if not COMPOSIO_BIN_PATH.exists():
        return None, "the Composio CLI is not installed yet"
    if what == "login":
        args = ["login", "--no-browser", "--no-wait", "--no-skill-install"]
    else:
        args = ["link", what, "--no-browser", "--no-wait"]
    text = _composio_run(args, timeout=90)
    if what == "login":
        url, key = _pending_login()
        if url:
            if key:
                threading.Thread(target=_composio_login_poll, args=(key,), daemon=True).start()
            return url, None
    if not text.strip():
        return None, "the Composio CLI returned nothing"
    if "already logged in" in text.lower():
        return None, "already signed in"
    match = re.search(r"https://[^\s'\"]+", text)
    if match:
        return match.group(0).rstrip(".,)"), None
    # Show what it actually said rather than a generic failure.
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    return None, (lines[-1][:160] if lines else "no link came back")


def read_el_key():
    """The ElevenLabs key, read from disk or environment AT REQUEST TIME. None if absent.

    Deliberately not cached and not read once at startup: the key may be
    added while this server is already running, and caching its absence would
    leave the paid scenarios stubbornly greyed out on a machine where the key
    is plainly sitting on disk.
    """
    if _EL_KEY_NATIVE["key"]:
        return _EL_KEY_NATIVE["key"]
    if _EL_KEY_NATIVE["cleared"]:                # removed in this run: do not fall back to env or disk
        return None
    try:
        key = EL_KEY_PATH.read_text(encoding="utf-8").strip()
        if key:
            return key
    except OSError:
        pass
    return os.environ.get("ELEVENLABS_API_KEY", "").strip() or None


def el_request(path, key, *, data=None, headers=None, method="GET"):
    """One ElevenLabs call. Returns (status, body_bytes, content_type, error)."""
    request = urllib.request.Request(
        EL_API + path, data=data, method=method,
        headers={"xi-api-key": key, **(headers or {})},
    )
    try:
        with urllib.request.urlopen(request, timeout=EL_TIMEOUT) as response:
            return response.status, response.read(), response.headers.get("Content-Type", ""), None
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")[:300]
        return exc.code, b"", "", f"HTTP {exc.code}: {body}"
    except Exception as exc:                      # noqa: BLE001
        return 0, b"", "", f"{type(exc).__name__}: {exc}"


def el_voices(key):
    """ElevenLabs voices for this key. Short-lived cache, keyed by the key."""
    fingerprint = hashlib.sha256(key.encode()).hexdigest()[:16]
    now = time.time()
    with _el_voices_lock:
        if (
            _el_voices_cache["fingerprint"] == fingerprint
            and _el_voices_cache["voices"] is not None
            and now - _el_voices_cache["at"] < EL_VOICES_TTL
        ):
            return _el_voices_cache["voices"]

    status, body, _, error = el_request("/voices", key)
    voices = []
    if not error:
        try:
            voices = [
                {"id": v.get("voice_id"), "name": v.get("name")}
                for v in json.loads(body).get("voices", [])
                if v.get("voice_id")
            ]
        except ValueError:
            voices = []

    with _el_voices_lock:
        _el_voices_cache.update(
            {"fingerprint": fingerprint, "voices": voices, "at": now, "error": error}
        )
    return voices


def el_voices_error():
    """Why the voice list could not be read, if it could not. For diagnosis:
    'no voice resolved' is true but useless; 'HTTP 401 Invalid API key' tells
    you which of the three likely causes it actually is."""
    with _el_voices_lock:
        return _el_voices_cache["error"]


def load_voice_config():
    try:
        with open(VOICE_CONFIG_FILE, "r", encoding="utf-8") as handle:
            stored = json.load(handle)
    except (OSError, ValueError):
        stored = {}
    # A file the buyer (or a bad write) turned into `null`, a list or a string is still valid
    # JSON, and `.get()` on it took the whole endpoint down. Fall back to defaults instead.
    if not isinstance(stored, dict):
        stored = {}
    scenario = stored.get("scenario")
    if scenario not in (1, 2, 3, 4):
        scenario = 1
    try:
        speed = max(0.5, min(2.0, float(stored.get("speed", 1.0))))
    except (TypeError, ValueError):
        speed = 1.0
    return {"scenario": scenario, "el_voice": str(stored.get("el_voice") or ""),
            "local_engine": stored.get("local_engine", "kokoro") if stored.get("local_engine") in ("kokoro", "piper") else "kokoro",
            "speed": speed, "auto_greet": bool(stored.get("auto_greet", False)),
            "always_listen": bool(stored.get("always_listen", False)),
            "input_mode": stored.get("input_mode") if stored.get("input_mode") in ("browser", "studio", "google") else ("studio" if scenario == 3 else "browser"),
            "interaction_mode": stored.get("interaction_mode", "manual") if stored.get("interaction_mode") in ("manual", "hands_free") else "manual",
            "cast": stored.get("cast", {}) if isinstance(stored.get("cast", {}), dict) else {}}


def save_voice_config(config):
    staging = VOICE_CONFIG_FILE.with_suffix(".part")
    with open(staging, "w", encoding="utf-8") as handle:
        json.dump(config, handle, indent=2)
    os.replace(staging, VOICE_CONFIG_FILE)


def voice_config_payload():
    """The /api/voice/config body. Key presence is checked EVERY time."""
    stored = load_voice_config()
    key = read_el_key()
    voice_id = stored["el_voice"]
    voice_name = ""

    if key:
        voices = el_voices(key)
        if voices:
            chosen = next((v for v in voices if v["id"] == voice_id), None)
            if chosen is None:
                # Nothing picked yet (or the pick is gone): follow the account's
                # first voice rather than leaving the scenario mute.
                chosen = voices[0]
                voice_id = chosen["id"]
            voice_name = chosen["name"] or ""

    # Dedicated Azure staging has no local speech engine, so fall back to an available
    # cloud engine instead of dead Scenario 1. Local/non-staging installs preserve the
    # original behaviour and never silently switch to paid cloud speech.
    # The STORED preference is left untouched, so removing/restoring a key preserves it.
    engine_up = voice_engine_up()
    engine_installed = voice_installed()
    staging = _is_staging_runtime()
    effective = stored["scenario"]
    google_key = _google_tts_key()
    if staging:
        if not key and effective in (2, 3):
            effective = 4 if google_key else 1
        if not google_key and effective == 4:
            effective = 2 if key else 1
        if effective == 1 and not engine_up and not engine_installed:
            if key:
                effective = 2
            elif google_key:
                effective = 4
    else:
        if not key and effective in (2, 3):
            effective = 1
        if not google_key and effective == 4:
            effective = 1

    return {
        "scenario": effective,
        # Whether a speech engine is actually there. Installing with JMC_NO_VOICE, or the
        # service being down, left Control asserting "SCENARIO 1 - ACTIVE - Kokoro answers on
        # this machine" with nothing behind it, and the installer's own promise that "voice
        # shows unavailable" was never kept anywhere on the page.
        "engine_up": engine_up,
        # down and never-installed look identical from a health probe, and the page was
        # telling a buyer who declined voice to restart a service that does not exist
        "engine_installed": engine_installed,
        "cloud_hosted": staging,
        "el_key_present": bool(key),
        "el_voice": voice_id if key else "",
        "el_voice_name": voice_name,
        "google_key_present": bool(google_key),
        "google_stt_ready": __import__("voice_input").google_stt_ready(),
        "local_engine": stored["local_engine"],
        "speed": stored["speed"], "auto_greet": stored["auto_greet"], "always_listen": stored["always_listen"],
        "input_mode": stored["input_mode"], "interaction_mode": stored["interaction_mode"],
        "cast": stored["cast"],
        "cast_defaults": {key: {engine: str(value.get(engine) or "") for engine in ("kokoro", "elevenlabs", "google")}
                         for key, value in (load_voices().get("agents") or {}).items()},
    }


def kokoro_say(text, voice, speed):
    """Synthesise on the local service. Returns (audio, content_type, error).

    Packaged: the identity challenge and the private text travel over ONE socket (mpa_identity.proven_voice_say).
    The text is sent only after the same socket proved the voice child's identity, so a listener that takes
    over the port between two calls is never sent anything. Source mode keeps the original request."""
    if os.environ.get("MPA_RUNTIME") == "packaged":
        import mpa_identity
        if not _LAUNCH.get("voiceToken"):
            return None, None, "the voice engine did not prove its identity, so no voice was used"
        try:
            status, headers, data = mpa_identity.proven_voice_say(
                "127.0.0.1", int(os.environ.get("JMC_VOICE_PORT", "0") or 0), _LAUNCH["voiceToken"], "voice",
                f"/say?voice={urllib.parse.quote(voice)}&speed={speed}", text.encode("utf-8"),
                "text/plain; charset=utf-8", timeout=120.0)
        except mpa_identity.IdentityBroken as exc:
            return None, None, f"the voice engine did not prove its identity ({exc}), so no voice was used"
        except OSError as exc:
            return None, None, f"the local voice engine is not answering [{type(exc).__name__}]"
        if status != 200:
            return None, None, f"kokoro HTTP {status}: {data.decode('utf-8', 'replace')[:200]}"
        return data, headers.get("content-type", "audio/wav"), None
    if not voice_identity_ok():
        return None, None, "the voice engine did not prove its identity, so no voice was used"
    try:
        request = urllib.request.Request(
            f"{KOKORO_URL}/say?voice={urllib.parse.quote(voice)}&speed={speed}",
            data=text.encode("utf-8"), method="POST",
            headers={"Content-Type": "text/plain; charset=utf-8"},
        )
        with urllib.request.urlopen(request, timeout=120) as response:
            return response.read(), response.headers.get("Content-Type", "audio/wav"), None
    except urllib.error.HTTPError as exc:
        return None, None, f"kokoro HTTP {exc.code}: {exc.read().decode('utf-8','replace')[:200]}"
    except Exception as exc:                      # noqa: BLE001
        if not voice_installed():
            return None, None, ("Voice is not installed on this machine, so there is nothing to "
                                "speak with. The crew still answers in text.")
        return None, None, ("The local voice engine is not answering. Start it with: "
                            f"{_restart_voice_cmd()}  [{type(exc).__name__}]")


def el_say(text, key, voice_id):
    """Synthesise on ElevenLabs. Returns (audio, content_type, error)."""
    if not voice_id:
        return None, None, "no ElevenLabs voice resolved"
    payload = json.dumps({"text": text, "model_id": EL_TTS_MODEL}).encode("utf-8")
    status, body, ctype, error = el_request(
        f"/text-to-speech/{urllib.parse.quote(voice_id)}", key,
        data=payload, method="POST",
        headers={"Content-Type": "application/json", "Accept": "audio/mpeg"},
    )
    if error:
        return None, None, error
    if not body:
        return None, None, "ElevenLabs returned no audio"
    return body, ctype or "audio/mpeg", None


GOOGLE_TTS_HOST = "texttospeech.googleapis.com"
GOOGLE_TTS_IDLE_SECONDS = 60     # older connections may have been dropped silently, so do not reuse them
GOOGLE_TTS_MAX_IDLE = 3          # the voice queue renders at most two sentences ahead
_google_tts_idle = []
_google_tts_idle_lock = threading.Lock()


def _google_tts_connection():
    """A recently used connection if one is free, else None. Stale ones are closed on the way past."""
    with _google_tts_idle_lock:
        while _google_tts_idle:
            connection, used_at = _google_tts_idle.pop()
            if time.monotonic() - used_at <= GOOGLE_TTS_IDLE_SECONDS:
                return connection
            connection.close()
    return None


def _google_tts_post(payload, key):
    """POST one synthesis, keeping the TLS connection for the next sentence. Returns (status, body).

    Synthesis changes nothing on Google's side, so a reused connection that has died is retried once
    on a new one."""
    headers = {"Content-Type": "application/json", "X-Goog-Api-Key": key}
    for attempt in (1, 2):
        reused = _google_tts_connection() if attempt == 1 else None
        connection = reused or http.client.HTTPSConnection(GOOGLE_TTS_HOST, timeout=20)
        try:
            connection.request("POST", "/v1/text:synthesize", body=payload, headers=headers)
            response = connection.getresponse()
            body = response.read()
        except (OSError, http.client.HTTPException):
            connection.close()
            if reused is not None:
                continue
            raise
        keep = not response.will_close
        if keep:
            with _google_tts_idle_lock:
                keep = len(_google_tts_idle) < GOOGLE_TTS_MAX_IDLE
                if keep:
                    _google_tts_idle.append((connection, time.monotonic()))
        if not keep:
            connection.close()
        return response.status, body


def google_say(text, voice_id):
    import base64
    key = _google_tts_key()
    if not key:
        return None, None, "Google Cloud TTS key is not configured on the server"
    voice_id = voice_id or "en-GB-Neural2-B"
    payload = json.dumps({"input": {"text": text},
                          "voice": {"languageCode": "-".join(voice_id.split("-")[:2]), "name": voice_id},
                          "audioConfig": {"audioEncoding": "MP3"}}).encode()
    try:
        status, body = _google_tts_post(payload, key)
        if status >= 400:
            return None, None, f"Google Cloud TTS failed: HTTP {status}"
        audio = base64.b64decode(json.loads(body).get("audioContent", ""))
        return (audio, "audio/mpeg", None) if audio else (None, None, "Google returned no audio")
    except Exception as exc:
        return None, None, f"Google Cloud TTS failed: {type(exc).__name__}"


def el_transcribe(audio, mime, key):
    """Transcribe a recorded clip on ElevenLabs. Returns (text, error).

    This is what makes scenario 3 work at all: only Chrome and Edge can turn
    speech into text in the browser, so every other browser records a clip and
    posts it here.
    """
    boundary = "----Scylax" + hashlib.sha256(str(time.time()).encode()).hexdigest()[:16]
    extension = {"audio/webm": "webm", "audio/ogg": "ogg",
                 "audio/mp4": "mp4", "audio/wav": "wav"}.get(
        (mime or "").split(";")[0].strip(), "webm")

    parts = []
    parts.append(f"--{boundary}\r\n".encode())
    parts.append(b'Content-Disposition: form-data; name="model_id"\r\n\r\n')
    parts.append(EL_STT_MODEL.encode() + b"\r\n")
    parts.append(f"--{boundary}\r\n".encode())
    parts.append(
        f'Content-Disposition: form-data; name="file"; filename="clip.{extension}"\r\n'.encode()
    )
    parts.append(f"Content-Type: {mime or 'audio/webm'}\r\n\r\n".encode())
    parts.append(audio)
    parts.append(f"\r\n--{boundary}--\r\n".encode())
    body = b"".join(parts)

    status, response, _, error = el_request(
        "/speech-to-text", key, data=body, method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    if error:
        return None, error
    try:
        return json.loads(response).get("text", ""), None
    except ValueError:
        return None, "ElevenLabs returned an unreadable response"


# ---------------------------------------------------------------- spoken numbers
_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
         "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen",
         "seventeen", "eighteen", "nineteen"]
_TENS = {20: "twenty", 30: "thirty", 40: "forty", 50: "fifty"}


def _small(n):
    """0-59 in words."""
    if n < 20:
        return _ONES[n]
    tens, ones = divmod(n, 10)
    return _TENS[tens * 10] + ("" if not ones else " " + _ONES[ones])


def _spoken_clock(h, m):
    """24-hour h:m as a person would say it. No am/pm - the sentence around it carries that."""
    h12 = h % 12 or 12
    if m == 0:
        return "%s o'clock" % _ONES[h12]
    if m < 10:
        return "%s oh %s" % (_ONES[h12], _ONES[m])
    return "%s %s" % (_ONES[h12], _small(m))


_CLOCK = re.compile(r"\b([01]?\d|2[0-3]):([0-5]\d)\b")


def say_names(text):
    """Spell names the way they are said, for the speech engines only. The screen keeps "Scylax"."""
    return re.sub(r"\bScylax\b", "Silax", text or "", flags=re.IGNORECASE)


def say_numbers(text):
    """Rewrite clock times into spoken form before any engine sees them.

    The hyphen in a range is turned into "to" first, so "09:30-11:30" does not come out as
    "nine thirty minus eleven thirty".
    """
    if not text:
        return text
    text = re.sub(r"(?<=\d)\s*[-\u2013\u2014]\s*(?=\d{1,2}:\d{2})", " to ", text)
    return _CLOCK.sub(lambda m: _spoken_clock(int(m.group(1)), int(m.group(2))), text)


def speak(text, agent_key, voice, speed):
    """Produce speech for `text`. Returns (audio, content_type, engine, note).

    Scenario 1 uses Kokoro. Scenarios 2 and 3 use ElevenLabs and FALL BACK to
    Kokoro if it fails for any reason — out of credits, bad key, service down.
    The engine that actually spoke is always reported back in a header, so the
    page can say which one it was rather than the user guessing at silence.
    """
    # The EFFECTIVE scenario, the same one the Control view is showing. With
    # no key that is 1, so a keyless machine reports plain "kokoro" rather than
    # "kokoro-fallback" for something it was never going to attempt.
    scenario = voice_config_payload()["scenario"]

    if scenario == 4:
        audio, ctype, error = google_say(text, agent_voice(agent_key, "google")[0])
        if audio:
            return audio, ctype, "google", None
        # Google failures use the known local voice as a graceful fallback.
        local_voice = voice or agent_voice(agent_key, "kokoro")[0] or KOKORO_VOICE
        fallback, fallback_type, fallback_error = kokoro_say(text, local_voice, speed)
        if fallback:
            return fallback, fallback_type, "kokoro-fallback", error
        return None, None, None, f"{error}; {fallback_error}"

    if scenario > 1:
        key = read_el_key()
        if key:
            # THIS AGENT's ElevenLabs voice, from the one voice map.
            el_voice, voice_note = agent_voice(agent_key, "elevenlabs")
            audio, ctype, error = el_say(text, key, el_voice)
            if audio:
                return audio, ctype, "elevenlabs", voice_note
            note = error or "ElevenLabs failed"
            if not el_voice and el_voices_error():
                note = el_voices_error()
        else:
            note = "no ElevenLabs key on the server"

        # ElevenLabs is out (credits, key, outage). Google is the closer match, in this agent's own voice.
        if _google_tts_key():
            audio, ctype, google_error = google_say(text, agent_voice(agent_key, "google")[0])
            if audio:
                return audio, ctype, "google-fallback", note
            note = f"{note}; {google_error}"

        # Fall back to the agent's LOCAL-voice equivalent, not a house voice.
        kokoro_voice = voice or agent_voice(agent_key, "kokoro")[0] or KOKORO_VOICE
        audio, ctype, kerror = kokoro_say(text, kokoro_voice, speed)
        if audio:
            return audio, ctype, "kokoro-fallback", note
        return None, None, None, f"{note}; and then {kerror}"

    kokoro_voice = voice or agent_voice(agent_key, "kokoro")[0] or KOKORO_VOICE
    audio, ctype, error = kokoro_say(text, kokoro_voice, speed)
    if audio:
        return audio, ctype, load_voice_config()["local_engine"], None
    return None, None, None, error


# --------------------------------------------------------------------------
# Greetings — pre-generated, cached on disk, never synthesised on a click
# --------------------------------------------------------------------------

_greeting_lock = threading.Lock()


def greeting_cache_path(engine, voice, agent_key, text):
    """Keyed by (engine, voice, agent, text), so changing any one of them
    produces a different file rather than serving yesterday's voice."""
    key = f"{engine}|{load_voice_config().get("local_engine")}|{voice}|{agent_key}|{text}".encode("utf-8")
    digest = hashlib.sha256(key).hexdigest()[:32]
    suffix = ".mp3" if engine in ("elevenlabs", "google") else ".wav"
    return GREETING_CACHE / f"{agent_key}.{engine}.{digest}{suffix}"


def build_greeting(agent_key, text, engine, force=False):
    """Synthesise one clip and cache it. Returns (path, engine, note)."""
    if engine == "elevenlabs":
        voice, voice_note = agent_voice(agent_key, "elevenlabs")
    elif engine == "google":
        voice = agent_voice(agent_key, "google")[0]
        voice_note = None
    else:
        voice, voice_note = agent_voice(agent_key, "kokoro")

    path = greeting_cache_path(engine, voice, agent_key, text)
    if path.exists() and not force:
        return path, engine, voice_note

    if engine == "elevenlabs":
        key = read_el_key()
        if not key:
            return None, None, "no ElevenLabs key on the server"
        audio, _, error = el_say(text, key, voice)
        if not audio:
            return None, None, error or "ElevenLabs failed"
        suffix = ".mp3"
    elif engine == "google":
        audio, _, error = google_say(text, voice)
        if not audio:
            return None, None, error
        suffix = ".mp3"
    else:
        audio, _, error = kokoro_say(text, voice, 1.0)
        if not audio:
            return None, None, error
        suffix = ".wav"

    audio, loud_note = normalise_loudness(audio, suffix)
    note = "; ".join(n for n in (voice_note, loud_note) if n) or None

    try:
        GREETING_CACHE.mkdir(parents=True, exist_ok=True)
        staging = path.with_suffix(path.suffix + ".part")
        staging.write_bytes(audio)
        os.replace(staging, path)
    except OSError as exc:
        return None, None, f"could not cache the clip: {exc}"
    return path, engine, note


def greeting_audio(agent_key, force=False):
    """That agent's greeting through the ACTIVE scenario's engine.

    Paid scenarios fall back to the local engine — keeping the agent's own
    local voice — rather than returning silence.
    """
    text = greeting_line(agent_key)
    if not text:
        return None, None, None, f"no greeting configured for {agent_key}"

    scenario = voice_config_payload()["scenario"]
    note = None
    if scenario > 1:
        primary = "google" if scenario == 4 else "elevenlabs"
        path, engine, el_note = build_greeting(agent_key, text, primary, force)
        if path:
            return path, engine, text, el_note
        note = el_note
        if primary == "elevenlabs" and _google_tts_key():
            path, _, g_note = build_greeting(agent_key, text, "google", force)
            if path:
                return path, "google-fallback", text, "; ".join(n for n in (note, g_note) if n) or None
            note = "; ".join(n for n in (note, g_note) if n)

    path, engine, local_note = build_greeting(agent_key, text, "kokoro", force)
    if not path:
        return None, None, None, "; ".join(n for n in (note, local_note) if n)
    if note:
        engine = "kokoro-fallback"
    return path, engine, text, "; ".join(n for n in (note, local_note) if n) or None


def pregenerate_greetings(force=False):
    """Synthesise every line now so a click never waits on an engine.

    Runs on startup and again whenever the scenario or a voice changes.
    """
    if not load_voice_config().get("auto_greet"):
        return []
    with _greeting_lock:
        config = load_voices()
        made = []
        engines = ["kokoro"] + (["elevenlabs"] if read_el_key() else []) + (["google"] if _google_tts_key() else [])
        for agent_key in (config.get("agents") or {}):
            text = greeting_line(agent_key)
            if not text:
                continue
            for engine in engines:
                path, _, note = build_greeting(agent_key, text, engine, force)
                if path:
                    made.append(path.name)
                elif note:
                    print(f"greeting {agent_key}/{engine}: {note}", flush=True)
        # The scenario-switch lines, so the confirmation is instant too.
        for scenario, line in (config.get("scenario_lines") or {}).items():
            for engine in engines:
                path, _, _ = build_greeting("default", line, engine, force)
                if path:
                    made.append(path.name)
        print(f"greetings ready: {len(made)} clip(s)", flush=True)
        return made


# --------------------------------------------------------------------------
# Agent models — which model each agent thinks with
#
# The provider/model catalogue is Hermes' own (see hermes_models.py). It is
# probed in a BACKGROUND thread and cached: a page load must never wait on it,
# so /api/models answers instantly with `loading: true` on a cold cache and
# the page refreshes itself when the answer lands.
# --------------------------------------------------------------------------

_HERMES_PY_CACHE = {"path": None}


def _bridge_env():
    """Environment variables for hermes_models.py bridge subprocess calls."""
    env = dict(os.environ)
    if "HERMES_HOME" not in env:
        env["HERMES_HOME"] = str(HERMES_HOME)
    cand_worktree = Path("/Users/developer/worktrees/hermes-dev-migration-20261107")
    if "HERMES_SOURCE" not in env and cand_worktree.is_dir():
        env["HERMES_SOURCE"] = str(cand_worktree)
    env["HERMES_ACCEPT_HOOKS"] = "1"
    return env


def hermes_python():
    """The interpreter that can actually import hermes_cli - never a hardcoded path.

    Two layouts exist in the wild and both are normal:
      * per-user   - ~/.hermes/hermes-agent/ with its own venv
      * system-wide- /usr/local/bin/hermes, package in that interpreter's site-packages,
                     and NO hermes-agent directory at all
    Hardcoding the first is why the Control tab said
    "could not read the model list: No such file or directory: .../hermes-agent/venv/bin/python"
    on a perfectly healthy machine. Resolved once, then cached.
    """
    if _HERMES_PY_CACHE["path"]:
        return _HERMES_PY_CACHE["path"]

    if os.environ.get("MPA_RUNTIME_ROOT"):
        # Packaged: exactly one interpreter, the bundled pinned Python. Nothing else is probed.
        bundled = Path(os.environ["MPA_RUNTIME_ROOT"]) / "python" / "bin" / "python3.14"
        if not bundled.is_file():
            raise RuntimeError(f"packaged Python missing: {bundled}")
        _HERMES_PY_CACHE["path"] = str(bundled)
        return str(bundled)

    candidates = []
    if os.environ.get("JMC_HERMES_PYTHON"):
        candidates.append(os.environ["JMC_HERMES_PYTHON"])

    # If HERMES_SOURCE or candidate worktree is available, check its runtimes
    cand_worktree = Path(os.environ.get("MPA_DEV_WORKTREE", "/nonexistent-dev-worktree"))
    source_val = os.environ.get("HERMES_SOURCE")
    source_dir = Path(source_val) if source_val else (cand_worktree if cand_worktree.is_dir() else None)
    if source_dir and source_dir.is_dir():
        for py in sorted((source_dir / ".hermes-runtime").glob("python-*/bin/python*")):
            if py.is_file() and os.access(py, os.X_OK):
                candidates.append(str(py))
        for venv_cand in (source_dir / ".venv" / "bin" / "python", source_dir / "venv" / "bin" / "python"):
            if venv_cand.is_file():
                candidates.append(str(venv_cand))

    candidates.extend([
        str(HERMES_HOME / "hermes-agent" / ".venv" / "bin" / "python"),
        str(HERMES_HOME / "hermes-agent" / "venv" / "bin" / "python"),
    ])
    launcher = HERMES_BIN if os.environ.get("JMC_HERMES_BIN") else shutil.which("hermes")
    if launcher:
        # The system-wide launcher is a BASH wrapper, not a python script, so its shebang says
        # nothing useful - it names the real interpreter on an exec line:
        #     exec "/usr/local/lib/hermes-agent/venv/bin/python" "/usr/local/lib/hermes-agent/hermes" "$@"
        # Reading only the shebang found /usr/bin/env and gave up, which is why this still failed
        # after the first attempt at a fix. Take any python-looking path out of the whole file.
        try:
            with open(launcher, "rb") as fh:
                body = fh.read(4096).decode("utf-8", "replace")
        except OSError:
            body = ""
        for match in re.findall(r'["\']?(/[^"\'\s]*/bin/python[0-9.]*)["\']?', body):
            if match not in candidates:
                candidates.append(match)
        first = body.split("\n", 1)[0].strip()
        if first.startswith("#!"):
            exe = first[2:].strip().split()[0]
            if exe and not exe.endswith("env") and "python" in exe and exe not in candidates:
                candidates.append(exe)
    candidates.append(sys.executable)

    probe_code = (f"import sys; sys.path.insert(0, {str(PROJECT_DIR)!r}); "
                  "import hermes_models; sys.exit(0)")
    for cand in candidates:
        if not cand or not os.path.exists(cand):
            continue
        try:
            probe = subprocess.run([cand, "-c", probe_code],
                                   capture_output=True, timeout=25,
                                   env=_bridge_env())
        except (OSError, subprocess.SubprocessError):
            continue
        if probe.returncode == 0:
            _HERMES_PY_CACHE["path"] = cand
            return cand

    fallback = next((c for c in candidates if c and os.path.exists(c)), sys.executable)
    _HERMES_PY_CACHE["path"] = fallback
    return fallback
MODEL_BRIDGE = str(PROJECT_DIR / "hermes_models.py")
MODEL_PROBE_TIMEOUT = 180

_models_lock = threading.Lock()
_models_cache = {
    "providers": None,      # None until the first probe finishes
    "loading": False,
    "error": None,
    "fetched_at": None,
}


def _probe_models(refresh):
    """Run the bridge and fold the answer into the cache. Background thread."""
    command = [hermes_python(), MODEL_BRIDGE, "list"] + (["--refresh"] if refresh else [])
    error = None
    providers = None
    try:
        completed = subprocess.run(
            command, capture_output=True, text=True,
            timeout=MODEL_PROBE_TIMEOUT, cwd=str(PROJECT_DIR),
            env=_bridge_env(),
        )
        payload = json.loads(completed.stdout or "{}")
        if payload.get("error"):
            error = str(payload["error"])
        else:
            providers = payload.get("providers") or []
    except subprocess.TimeoutExpired:
        error = "the provider probe timed out"
    except (OSError, ValueError) as exc:
        error = f"could not read the model list: {exc}"

    with _models_lock:
        if providers is not None:
            _models_cache["providers"] = providers
            _models_cache["error"] = None
            _models_cache["fetched_at"] = time.time()
        else:
            _models_cache["error"] = error
            # A failed refresh keeps the last good list rather than blanking
            # the dropdowns.
        _models_cache["loading"] = False


def start_model_probe(refresh=False):
    """Kick off a probe unless one is already running."""
    with _models_lock:
        if _models_cache["loading"]:
            return
        _models_cache["loading"] = True
    threading.Thread(
        target=_probe_models, args=(refresh,), daemon=True
    ).start()


def models_payload(refresh=False):
    """The /api/models body. Returns immediately, always."""
    with _models_lock:
        providers = _models_cache["providers"]
        loading = _models_cache["loading"]
        error = _models_cache["error"]

    if refresh or (providers is None and not loading):
        start_model_probe(refresh=refresh)
        with _models_lock:
            loading = _models_cache["loading"]

    agents = []
    for member in CREW:
        agents.append(
            {
                "key": member["key"],
                "name": member["name"],
                "initials": member["initials"],
                "role": member["role"],
                # Read live from that agent's own config.yaml every time —
                # never cached, never hard-coded.
                "model": configured_model(member),
                "provider": configured_provider(member),
            }
        )

    return {
        "agents": agents,
        "providers": providers or [],
        "loading": bool(loading),
        "error": error,
    }


def set_agent_model(member, provider, model):
    """Point one agent at a different model. Returns (ok, error).

    The choice is written to that agent's OWN config:
      Scylax (default) -> ~/.hermes/config.yaml          (the ROOT config)
      every other agent -> ~/.hermes/profiles/<key>/config.yaml

    The file is copied aside first, then written by Hermes' own
    `_write_profile_model`, which persists through `atomic_yaml_write` — the
    agent being edited may be mid-turn, and a torn write to Scylax's root
    config would take the whole crew down rather than one agent.

    No restart: Hermes reads the config on the agent's next turn.
    """
    if not provider or not model:
        return False, "provider and model are both required"

    with _models_lock:
        catalog = list(_models_cache["providers"] or [])
    if not catalog:
        # A COLD CACHE MUST NOT MEAN "ANYTHING GOES". The catalogue is probed in the background
        # and is empty for the first seconds after a restart - exactly when someone fiddles with
        # Control - and validating against an empty list silently accepted every string.
        start_model_probe(refresh=False)
        for _ in range(25):
            time.sleep(1)
            with _models_lock:
                catalog = list(_models_cache["providers"] or [])
            if catalog:
                break
        if not catalog:
            return False, "still reading which models this machine can use - try again in a moment"
    known = {p["slug"] for p in catalog}
    if known and provider not in known:
        return False, f"{provider!r} is not a signed-in provider on this machine"
    # And the MODEL. Without this, any string was accepted and written to the agent's config:
    # the API answered {"ok": true}, the dashboard said "model updated", and the agent was then
    # bricked - every turn came back as an HTTP 400 error banner that the dashboard rendered as
    # the agent's own reply, logged as "completed", and mirrored into the buyer's Telegram.
    for entry in catalog:
        if entry.get("slug") != provider:
            continue
        offered = entry.get("models") or []
        # `models` is a preview slice of `total`; only reject when we hold the whole list.
        if offered and model not in offered:
            # A capped preview is not permission to accept anything: say what we can see and
            # let the buyer refresh, rather than writing an unverified model into their config.
            if len(offered) < int(entry.get("total") or len(offered)):
                return False, (f"{model!r} is not in the {len(offered)} models this dashboard "
                               f"has loaded for {provider} - press refresh and try again")
            return False, f"{model!r} is not a model {provider} offers on this machine"
        break

    config_path = Path(member["home"]) / "config.yaml"
    if not config_path.exists():
        return False, f"no config.yaml for {member['name']}"

    # Copy aside before touching it.
    backup_dir = _state_path("backups") / "configs"
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%d_%H%M%S", time.gmtime())
        shutil.copy2(config_path, backup_dir / f"{member['key']}.config.yaml.{stamp}.bak")
    except OSError as exc:
        return False, f"could not back up the config: {exc}"

    try:
        completed = subprocess.run(
            [hermes_python(), MODEL_BRIDGE, "set", str(member["home"]), provider, model],
            capture_output=True, text=True, timeout=120, cwd=str(PROJECT_DIR),
            env=_bridge_env(),
        )
        payload = json.loads(completed.stdout or "{}")
    except subprocess.TimeoutExpired:
        return False, "the write timed out"
    except (OSError, ValueError) as exc:
        return False, f"could not write the config: {exc}"

    if payload.get("error"):
        return False, str(payload["error"])
    if not payload.get("ok"):
        detail = (completed.stderr or "").strip().splitlines()
        return False, detail[-1] if detail else "the write failed"

    print(f"model set: {member['name']} -> {provider}/{model}", flush=True)
    return True, None


# Hermes' own profile-name rule is the final word (create_profile validates and refuses
# duplicates); this is the friendly first pass so the form can say what is wrong.
SPECIALIST_KEY = re.compile(r"^[a-z][a-z0-9-]{1,31}$")


def specialist_key_from(name):
    key = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return key[:32].rstrip("-")


def starting_soul(name, role, instructions):
    """The identity a new specialist starts with: who it is, what it does, how it fits the crew.
    Editable afterwards in Agent setup, like any other agent's SOUL.md."""
    owner = owner_first_name() or "the owner"
    lines = [
        f"Your name is {name}. You are a specialist on {owner}'s personal AI crew"
        + (f": {role}." if role else "."),
        "",
        "Atlas (default profile) is the chief of staff. It routes work to you and checks what "
        "comes back. When something is outside your job, say so in one line and name who should "
        "do it instead of attempting it.",
    ]
    if instructions:
        lines += ["", "## How you work", "", instructions.strip()]
    lines += ["", f"Address the owner as {owner}. Keep answers short and concrete, and never claim "
              "success without checking it.",
              "For greetings and simple questions, answer directly in a sentence or short paragraph. "
              "Do not announce your intent, narrate your thinking, or add generic headings such as "
              "'Answering Your Question.' Send progress updates only while doing actual multi-step "
              "work. When finished, lead with the answer or result."]
    return "\n".join(lines) + "\n"


def create_specialist(payload):
    name = " ".join(str(payload.get("name") or "").split())[:48]
    role = " ".join(str(payload.get("role") or "").split())[:160]
    instructions = str(payload.get("instructions") or "").strip()[:8000]
    key = str(payload.get("key") or "").strip().lower() or specialist_key_from(name)
    if not name:
        return 400, {"ok": False, "error": "Give the specialist a name."}
    if not SPECIALIST_KEY.match(key):
        return 400, {"ok": False, "error": "The profile name must be 2-32 lowercase letters, numbers or dashes, starting with a letter."}
    if key in CORE_KEYS or member_by_key(key) or (HERMES_HOME / "profiles" / key).exists():
        return 409, {"ok": False, "error": f"A profile called {key} already exists."}
    spec = json.dumps({"name": key, "description": role, "soul": starting_soul(name, role, instructions)})
    try:
        completed = subprocess.run([hermes_python(), MODEL_BRIDGE, "create", spec],
                                   capture_output=True, text=True, timeout=180, cwd=str(PROJECT_DIR),
                                   env=_bridge_env())
        result = json.loads(completed.stdout or "{}")
    except subprocess.TimeoutExpired:
        return 504, {"ok": False, "error": "Hermes took too long to create the profile."}
    except (OSError, ValueError) as exc:
        return 500, {"ok": False, "error": f"could not run Hermes: {exc}"}
    if result.get("error") or not result.get("ok"):
        return 400, {"ok": False, "error": str(result.get("error") or "Hermes did not create the profile.")}
    refresh_crew()
    # The new profile's config is cloned from Atlas's, managed Library note included; give it its own now.
    sync_agent_configs()
    member = member_by_key(key)
    print(f"specialist created: {key} ({name})", flush=True)
    out = {"ok": True, "key": key, "name": member["name"] if member else name}
    if payload.get("telegram"):
        # The agent exists now whatever happens here: a Telegram failure is reported, not fatal.
        topic, error = create_telegram_topic(key, member["name"] if member else name)
        out["telegram"] = topic
        if error:
            out["telegram_error"] = error
    return 200, out


def _create_job_agent(key, description, soul):
    spec = json.dumps({"name": key, "description": description, "soul": soul})
    completed = subprocess.run([hermes_python(), MODEL_BRIDGE, "create", spec], capture_output=True, text=True,
                               timeout=180, cwd=str(PROJECT_DIR), env=_bridge_env())
    result = json.loads(completed.stdout or "{}")
    if not result.get("ok"):
        raise ValueError(str(result.get("error") or "Hermes did not create the profile."))


def _install_job_agents():
    """Headhunter, Job Reader and CV Adapter, and the Jobs Manager tools. See job_agents.py."""
    try:
        import job_agents
        created = job_agents.ensure(HERMES_HOME, DATA_DIR, _create_job_agent)
        if created:
            refresh_crew()
            sync_agent_configs()
            print("job agents created: " + ", ".join(created), flush=True)
    except Exception as exc:  # noqa: BLE001 - the dashboard runs fine without them
        print(f"job agents not installed: {type(exc).__name__}: {exc}", flush=True)


# --------------------------------------------------------------------------
# Schedule — the recurring jobs the crew created for itself
#
# Jobs are read straight from Hermes' own jobs.json (read-only, one file per
# profile home). Hermes' cron module is NOT imported: it runs on the Hermes
# venv's Python 3.11 while this server runs the system 3.14, so the schema is
# mirrored here instead and every mutation goes back through the CLI.
# --------------------------------------------------------------------------

WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday",
            "Friday", "Saturday", "Sunday"]


def to_local_iso(value):
    """Any Hermes timestamp -> ISO-8601 WITH an offset, in this machine's zone.

    The page prints this string directly (it slices the first 16 characters),
    so it has to arrive already local — there is no client-side conversion to
    fall back on.
    """
    if not value:
        return None
    text = str(value).strip()
    try:
        parsed = datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        seconds = normalise_ts(value)
        if seconds is None:
            return None
        parsed = datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)
    if parsed.tzinfo is None:
        # Naive values are already in the machine's local zone.
        parsed = parsed.astimezone()
    return parsed.astimezone().isoformat(timespec="seconds")


def sentence_case(text):
    """Make an error readable. A LONG ERROR IN SPACED CAPITALS is not.

    Only rewrites strings that are genuinely shouting (mostly upper case);
    anything already in mixed case is left exactly as the scheduler wrote it.
    """
    if not text:
        return None
    raw = " ".join(str(text).split())
    letters = [c for c in raw if c.isalpha()]
    if letters and sum(c.isupper() for c in letters) / len(letters) > 0.7:
        raw = raw.lower()
    return raw[:1].upper() + raw[1:] if raw else None


def describe_schedule(job):
    """The schedule in words, for humans."""
    schedule = job.get("schedule")
    if isinstance(schedule, dict):
        kind = schedule.get("kind")

        if kind == "interval":
            minutes = schedule.get("minutes")
            if isinstance(minutes, int) and minutes > 0:
                if minutes % 1440 == 0:
                    days = minutes // 1440
                    return "every day" if days == 1 else f"every {days} days"
                if minutes % 60 == 0:
                    hours = minutes // 60
                    return "every hour" if hours == 1 else f"every {hours} hours"
                return f"every {minutes} minutes"

        if kind == "once":
            when = to_local_iso(schedule.get("run_at"))
            return f"once at {when[:16].replace('T', ' ')}" if when else "once"

        if kind == "cron":
            english = describe_cron(str(schedule.get("expr") or ""))
            if english:
                return english

    display = (job.get("schedule_display") or "").strip()
    return display or "?"


def describe_cron(expr):
    """Turn the common cron shapes into English. Returns None if unsure.

    Deliberately conservative: anything it cannot describe confidently falls
    back to the raw expression rather than guessing wrong.
    """
    parts = expr.split()
    if len(parts) < 5:
        return None
    minute, hour, dom, month, dow = parts[:5]

    if not (minute.isdigit() and hour.isdigit()):
        if minute.startswith("*/") and hour == "*" and dom == month == dow == "*":
            step = minute[2:]
            return f"every {step} minutes" if step.isdigit() else None
        if hour.startswith("*/") and minute.isdigit() and dom == month == dow == "*":
            step = hour[2:]
            return f"every {step} hours" if step.isdigit() else None
        return None

    at = f"{int(hour):02d}:{int(minute):02d}"
    if dom == "*" and month == "*" and dow == "*":
        return f"daily at {at}"
    if dom == "*" and month == "*" and dow.isdigit():
        return f"every {WEEKDAYS[int(dow) % 7 - 1]} at {at}"
    # Ranges and lists. "0 8 * * 1-5" is the single most common thing an agent creates when a
    # buyer asks for "every weekday at 8", and it was printed to them as raw cron.
    if dom == "*" and month == "*" and dow not in ("*", ""):
        days = []
        try:
            for chunk in dow.split(","):
                if "-" in chunk:
                    first, last = (int(x) for x in chunk.split("-", 1))
                    days.extend(range(first, last + 1) if first <= last
                                else list(range(first, 7)) + list(range(0, last + 1)))
                else:
                    days.append(int(chunk))
        except ValueError:
            return None
        names = [WEEKDAYS[d % 7 - 1] for d in days]
        if not names:
            return None
        if names == [WEEKDAYS[d % 7 - 1] for d in (1, 2, 3, 4, 5)]:
            return f"every weekday at {at}"
        if len(names) == 1:
            return f"every {names[0]} at {at}"
        return f"every {', '.join(names[:-1])} and {names[-1]} at {at}"
    if dom.isdigit() and month == "*" and dow == "*":
        return f"monthly on day {int(dom)} at {at}"
    return None


def normalise_deliver(job):
    """Where the result is sent, as the page's two values."""
    deliver = (job.get("deliver") or "").strip().lower()
    if deliver == "telegram":
        return "telegram"
    if deliver == "origin":
        origin = job.get("origin") or {}
        platform = str(origin.get("platform") or "").lower()
        return "telegram" if platform == "telegram" else "cli"
    return "cli"


def read_cron_jobs(problems):
    """Every scheduled job across all four profiles, newest-first by next run.

    One jobs.json per Hermes home. Read-only.
    """
    jobs = []
    for member in CREW:
        path = Path(member["home"]) / "cron" / "jobs.json"
        if not path.exists():
            continue
        try:
            with open(path, "r", encoding="utf-8") as handle:
                raw = json.load(handle)
        except (OSError, ValueError) as exc:
            problems.append(f"{member['name']}: jobs.json unreadable ({exc})")
            continue
        # Hermes writes {"jobs": [...], "updated_at": ...}. Older/hand-written
        # files are a bare list, so both shapes are accepted.
        if isinstance(raw, dict):
            raw = raw.get("jobs") or []
        if not isinstance(raw, list):
            continue
        for job in raw:
            if not isinstance(job, dict) or not job.get("id"):
                continue
            last_status = job.get("last_status")
            jobs.append(
                {
                    "id": str(job["id"]),
                    "name": job.get("name") or str(job["id"]),
                    "english": describe_schedule(job),
                    "next_run_at": to_local_iso(job.get("next_run_at")),
                    "enabled": bool(job.get("enabled", True)),
                    "deliver": normalise_deliver(job),
                    "last_status": last_status if last_status else None,
                    "last_run_at": to_local_iso(job.get("last_run_at")),
                    "last_error": sentence_case(
                        job.get("last_error") or job.get("last_delivery_error")
                    ),
                    "prompt": job.get("prompt") or "",
                    # Whose schedule this is. Not in the page's contract, but
                    # the view is about jobs the crew made, so it needs saying.
                    "owner": member["name"],
                    "owner_key": member["key"],
                }
            )
    jobs.sort(key=lambda j: (j["next_run_at"] is None, j["next_run_at"] or ""))
    return jobs


CRON_ACTIONS = {"run": "run", "pause": "pause", "resume": "resume", "delete": "remove"}


def run_cron_action(action, job_id):
    """Apply an action through `hermes cron`. Returns (ok, error).

    Mutating Hermes' schedule goes through Hermes' own CLI rather than editing
    jobs.json here — the scheduler owns that file, and a hand-written edit
    would race its lock.
    """
    subcommand = CRON_ACTIONS.get(action)
    if not subcommand:
        return False, f"unknown action {action!r}"

    owner = None
    for job in read_cron_jobs([]):
        if job["id"] == job_id:
            owner = job["owner_key"]
            break
    if owner is None:
        return False, "no job with that id"

    command = [HERMES_BIN]
    if owner != "default":
        command += ["-p", owner]
    command += ["cron", subcommand, job_id]

    try:
        completed = subprocess.run(
            command, capture_output=True, text=True, timeout=60, cwd=str(PROJECT_DIR)
        )
    except subprocess.TimeoutExpired:
        return False, "the scheduler did not respond in time"
    except OSError as exc:
        return False, f"could not run the Hermes CLI: {exc}"

    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip().splitlines()
        return False, sentence_case(detail[-1] if detail else "the command failed")
    return True, None


# --------------------------------------------------------------------------
# Library — the documents the crew has written
#
# One shelf per agent at content/<profile key>/, one markdown file per
# document. `agent` on the read/delete routes is that same profile key.
# --------------------------------------------------------------------------

CONTENT_DIR = _state_path("content")
# Deleting a document moves it here with a timestamp; nothing is destroyed.
DELETED_DOCS_DIR = DATA_DIR / "docs-deleted"
WORDS_PER_MINUTE = 200
# Documents the owner writes on the Library page are filed on their own shelf.
OWNER_SHELF = "you"


def shelf_dir(key):
    """The directory for one shelf, or None if the key is neither a crew key nor the owner's."""
    return CONTENT_DIR / key if key == OWNER_SHELF or member_by_key(key) else None


def soft_delete_doc(key, doc_path):
    """Move a document to data/docs-deleted/<shelf>/ under a timestamped name."""
    folder = DELETED_DOCS_DIR / key
    folder.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    target = folder / f"{stamp}_{doc_path.name}"
    count = 1
    while target.exists():
        count += 1
        target = folder / f"{stamp}-{count}_{doc_path.name}"
    shutil.move(str(doc_path), str(target))
    return target


def safe_doc_path(key, filename):
    """Resolve <shelf>/<filename> safely. Returns (path, None) or (None, reason).

    `file` arrives straight from the browser and is the one parameter on this
    dashboard where a careless join would read anything on the disk. A slash or
    a ".." is rejected outright rather than sanitised, and the resolved path is
    then re-checked against the shelf so a symlink cannot lead out either.
    """
    directory = shelf_dir(key)
    if directory is None:
        return None, "unknown agent"
    name = (filename or "").strip()
    if not name:
        return None, "no file given"
    if "/" in name or "\\" in name or ".." in name:
        return None, "illegal filename"
    if os.path.basename(name) != name or name.startswith("."):
        return None, "illegal filename"

    candidate = directory / name
    try:
        resolved = candidate.resolve()
        root = directory.resolve()
    except OSError:
        return None, "illegal filename"
    if resolved != root / name and root not in resolved.parents:
        return None, "illegal filename"
    return candidate, None


def doc_summary(path):
    """The list-entry fields for one markdown document."""
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
        stat = path.stat()
    except OSError:
        return None

    lines = text.splitlines()
    title = ""
    for line in lines:
        if line.startswith("# "):
            title = line[2:].strip()
            break
    if not title:
        # Fall back to the filename: 2026-07-31_weekly-brief.md -> weekly brief
        stem = path.stem
        stem = re.sub(r"^\d{4}-\d{2}-\d{2}[_-]", "", stem)
        title = stem.replace("_", " ").replace("-", " ").strip() or path.name

    words = len(text.split())
    sections = sum(1 for line in lines if re.match(r"^#{1,6}\s+\S", line))
    status_path = DATA_DIR / "document-status.json"
    try:
        statuses = json.loads(status_path.read_text()) if status_path.exists() else {}
    except (ValueError, OSError):
        statuses = {}
    return {
        "status": statuses.get(path.parent.name + "/" + path.name, "Saved"),
        "excerpt": text[:4000],
        "file": path.name,
        "title": title,
        "bytes": stat.st_size,
        "words": words,
        "sections": sections,
        "read_min": max(1, round(words / WORDS_PER_MINUTE)) if words else 0,
        "created": iso(stat.st_ctime),
        "modified": iso(stat.st_mtime),
    }


def content_shelves(problems):
    """Every crew shelf plus the owner's, always — a shelf with count 0 is how
    the page draws its empty state, so a missing key would show nothing at all."""
    shelves = []
    total = 0
    for member in CREW + [{"key": OWNER_SHELF, "name": "You"}]:
        directory = CONTENT_DIR / member["key"]
        docs = []
        try:
            if directory.is_dir():
                for entry in sorted(directory.iterdir()):
                    if entry.is_file() and entry.suffix.lower() == ".md":
                        summary = doc_summary(entry)
                        if summary:
                            docs.append(summary)
        except OSError as exc:
            problems.append(f"{member['name']}: shelf unreadable ({exc})")
        docs.sort(key=lambda d: d["modified"] or "", reverse=True)
        total += len(docs)
        shelves.append({"agent": member["key"], "count": len(docs), "docs": docs})
    # `total` decides whether the Library draws its empty state.
    return {"total": total, "shelves": shelves}


LIBRARY_BRIEF_TITLES = 25


def library_brief(member, index=True):
    """Note telling an agent where its Library shelf is.

    Without it an agent asked about "the library" or "my documents" has no idea the dashboard keeps a
    shelf of Markdown files for it, and answers about its skills instead. The note carries absolute paths
    (the native API gateway and Kanban workers do not run in this folder). With `index` it also gives the
    count and newest titles, for the per-turn note on dashboard chats; without, it is the fixed text kept in
    the agent's config for Kanban, cron and Telegram runs (see agent_configs)."""
    shelf = CONTENT_DIR / member["key"]
    files = []
    if index:
        try:
            files = [p for p in shelf.iterdir() if p.is_file() and p.suffix.lower() == ".md"] if shelf.is_dir() else []
            files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        except OSError:
            files = []
    count = f"the {len(files)} Markdown files" if index else "the Markdown files"
    lines = [
        f"Your Library shelf: the owner's dashboard has a Library page of documents, and the ones tagged to you "
        f"({member['name']}) are {count} in {shelf}/ . When the owner or a task mentions the library, the "
        f"documents, the files or records on the system, they mean these folders, not your skills. You have read "
        f"and write access: use your file and terminal tools to list, search, read and edit these files, and save "
        f"any new document or report there as one .md file whose first line is '# Title'. The owner's own "
        f"documents are in {CONTENT_DIR / OWNER_SHELF}/ and other crew members' shelves are the other folders in "
        f"{CONTENT_DIR}/ . Search inside that folder (give your search tool its path), because searches of the "
        f"whole disk are refused.",
        # Unattended runs (Kanban cards, scheduled jobs) refuse inline scripts because nobody is there to approve
        # them; an agent that reached for `python3 -c` to list its shelf blocked its card and asked the owner to
        # run the script. Plain commands and the file tools are not refused.
        "Work with these files using your file tools (search_files, read_file, write_file, patch) or plain "
        "commands such as ls -t \"<folder>\" | head, cat and grep, quoting paths because they contain spaces. Do "
        "not run inline scripts (python3 -c, bash -c, node -e): a run without the owner present, such as a Kanban "
        "card or a scheduled job, refuses them and your task stops. To add a line to a log file, use write_file or "
        "patch, or printf '<line>\\n' >> \"<path>\".",
        # A name search matches whole file names as a glob: Watch searched its shelf for "DET-" and for a
        # regex, found nothing, and reported three detections missing that were all there.
        "File names are long (for example 'DET-1029 Repeated MFA prompts denied then approved.md'), and a search "
        "by file name matches the whole name as a glob, so give it a wildcard: DET-1029* or *ransomware*, not "
        "DET- or a regular expression. Use a content search to find text inside files. If a name search returns "
        "nothing, try a wildcard, a content search or ls before you report a file as missing.",
        # Seen in a vulnerability-triage mission: Patch stopped to ask where a finding was when it sat on Proof's
        # shelf, and Proof searched "Critical" and "Open" separately and reported 8 open Criticals where 2 files
        # matched both.
        "If a document you need is not on your shelf, search the other shelves in that folder before you stop "
        "to ask the owner. When you count or combine records, work from the actual lists of matching files (the "
        "files that meet every condition, not each condition searched alone), list the IDs you counted, and "
        "never estimate a number.",
    ]
    if files:
        lines.append(f"Newest {min(len(files), LIBRARY_BRIEF_TITLES)} on your shelf:")
        for path in files[:LIBRARY_BRIEF_TITLES]:
            summary = doc_summary(path)
            title = summary["title"] if summary else path.stem
            lines.append(f"- {path.name}: {title}")
    return "\n".join(lines)


VAULT_WRITE_RULES = {
    "approval": "To create or change a note, call scylax_connection_request_action with provider 'obsidian', slug "
                "OBSIDIAN_WRITE_NOTE and arguments path, text and version (the version from your latest read; null "
                "for a new note); the owner approves it in Integrations before it is saved.",
    "full": "To create or change a note, call scylax_connection_request_action with provider 'obsidian', slug "
            "OBSIDIAN_WRITE_NOTE and arguments path, text and version (the version from your latest read; null for "
            "a new note); it is saved straight away.",
}


def vault_brief(member):
    """Per-turn note for an agent assigned to the Obsidian vault, or "" when it is not.

    The connection tools only call it "obsidian" with "notes"/"note" operations, so an agent asked about the
    knowledge base did not connect the two. Reads and writes stay on those tools, which enforce the owner's
    access level; this note never hands out the vault's folder for direct file access."""
    import connections
    row = connections.load().get("obsidian") or {}
    if (member["key"] not in row.get("agents", []) or row.get("paused") or row.get("removed")
            or not row.get("vault")):
        return ""
    name = connections.vault_name(row["vault"])
    access = row.get("access", "read_only")
    write = VAULT_WRITE_RULES.get(access, "The connection is read only for you, so you cannot change notes; "
                                          "tell the owner what you would change instead.")
    return (
        f"Knowledge base: you are assigned the owner's Obsidian vault \"{name}\". When the owner mentions the "
        f"knowledge base, the wiki, the vault or their notes, they mean this vault, not your skills and not your "
        f"Library shelf. Use the scylax_connection_read tool with provider 'obsidian': operation 'notes' with a "
        f"query of one word or phrase finds up to 50 notes whose path or text contains it (an empty query lists "
        f"notes), and operation 'note' with the note's relative path as the query reads it. {write} Use these "
        f"tools for the vault rather than file or terminal tools."
    )


ACTIVITY_LOG = DATA_DIR / "activity.log"


def log_brief(member):
    """The owner's activity-log rule, for every agent. It used to live only in Atlas's SOUL.md, so the
    specialists never logged and Atlas's check failed a mission for the missing lines."""
    return (
        f"Activity log: after finishing any piece of real work, append one line to {ACTIVITY_LOG} in the format "
        f"TIMESTAMP | {member['name']} | what was done | how long it took, with an ISO-8601 timestamp that has an "
        f"offset, read from the clock with date -u +%Y-%m-%dT%H:%M:%S+00:00 (never typed or guessed). One plain "
        f"line, no essays. Append it with "
        f"printf '<line>\\n' >> \"{ACTIVITY_LOG}\" or your file tools, and never rewrite or trim the file."
    )


def board_brief(member):
    """How to post figures on a mission's shared board so a reviewer can trust them.

    In the end-to-end test Scout retried a count four times, each attempt left its totals on the board, and Atlas's
    check rightly failed on the conflicting figures. A corrected result now says it replaces the earlier ones, and
    the checker reads each agent's latest final note as its answer."""
    lines = [
        "Shared board (missions): when you post figures on a mission's shared board and later correct them, post one "
        "note that starts \"FINAL - replaces my earlier figures\" with the complete corrected result, so your earlier "
        "notes read as history, not as conflicting answers.",
        "Counts and totals from a connection: use scylax_connection_execute_read with count_by rather than tallying "
        "records yourself. For a time range it counts a day at a time and returns each window's start, end, records "
        "and complete flag; put that table and counted_at in your handoff as the evidence for your totals.",
    ]
    if member.get("key") == "default":
        lines.append(
            "When you check a mission's work, take each agent's latest note marked FINAL (or else its latest note) as "
            "its answer; earlier notes it replaced are history. Ask for a recount only when that answer itself lacks "
            "evidence or is inconsistent.")
    return "\n".join(lines)


def managed_prompt(member):
    """The fixed Library, knowledge-base, activity-log and shared-board text kept in the agent's config.yaml (agent_configs)."""
    return "\n\n".join(text for text in (library_brief(member, index=False), vault_brief(member), log_brief(member),
                                         board_brief(member)) if text)


def _owner_system_prompt(member):
    """What the owner wrote in the agent's own `agent.system_prompt`, without the managed block.

    Dashboard turns set HERMES_EPHEMERAL_SYSTEM_PROMPT, which Hermes uses INSTEAD of that setting, so the
    owner's text is carried over here; the managed block is left out because the per-turn note replaces it."""
    try:
        import agent_configs
        import yaml
        config = yaml.safe_load((Path(member["home"]) / "config.yaml").read_text(encoding="utf-8")) or {}
        text = (config.get("agent") or {}).get("system_prompt") or ""
        return agent_configs.owner_prompt(text) if isinstance(text, str) else ""
    except Exception:
        return ""


def sync_agent_configs():
    """Repair every crew config (app paths, the Composio lock hook, the managed prompt). Never raises."""
    try:
        import agent_configs
        runtime = os.environ.get("MPA_RUNTIME_ROOT") if os.environ.get("MPA_RUNTIME") == "packaged" else None
        changed = agent_configs.sync(list(CREW), managed_prompt, HERMES_HOME, runtime, data_dir=DATA_DIR)
        if changed:
            print("agent configs updated: " + ", ".join(changed), flush=True)
        return changed
    except Exception as exc:
        print(f"agent configs not updated: {exc}", flush=True)
        return []


def _with_library(member, instruction=None):
    """`instruction` followed by the agent's Library and knowledge-base notes; the notes alone without one."""
    parts = [text for text in (_owner_system_prompt(member), instruction) if text]
    for brief in (library_brief, vault_brief, log_brief):
        try:
            text = brief(member)
        except Exception:
            continue
        if text:
            parts.append(text)
    return "\n\n".join(parts) or instruction


# --------------------------------------------------------------------------
# Uploads — receiving the prebuilt design file through the browser
# --------------------------------------------------------------------------


def safe_upload_name(raw):
    """Validate an uploaded filename. Returns (name, None) or (None, reason).

    Path traversal is blocked outright: any name containing a separator or a
    ".." segment is rejected rather than sanitised, so there is no clever
    normalisation to outsmart. The result is always a bare filename that lands
    directly in the project folder.
    """
    name = (raw or "").strip()
    if not name:
        return None, "missing filename"
    if "/" in name or "\\" in name or ".." in name:
        return None, "illegal filename (path traversal blocked)"
    if name.startswith("."):
        return None, "illegal filename (hidden file)"
    # Belt and braces: after all that, the basename must still equal the name.
    if os.path.basename(name) != name:
        return None, "illegal filename"
    extension = os.path.splitext(name)[1].lower()
    if extension not in ALLOWED_UPLOAD_EXTS:
        return None, (
            f"type {extension or '(none)'} not allowed; "
            f"accepted: {', '.join(sorted(ALLOWED_UPLOAD_EXTS))}"
        )
    return name, None


def decode_data_url(data_url):
    """Decode a base64 data-URL into bytes. Returns (bytes, None) or (None, reason)."""
    if not isinstance(data_url, str) or not data_url.startswith("data:"):
        return None, "data must be a data-URL"
    header, _, payload = data_url.partition(",")
    if not payload:
        return None, "malformed data-URL (no payload)"
    if ";base64" not in header:
        return None, "data-URL must be base64-encoded"
    import base64
    try:
        return base64.b64decode(payload, validate=False), None
    except (ValueError, TypeError) as exc:
        return None, f"base64 decode failed: {exc}"


UPLOAD_PAGE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Mission Control · Upload</title>
<style>
  :root {
    --bg: #090C14; --panel: #101724; --line: #1E2A3E; --line2: #2A3A54;
    --ink: #E6EDF7; --dim: #8296B4; --accent: #4DA3FF; --ok: #35D07F;
    --bad: #FF6B6B; --warn: #FFC53D;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; background: var(--bg); color: var(--ink);
    font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    display: flex; justify-content: center; padding: 40px 20px;
  }
  .wrap { width: 100%; max-width: 720px; }
  h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: .3px; font-weight: 650; }
  .sub { margin: 0 0 26px; color: var(--dim); font-size: 14px; }
  .sub code { color: var(--accent); background: #16203200; }

  #drop {
    border: 2px dashed var(--line2); border-radius: 14px; background: var(--panel);
    padding: 46px 24px; text-align: center; cursor: pointer;
    transition: border-color .15s, background .15s, transform .1s;
  }
  #drop:hover { border-color: var(--accent); }
  #drop.over {
    border-color: var(--accent); background: #13203400;
    background-color: #132034; transform: scale(1.01);
  }
  #drop .icon { font-size: 34px; line-height: 1; margin-bottom: 12px; opacity: .9; }
  #drop .big { font-size: 16px; font-weight: 600; }
  #drop .small { color: var(--dim); font-size: 13px; margin-top: 6px; }
  input[type=file] { display: none; }

  .card {
    margin-top: 22px; background: var(--panel); border: 1px solid var(--line);
    border-radius: 12px; padding: 16px 18px;
  }
  .card h2 {
    margin: 0 0 12px; font-size: 12px; font-weight: 650; letter-spacing: .12em;
    text-transform: uppercase; color: var(--dim);
  }

  .check { display: flex; align-items: center; gap: 10px; font-size: 14px; }
  .check .box {
    width: 20px; height: 20px; flex: 0 0 20px; border-radius: 5px;
    border: 1.5px solid var(--line2); display: grid; place-items: center;
    font-size: 13px; color: transparent; transition: all .2s;
  }
  .check.done .box { background: var(--ok); border-color: var(--ok); color: #06210F; }
  .check .fname { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
  .check.done .fname { color: var(--ok); }

  #banner {
    display: none; margin-top: 18px; padding: 14px 16px; border-radius: 11px;
    background: rgba(53,208,127,.11); border: 1px solid rgba(53,208,127,.45);
    color: var(--ok); font-weight: 600; font-size: 14px;
  }
  #banner.show { display: block; }

  .row {
    display: flex; align-items: center; gap: 12px; padding: 10px 0;
    border-top: 1px solid var(--line); font-size: 13px;
  }
  .row:first-of-type { border-top: 0; }
  .row .nm {
    flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .row .sz { color: var(--dim); font-variant-numeric: tabular-nums; flex: 0 0 auto; }
  .row .st { flex: 0 0 auto; font-weight: 600; }
  .st.pending { color: var(--dim); }
  .st.going { color: var(--warn); }
  .st.ok { color: var(--ok); }
  .st.bad { color: var(--bad); }
  .row .why {
    flex-basis: 100%; color: var(--bad); font-size: 12px; padding-left: 2px;
  }
  #files { display: none; }
  #files.show { display: block; }
  .foot { margin-top: 24px; color: var(--dim); font-size: 12.5px; text-align: center; }
</style>
</head>
<body>
<div class="wrap">
  <h1>Mission Control · Upload</h1>
  <p class="sub">Drop the design file here. It saves straight into the project folder
     on <code>__HOST__</code> — this page is local-only, reached through your SSH tunnel.</p>

  <div id="drop" tabindex="0" role="button" aria-label="Choose or drop files">
    <div class="icon">&#8681;</div>
    <div class="big">Drag &amp; drop files here</div>
    <div class="small">or click to choose &middot; .html, .png, .jpg, .jpeg, .webp, .svg &middot; multiple files welcome</div>
  </div>
  <input type="file" id="picker" multiple accept=".html,.png,.jpg,.jpeg,.webp,.svg" />

  <div class="card">
    <h2>Expected file</h2>
    <div class="check" id="chk">
      <div class="box">&#10003;</div>
      <div class="fname">__EXPECTED__</div>
    </div>
    <div id="banner">Template received — return to DEV's topic and continue.</div>
  </div>

  <div class="card" id="files">
    <h2>Transfers</h2>
    <div id="rows"></div>
  </div>

  <p class="foot">Other filenames upload fine — the checklist is guidance, not a gate.
     Re-uploading a file simply overwrites it.</p>
</div>

<script>
(function () {
  var EXPECTED = "__EXPECTED__";
  var drop = document.getElementById('drop');
  var picker = document.getElementById('picker');
  var rows = document.getElementById('rows');
  var filesCard = document.getElementById('files');
  var chk = document.getElementById('chk');
  var banner = document.getElementById('banner');

  function humanSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }

  // --- drag & drop, with a dragover highlight -----------------------------
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault(); e.stopPropagation(); drop.classList.add('over');
    });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) {
      e.preventDefault(); e.stopPropagation();
      if (ev === 'dragleave' && drop.contains(e.relatedTarget)) return;
      drop.classList.remove('over');
    });
  });
  drop.addEventListener('drop', function (e) {
    if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });
  // The whole page swallows stray drops so the browser never navigates away.
  ['dragover', 'drop'].forEach(function (ev) {
    window.addEventListener(ev, function (e) { e.preventDefault(); });
  });

  drop.addEventListener('click', function () { picker.click(); });
  drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); }
  });
  picker.addEventListener('change', function () {
    if (picker.files.length) handleFiles(picker.files);
    picker.value = '';
  });

  // --- one row per file ---------------------------------------------------
  function addRow(file) {
    filesCard.classList.add('show');
    var row = document.createElement('div');
    row.className = 'row';
    var nm = document.createElement('div'); nm.className = 'nm';
    nm.textContent = file.name;                       // textContent, never innerHTML
    var sz = document.createElement('div'); sz.className = 'sz';
    sz.textContent = humanSize(file.size);
    var st = document.createElement('div'); st.className = 'st pending';
    st.textContent = 'queued';
    var why = document.createElement('div'); why.className = 'why';
    row.appendChild(nm); row.appendChild(sz); row.appendChild(st); row.appendChild(why);
    rows.insertBefore(row, rows.firstChild);
    return { st: st, why: why };
  }

  function readAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('could not read the file')); };
      fr.readAsDataURL(file);                          // -> "data:...;base64,...."
    });
  }

  async function sendOne(file, ui) {
    ui.st.className = 'st going';
    ui.st.textContent = 'reading…';
    var dataUrl = await readAsDataURL(file);
    ui.st.textContent = 'uploading…';
    var res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: file.name, data: dataUrl })
    });
    var body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok || !body || !body.ok) {
      throw new Error((body && body.error) || ('HTTP ' + res.status));
    }
    return body;
  }

  // Files go up ONE AT A TIME, in order.
  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList);
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      var ui = addRow(file);
      try {
        var body = await sendOne(file, ui);
        ui.st.className = 'st ok';
        ui.st.textContent = '\\u2713 saved';
        if (body.filename === EXPECTED) markArrived();
      } catch (err) {
        ui.st.className = 'st bad';
        ui.st.textContent = '\\u2717 failed';
        ui.why.textContent = err && err.message ? err.message : String(err);
      }
    }
  }

  function markArrived() {
    chk.classList.add('done');
    banner.classList.add('show');
  }

  // If the template landed on an earlier visit, show it already ticked.
  fetch('/api/uploads').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.files && d.files.indexOf(EXPECTED) !== -1) markArrived();
  }).catch(function () { /* the checklist is guidance; ignore probe failures */ });
})();
</script>
</body>
</html>
"""


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "ScylaxMissionControl/1.0"
    protocol_version = "HTTP/1.1"       # keep-alive; Content-Length always set

    # --- the token gate (see GATE_ON above) --------------------------------
    def _authed(self) -> bool:
        """Loopback, else ANY presented credential that matches: ?k=, header, bearer, cookie.

        Every candidate is tried, not the first one found: a browser that still carries the
        cookie from an earlier install (a re-created container has a new token) must not have
        that stale cookie shadow the fresh ?k= in the address bar - which is exactly how the
        first hands-on test ended at a 401.
        """
        if self.client_address[0] in ("127.0.0.1", "::1"):
            return True
        import staging_login
        if staging_login.enabled():
            machine = (self.headers.get('X-Auth-Token') or '').strip()
            if _tokens_equal(machine, TOKEN):
                return True
            try:
                return bool(staging_login.service(str(DATA_DIR)).user(
                    staging_login.cookie(self.headers, staging_login.SESSION_COOKIE)))
            except Exception:
                return False
        cands = []
        cands.append((urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("k") or [""])[0])
        cands.append((self.headers.get("X-Auth-Token") or "").strip())
        auth = (self.headers.get("Authorization") or "").strip()
        if auth.lower().startswith("bearer "):
            cands.append(auth[7:].strip())
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "jmc_auth":
                cands.append(v.strip())
        return any(_tokens_equal(c, TOKEN) for c in cands)

    def _gate(self) -> bool:
        """True when the request may proceed. Otherwise it has been answered already."""
        import staging_login
        if staging_login.enabled():
            if self.command not in ('GET', 'HEAD', 'OPTIONS') and self.headers.get('Origin') not in (None, staging_login.ORIGIN):
                self.close_connection = True
                self._send(403, {'error': 'Cross-origin requests are not allowed'})
                return False
            if self._authed():
                return True
            if self.command == 'GET' and 'text/html' in self.headers.get('Accept', '') and not self.path.startswith('/api/'):
                staging_login.redirect(self, '/login')
            else:
                self.close_connection = True
                self._send(401, {'error': 'Sign in to continue', 'loginUrl': '/login'})
            return False
        if self._authed():
            parts = urllib.parse.urlsplit(self.path)
            q = urllib.parse.parse_qs(parts.query)
            if "k" in q and self.command == "GET":
                # arrived with ?k=: set the cookie and bounce to the clean URL so the token
                # stops travelling in the address bar, the history and any Referer
                rest = urllib.parse.urlencode({k: v[0] for k, v in q.items() if k != "k"})
                self.send_response(302)
                self.send_header("Location", (parts.path or "/") + ("?" + rest if rest else ""))
                self.send_header("Set-Cookie",
                                 "jmc_auth=%s; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax" % TOKEN)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return False
            return True
        body = b"unauthorized - open this dashboard once as  <url>/?k=<token>  (the token is in .jmc-token next to server.py)\n"
        self.send_response(401)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        return False

    def _send(self, status, payload, content_type="application/json"):
        body = (
            json.dumps(payload, indent=2, default=str).encode("utf-8")
            if content_type == "application/json"
            else payload.encode("utf-8")
        )
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        # /api/ data is live; a cached reading would be a lie.
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_avatar(self, path):
        subject = avatars.subject_from_image(path)
        target = avatars.file_for(DATA_DIR, subject) if subject else None
        if not target or not target.is_file():
            self._send(404, {"error": "not found"})
            return
        image = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Content-Length", str(len(image)))
        self.send_header("X-Content-Type-Options", "nosniff")
        # A versioned address never changes meaning, because a new picture gets a new version.
        versioned = "v=" in self.path.partition("?")[2]
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if versioned else "no-store")
        self.end_headers()
        self.wfile.write(image)

    def _change_avatar(self, path):
        """POST stores a picture and DELETE goes back to the built-in one. See avatars.py."""
        subject = avatars.subject_from_api(path)
        maybe_refresh_crew()
        if not subject or (subject != avatars.OWNER and not member_by_key(avatars.agent_key(subject))):
            self._send(404, {"error": "There is no such profile."})
            return
        if self.command == "DELETE":
            avatars.remove(DATA_DIR, subject)
            self._send(200, {"ok": True, "url": None})
            return
        body, problem = self._read_body()
        if problem:
            self._send(400, {"error": problem})
            return
        try:
            self._send(200, {"ok": True, "url": avatars.save(DATA_DIR, subject, body)})
        except ValueError as exc:
            self._send(400, {"error": str(exc)})

    def _send_static(self, rel, roots):
        """Serve a file from one of a few fixed folders under the project (Spatial mode's scripts and
        its self-hosted MediaPipe bundle). `rel` comes from the URL, so it is resolved and then
        required to sit INSIDE one of `roots`: a "..", a symlink or an absolute path leads nowhere."""
        if "\x00" in rel or rel.startswith("/") or "\\" in rel:
            self._send(400, {"error": "illegal path"})
            return
        target = (PROJECT_DIR / rel).resolve()
        base = PROJECT_DIR.resolve()
        root = next((r for r in roots if (base / r) in target.parents), None)
        if root is None or not target.is_file():
            self._send(404, {"error": f"{rel} not found", "version": VERSION})
            return
        try:
            payload = target.read_bytes()
            stat = target.stat()
        except OSError:
            self._send(404, {"error": f"{rel} not found", "version": VERSION})
            return
        heavy = root == "lib/mediapipe"        # a 13 MB wasm should not re-download on every visit
        etag = '"%x-%x"' % (stat.st_size, int(stat.st_mtime))
        if heavy and self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream"))
        self.send_header("Content-Length", str(len(payload)))
        if heavy:
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "public, max-age=86400")
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def _send_file(self, filename):
        """Serve a file from the project folder with the right cache policy.

        Markup, script, style and markdown are `no-store` so an edit always
        shows up on reload. Images get an ETag plus a short max-age, and a
        matching If-None-Match returns 304 so a portrait is not re-downloaded
        on every render.
        """
        path = PROJECT_DIR / filename
        extension = path.suffix.lower()
        if extension == ".mp4":
            self._send_video(path)
            return
        try:
            payload = path.read_bytes()
        except OSError:
            self._send(404, {"error": f"{filename} not found", "version": VERSION})
            return

        if filename == 'index.html':
            import staging_login
            if staging_login.enabled():
                payload = payload.replace(b'<!-- staging-account -->',
                    b'<form method="post" action="/logout"><button type="submit" class="nav-tools-item">Sign out</button></form>')
        content_type = CONTENT_TYPES.get(extension, "application/octet-stream")
        is_image = extension in IMAGE_EXTS

        headers = []
        if is_image:
            import hashlib
            etag = '"' + hashlib.sha256(payload).hexdigest()[:32] + '"'
            if self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", f"max-age={IMAGE_MAX_AGE}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            headers.append(("ETag", etag))
            headers.append(("Cache-Control", f"max-age={IMAGE_MAX_AGE}"))
        else:
            headers.append(("Cache-Control", "no-store"))

        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        for key, value in headers:
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(payload)

    def _send_video(self, path):
        """Serve a video with byte ranges. WebKit, which the desktop app runs on, will not play a
        video from a server that cannot answer a Range request with 206, however small the file."""
        try:
            size = path.stat().st_size
        except OSError:
            self._send(404, {"error": f"{path.name} not found", "version": VERSION})
            return
        start, end, status = 0, size - 1, 200
        wanted = (self.headers.get("Range") or "").strip()
        if wanted:
            import re as _re
            found = _re.fullmatch(r"bytes=(\d*)-(\d*)", wanted)
            if not found or not (found.group(1) or found.group(2)):
                status = 416
            elif found.group(1):
                start = int(found.group(1))
                end = min(int(found.group(2)), size - 1) if found.group(2) else size - 1
                status = 206 if start <= end and start < size else 416
            else:
                start, status = max(0, size - int(found.group(2))), 206
        if status == 416:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", CONTENT_TYPES[".mp4"])
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with open(path, "rb") as handle:
                handle.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = handle.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass   # the player stopped asking, which it does on every seek and when it has enough

    def _serve_events(self):
        """Server-Sent Events: push the /api/state snapshot every few seconds.

        The page fetches /api/state exactly once on load and then hands over to
        this stream, so without it the dashboard freezes on its first snapshot
        while the browser silently reconnects to a 404 forever.

        This handler NEVER RETURNS while the browser is connected. That is only
        safe because the server is a ThreadingHTTPServer with daemon threads —
        on the default single-threaded HTTPServer the first open tab would block
        every other request for as long as it stayed open, and the dashboard
        would look perfectly healthy in one browser and completely dead in
        every other one.
        """
        self.close_connection = True        # streamed body; do not reuse
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        # Tells any proxy in between not to buffer the stream into silence.
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        try:
            # Reconnect delay, sent once. The browser honours this after a drop.
            self.wfile.write(b"retry: 5000\n\n")
            self.wfile.flush()
            while True:
                # The SAME snapshot /api/state returns — one builder, so the
                # two routes can never disagree. Compact separators keep the
                # JSON on the single line an SSE `data:` field requires.
                payload = json.dumps(build_state(), separators=(",", ":"))
                self.wfile.write(b"event: state\ndata: " + payload.encode("utf-8") + b"\n\n")
                self.wfile.flush()
                time.sleep(SSE_INTERVAL)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            # The browser closed the tab. That is a client leaving, not a fault.
            return
        except OSError:
            return

    def _read_body(self):
        """Read the request body to the FULL Content-Length before replying.

        The design file is megabytes. `rfile.read(n)` can return a short read,
        and replying before the client has finished sending makes the browser
        report a failure for an upload that actually landed — the file is on
        disk and the page says "failed". So we loop until every declared byte
        has arrived, and only then respond.
        """
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None, "bad Content-Length"
        if length <= 0:
            return None, "empty body"
        if length > MAX_UPLOAD_BYTES:
            return None, f"body too large ({length} bytes, max {MAX_UPLOAD_BYTES})"

        chunks = []
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 1 << 20))
            if not chunk:
                return None, "connection closed before the body finished"
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks), None

    def _query(self):
        return urllib.parse.parse_qs(
            self.path.split("?", 1)[1] if "?" in self.path else ""
        )

    def _send_clip(self, path, engine, note=None, text=None):
        """Serve a cached greeting, naming the engine that actually spoke."""
        try:
            audio = path.read_bytes()
        except OSError as exc:
            self._send(500, {"error": str(exc)})
            return
        self.send_response(200)
        self.send_header(
            "Content-Type", "audio/mpeg" if path.suffix == ".mp3" else "audio/wav"
        )
        self.send_header("Content-Length", str(len(audio)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Voice-Engine", engine or "unknown")
        if text:
            self.send_header("X-Greeting-Text", text)
        if note:
            self.send_header("X-Voice-Note", note[:200].replace("\n", " "))
        self.end_headers()
        self.wfile.write(audio)

    def _send_plain(self, status, text):
        """Plain-text response. /api/chat/send answers this way, not JSON,
        because the page reads the body straight into the chat bubble."""
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _refused_as_foreign(self) -> bool:
        """Stops other web pages reaching this server, which has no login on loopback. A wrong Host is DNS
        rebinding, and a state-changing request from another origin is cross-site forgery. Sends the 403 itself."""
        host = (self.headers.get("Host") or "").lower()
        if not GATE_ON and host.rpartition(":")[0 if ":" in host else 2] not in ("127.0.0.1", "localhost", "[::1]"):
            self._send(403, {"error": "This address is not allowed."})
            return True
        origin = (self.headers.get("Origin") or "").lower()
        if self.command != "GET" and (self.headers.get("Sec-Fetch-Site") == "cross-site"
                                      or (origin and origin not in ("http://" + host, "https://" + host))):
            self._send(403, {"error": "Requests from other sites are not allowed."})
            return True
        return False

    def do_DELETE(self):
        if self._refused_as_foreign():
            return
        if GATE_ON and not self._gate():
            return
        if self._jobsmgr("DELETE"):
            return
        path = self.path.split('?', 1)[0].rstrip('/')
        if path.startswith('/api/avatars/'):
            self._change_avatar(path)
        elif path == '/api/integrations/wingman':
            import connections
            connections.handle(self, 'DELETE', path)
        else:
            self._send(404, {'error': 'Unknown connection route.'})

    def _jobsmgr(self, method):
        """True when the request belonged to Jobs Manager, which has then answered it."""
        import jobsmgr_bridge
        if not jobsmgr_bridge.owns(self.path):
            return False
        jobsmgr_bridge.handle(self, method, GATE_ON)
        return True

    def _jobsmgr_only(self, method):
        """PATCH and PUT exist only for the Jobs Manager API."""
        if self._refused_as_foreign():
            return
        if GATE_ON and not self._gate():
            return
        if not self._jobsmgr(method):
            self._send(404, {"error": "Unknown route."})

    def do_PATCH(self):
        self._jobsmgr_only("PATCH")

    def do_PUT(self):
        self._jobsmgr_only("PUT")

    def do_HEAD(self):
        self._jobsmgr_only("HEAD")

    def do_POST(self):
        if self.path == '/api/messages':
            import teams_ingress
            teams_ingress.handle(self)
            return
        # Pairing uses a single-use code; relay calls authenticate the device.
        # They cannot use the operator's dashboard token on the browser machine.
        path = self.path.split('?', 1)[0].rstrip('/')
        if path in ('/api/integrations/wingman/pair', '/api/integrations/wingman/device/result'):
            import wingman_relay
            wingman_relay.handle(self, 'POST', path)
            return
        if self._refused_as_foreign():
            return
        import staging_login
        if staging_login.handle(self, DATA_DIR):
            return
        if GATE_ON and not self._gate():
            return
        if self._jobsmgr("POST"):
            return
        try:
            self._do_POST()
        except Exception as exc:          # noqa: BLE001 - never drop a connection silently
            try:
                self._send(500, {"error": f"{type(exc).__name__}: {exc}"[:300]})
            except Exception:             # noqa: BLE001 - the socket is already gone
                pass
            print(f"do_POST failed: {type(exc).__name__}: {exc}", flush=True)

    def _do_POST(self):
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        if os.environ.get("JMC_PREVIEW") == "1":
            self._send(403, {"error": "Preview integrations are disabled"})
            return

        if path == "/api/deploy/trigger":
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._send(403, {"ok": False, "error": "Cross-origin deploy requests are not allowed"})
                return
            if os.environ.get("JMC_ALLOW_AZURE_DEPLOY") != "1":
                self._send(403, {"ok": False, "error": "Azure deploys are off in this local copy."})
                return
            res = trigger_azure_deploy()
            self._send(200 if res.get("ok") else 409, res)
            return

        if path == "/api/comms/refresh":
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._send(403, {"ok": False,
                                 "error": "Cross-origin refresh requests are not allowed"})
                return
            result = start_comms_refresh(force=True)
            # The Home refresh button also wants GitHub; it has its own throttle.
            result["github"] = start_github_refresh(force=True).get("state")
            self._send(202 if result.get("state") == "running" else
                       200 if result.get("ok") else 503, result)
            return

        if path == "/api/admin/sections":
            raw, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads((raw or b"{}").decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("body must be an object")
                sections = dashboard_sections.set_enabled(DATA_DIR, payload.get("id"), payload.get("enabled"))
            except ValueError as exc:
                self._send(400, {"ok": False, "error": str(exc)})
                return
            self._send(200, {"ok": True, "sections": sections})
            return

        if path in ("/api/crew/archive/archive", "/api/crew/archive/restore"):
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._send(403, {"ok": False, "error": "Cross-origin crew changes are not allowed"})
                return
            raw, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads((raw or b"{}").decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("body must be an object")
                import crew_archive
                with _CREW_ARCHIVE_LOCK:
                    if path.endswith("/archive"):
                        maybe_refresh_crew()
                        key = str(payload.get("key") or "")
                        member = member_by_key(key)
                        core = key in ARCHIVABLE_CORE
                        if key == "default":
                            raise ValueError("Atlas always stays active, so it cannot be archived")
                        if not member or not (member.get("specialist") or core):
                            raise ValueError("only specialist agents can be archived")
                        confirm = str(payload.get("confirm") or "").strip().casefold()
                        if confirm not in {key.casefold(), member["name"].strip().casefold()}:
                            self._send(400, {"ok": False, "error": "confirm the agent name before archiving"})
                            return
                        open_tasks = _open_tasks_for(key)
                        if open_tasks:
                            raise ValueError(f"{member['name']} has {open_tasks} open "
                                             f"task{'' if open_tasks == 1 else 's'} on the Work board. "
                                             "Reassign or finish them first.")
                        routes = _telegram_profile_topics(key)
                        group = telegram_group_id()

                        def delete_profile(profile):
                            completed = subprocess.run(
                                [HERMES_BIN, "profile", "delete", profile, "-y"],
                                capture_output=True, text=True, timeout=60, cwd=str(PROJECT_DIR),
                            )
                            if completed.returncode and (HERMES_HOME / "profiles" / profile).exists():
                                detail = (completed.stderr or completed.stdout or "profile could not be disabled").strip()
                                raise RuntimeError(detail[-300:])

                        import connections
                        grants = None
                        try:
                            _update_telegram_profile_topics(key, routes)
                            grants = connections.release_agent(key)
                            # A core agent's name can also be a profile of the original Hermes install, and
                            # `hermes profile delete` clears machine-wide aliases, so core agents skip it.
                            record = crew_archive.archive_profile(
                                HERMES_HOME, key, member["name"], member["code"], routes=routes,
                                delete_profile=None if core else delete_profile, core=core,
                                extra={"grants": grants, "telegram_group": group},
                            )
                        except Exception:
                            for undo in (lambda: _update_telegram_profile_topics(key, routes, restore=True, group=group),
                                         lambda: connections.regrant_agent(key, grants)):
                                try:
                                    undo()
                                except Exception:
                                    pass
                            raise
                        refresh_crew()
                        _restart_app_gateway()
                        self._send(200, {"ok": True, "agent": record})
                        return

                    archive_id = str(payload.get("id") or "")
                    record = crew_archive.restore_profile(HERMES_HOME, archive_id)
                    route_warning = ""
                    try:
                        _update_telegram_profile_topics(record["profile"], record.get("routes"), restore=True,
                                                        group=record.get("telegram_group"))
                    except ValueError as exc:
                        route_warning = str(exc)
                    refresh_crew()
                    try:
                        import connections
                        connections.regrant_agent(record["profile"], record.get("grants"))
                    except (ValueError, OSError) as exc:
                        route_warning = route_warning or f"its connections could not be restored: {exc}"
                    _restart_app_gateway()
                    # Its old topic may have been deleted in Telegram while it was archived: then
                    # make a fresh one, so the restored agent is reachable again.
                    telegram = None
                    old = [t for t, owner in (record.get("routes") or {}).items() if str(owner) == record["profile"]]
                    if old and not route_warning and _routes_mode() == "profile_routes":
                        if topic_alive(old[0]) is False:
                            restored = member_by_key(record["profile"])
                            telegram, error = create_telegram_topic(record["profile"],
                                                                    (restored or {}).get("name") or record["name"])
                            if error:
                                route_warning = f"its old Telegram topic was deleted and a new one could not be made: {error}"
                    self._send(200, {"ok": True, "agent": record, "route_warning": route_warning,
                                     "telegram": telegram})
                    return
            except (ValueError, OSError, RuntimeError, subprocess.TimeoutExpired) as exc:
                self._send(400, {"ok": False, "error": str(exc)[:300]})
                return

        if path == "/api/connections" or path.startswith("/api/connections/") or path in ("/api/integrations/wingman/connect", "/api/integrations/wingman/access"):
            import connections
            connections.handle(self, "POST", path)
            return

        if path.startswith(("/api/resources/", "/api/files/", "/api/skills")):
            import resources
            resources.handle(self, "POST", path)
            return

        if path.startswith("/api/voice") or (path == "/api/transcribe" or path.startswith("/api/terminal")):
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if self.headers.get("Sec-Fetch-Site") == "cross-site" or (origin and origin not in ("http://" + host, "https://" + host)):
                self._send(403, {"error": "Cross-origin voice changes are not allowed"})
                return

        if path.startswith("/api/terminal/"):
            import terminal_bridge
            terminal_bridge.handle(self, "POST", path)
            return

        if path == "/api/development":
            import development, work_board
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if self.headers.get("Sec-Fetch-Site") == "cross-site" or (origin and origin not in ("http://" + host, "https://" + host)):
                self._send(403, {"error": "Cross-origin development changes are not allowed"})
                return
            raw, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            try:
                payload = json.loads((raw or b"{}").decode("utf-8"))
                result = development.execute(payload, HERMES_BIN, lambda card: work_board.detail(HERMES_BIN, card),
                                             lambda card, body: work_board.mutate(HERMES_BIN, {'action': 'comment', 'id': card, 'body': body}))
                self._send(200, result)
            except (development.DevelopmentError, ValueError, OSError) as exc:
                self._send(400, {"error": str(exc)[:400]})
            return

        if path == "/api/work":
            import work_board
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._send(403, {"error": "Cross-origin work changes are not allowed"})
                return
            raw, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            try:
                payload = json.loads((raw or b"{}").decode("utf-8"))
                board = (self._query().get("board") or [payload.get("board", "default")])[0]
                self._send(200, work_board.mutate(HERMES_BIN, payload, board=board))
            except (ValueError, UnicodeDecodeError) as exc:
                self._send(400, {"error": str(exc)})
            return

        if path == "/api/chat/send":
            self._handle_chat_send()
            return

        if path == "/api/chat/stream":
            self._handle_chat_stream()
            return

        if path == '/api/chat/voice-approval':
            origin = self.headers.get('Origin')
            if self.headers.get('Sec-Fetch-Site') == 'cross-site' or (origin and origin not in
                    ('http://' + self.headers.get('Host', ''), 'https://' + self.headers.get('Host', ''))):
                self._send(403, {'error': 'Cross-origin approvals are not allowed'})
                return
            raw, problem = self._read_body()
            try:
                body = json.loads(raw) if not problem else {}
                choice, token = body.get('choice'), body.get('token')
            except (ValueError, AttributeError):
                choice, token = None, None
            if choice not in ('once', 'deny') or not isinstance(token, str):
                self._send(400, {'error': 'Choose allow once or deny'})
                return
            with _voice_approval_lock:
                pending = _voice_approvals.pop(token, None)
            if not pending or time.monotonic() - pending[3] > 900 or not pending[1]:
                self._send(410, {'error': 'This approval is no longer pending'})
                return
            member, run_id, request_id, _ = pending
            payload = {'choice': choice}
            if request_id:
                payload['request_id'] = request_id
            request = urllib.request.Request(_voice_api_url(member,
                '/v1/runs/' + urllib.parse.quote(str(run_id), safe='') + '/approval'),
                data=json.dumps(payload).encode(), headers={'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + _voice_api_key(member)}, method='POST')
            import voice_runtime
            try:
                with (_voice_api_opener() or urllib.request.urlopen)(request, timeout=20) as response:
                    response.read()
            except (OSError, urllib.error.URLError, voice_runtime.Unavailable):
                self._send(502, {'error': 'Hermes could not resolve the approval'})
                return
            self._send(200, {'ok': True})
            return

        if path == "/api/jev" or path.startswith("/api/jev/"):
            self._handle_jev("POST", path)
            return

        if path == "/api/motion":
            raw, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            try:
                payload = json.loads((raw or b"{}").decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"error": "body must be JSON"})
                return
            state = payload.get("state")
            if not isinstance(state, dict):
                self._send(400, {"error": "state must be an object"})
                return
            self._send(200, {"saved": True, "state": write_motion_config(state)})
            return

        if path == "/api/composio/install":
            if COMPOSIO_BIN_PATH.exists():
                self._send(200, {"ok": True, "already": True})
                return
            if not _COMPOSIO_INSTALLING["running"]:
                threading.Thread(target=composio_install_cli, daemon=True).start()
            self._send(200, {"ok": True, "started": True})
            return

        if path == "/api/composio/link":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"ok": False, "error": "body must be JSON"})
                return
            what = str((payload or {}).get("what") or "").strip()
            if what not in ("login", "gmail", "googlecalendar"):
                self._send(400, {"ok": False, "error": "what must be login, gmail or googlecalendar"})
                return
            url, err = composio_link_url(what)
            self._send(200, {"ok": bool(url), "url": url, "error": err})
            return

        if path == "/api/voice/elevenlabs-key":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"ok": False, "error": "body must be JSON"})
                return
            ok, detail = save_el_key((payload or {}).get("key"), (payload or {}).get("store"))
            # The key itself is never echoed back - only whether one is now present.
            print(f"elevenlabs key {'saved' if ok else 'rejected'}: {detail}", flush=True)
            self._send(200, {"ok": ok,
                             "detail": detail,
                             "engine_installed": voice_installed(),
                             "el_key_present": bool(read_el_key())})
            return

        if path == "/api/voice/config":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"error": "invalid JSON"})
                return

            stored = load_voice_config()
            if "scenario" in (payload or {}):
                try:
                    scenario = int(payload["scenario"])
                except (TypeError, ValueError):
                    self._send(400, {"error": "scenario must be 1, 2 or 3"})
                    return
                if scenario not in (1, 2, 3, 4):
                    self._send(400, {"error": "scenario must be 1, 2, 3 or 4"})
                    return
                # Never let a scenario be selected that will fail on the first
                # press of the talk button.
                if scenario in (2, 3) and not read_el_key():
                    self._send(200, {"error": "this scenario needs an ElevenLabs key on the server"})
                    return
                if scenario == 4 and not _google_tts_key():
                    self._send(200, {"error": "Google TTS needs GOOGLE_TTS_API_KEY on the server"})
                    return
                stored["scenario"] = scenario
                if "input_mode" not in payload:
                    stored["input_mode"] = "studio" if scenario == 3 else "browser"
            if payload.get("el_voice"):
                stored["el_voice"] = str(payload["el_voice"])
            if "local_engine" in payload:
                if payload["local_engine"] not in ("kokoro", "piper"):
                    self._send(400, {"error": "Local engine must be kokoro or piper"})
                    return
                stored["local_engine"] = payload["local_engine"]
                _VOICE_UP_CACHE.update({"at": 0, "up": None})
            if "speed" in payload:
                try:
                    speed = float(payload["speed"])
                except (TypeError, ValueError):
                    self._send(400, {"error": "speed must be a number"})
                    return
                if not 0.5 <= speed <= 2.0:
                    self._send(400, {"error": "speed must be between 0.5 and 2.0"})
                    return
                stored["speed"] = speed
            if "auto_greet" in payload:
                if not isinstance(payload["auto_greet"], bool):
                    self._send(400, {"error": "auto_greet must be boolean"})
                    return
                stored["auto_greet"] = payload["auto_greet"]
            if "always_listen" in payload:
                if not isinstance(payload["always_listen"], bool):
                    self._send(400, {"error": "always_listen must be boolean"})
                    return
                stored["always_listen"] = payload["always_listen"]
            if "input_mode" in payload:
                input_mode = payload["input_mode"]
                if input_mode not in ("browser", "studio", "google"):
                    self._send(400, {"error": "Choose browser, studio, or google speech input"})
                    return
                if input_mode == "studio" and not read_el_key():
                    self._send(409, {"error": "ElevenLabs speech input needs a server key"})
                    return
                if input_mode == "google" and not __import__("voice_input").google_stt_ready():
                    self._send(409, {"error": "Google speech input needs application credentials and GOOGLE_CLOUD_PROJECT"})
                    return
                stored["input_mode"] = input_mode
            if "interaction_mode" in payload:
                if payload["interaction_mode"] not in ("manual", "hands_free"):
                    self._send(400, {"error": "interaction_mode must be manual or hands_free"})
                    return
                stored["interaction_mode"] = payload["interaction_mode"]
            if "cast" in payload:
                cast = payload["cast"]
                if not isinstance(cast, dict) or any(k not in KEY_TO_NAME or not isinstance(v, dict) for k, v in cast.items()):
                    self._send(400, {"error": "cast must map agent keys to voice maps"})
                    return
                allowed_engines = {"kokoro", "elevenlabs", "google"}
                if any(engine not in allowed_engines or not isinstance(voice, str) or len(voice) > 160 for entry in cast.values() for engine, voice in entry.items()):
                    self._send(400, {"error": "invalid cast voice"})
                    return
                stored["cast"] = {key: {**stored.get("cast", {}).get(key, {}), **cast.get(key, {})} for key in set(stored.get("cast", {})) | set(cast)}

            try:
                save_voice_config(stored)
            except OSError as exc:
                self._send(200, {"error": f"could not save the choice: {exc}"})
                return
            # The engine (or voice) just changed, so refresh the cached clips
            # in the background. A greeting in yesterday's voice is exactly the
            # small wrongness that makes the whole thing feel untrustworthy.
            threading.Thread(target=pregenerate_greetings, daemon=True).start()
            self._send(200, voice_config_payload())
            return

        if path == "/api/voice/timing":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            try:
                record = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"error": "invalid JSON"})
                return
            import voice_runtime
            try:
                voice_runtime.append_timing(DATA_DIR / "voice-timings.jsonl", record)
            except OSError:
                self._send(500, {"error": "could not save the timing"})
                return
            self._send(200, {"ok": True})
            return

        if path == "/api/voice":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"error": "invalid JSON"})
                return
            text = str((payload or {}).get("text") or "").strip()
            if not text:
                self._send(400, {"error": "no text"})
                return
            # "09:30" is read out as digits by whichever engine is speaking.
            text = say_names(say_numbers(text))
            try:
                speed = float((payload or {}).get("speed") or 1.0)
            except (TypeError, ValueError):
                speed = 1.0

            audio, ctype, engine, note = speak(
                text,
                str((payload or {}).get("agent") or "default"),
                str((payload or {}).get("voice") or "").strip(),
                speed,
            )
            if not audio:
                self._send(502, {"error": note or "no engine could speak"})
                return

            self.send_response(200)
            self.send_header("Content-Type", ctype or "audio/wav")
            self.send_header("Content-Length", str(len(audio)))
            self.send_header("Cache-Control", "no-store")
            # Which engine ACTUALLY spoke — not which one was configured.
            self.send_header("X-Voice-Engine", engine)
            if note:
                self.send_header("X-Voice-Fallback-Reason", note[:200].replace("\n", " "))
            self.end_headers()
            self.wfile.write(audio)
            print(f"voice: {engine} {len(audio)}B" + (f" ({note})" if note else ""), flush=True)
            return

        if path == "/api/transcribe":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"error": problem})
                return
            if not body:
                self._send(400, {"error": "no audio"})
                return
            if load_voice_config().get("input_mode") == "google":
                import voice_input
                if len(body) > 7 * 1024 * 1024:
                    self._send(413, {"error": "Google recordings must be under 7 MB"})
                    return
                if not voice_input.google_stt_ready():
                    self._send(503, {"error": "Google speech input is not configured"})
                    return
                try:
                    self._send(200, {"text": voice_input._google_stt_request(body)})
                except Exception as exc:
                    self._send(502, {"error": "Google speech input failed (" + type(exc).__name__ + ")"})
                return
            key = read_el_key()
            if not key:
                self._send(200, {"error": "no ElevenLabs key on the server"})
                return
            text, error = el_transcribe(body, self.headers.get("Content-Type", ""), key)
            if error:
                self._send(200, {"error": error})
                return
            print(f"transcribe: {len(body)}B -> {len(text or '')} chars", flush=True)
            self._send(200, {"text": text or ""})
            return

        if path == "/api/crew/telegram-topic":
            # Give an existing specialist (one made before this option, or without it) a topic.
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._send(403, {"ok": False, "error": "Cross-origin changes are not allowed"})
                return
            body, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8") or "{}")
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"ok": False, "error": "invalid JSON"})
                return
            key = str((payload or {}).get("key") or "") if isinstance(payload, dict) else ""
            maybe_refresh_crew()
            member = member_by_key(key)
            if not member or not member.get("specialist"):
                self._send(400, {"ok": False, "error": "only specialist agents get a topic here"})
                return
            current = next(iter(_telegram_profile_topics(key)), None)
            if current and topic_alive(current) is not False:
                self._send(409, {"ok": False, "error": f"{member['name']} already has a Telegram topic"})
                return
            topic, error = create_telegram_topic(key, member["name"])
            if error:
                self._send(400, {"ok": False, "error": error})
                return
            self._send(200, {"ok": True, "key": key, "name": member["name"], "telegram": topic})
            return

        if path.startswith("/api/avatars/"):
            self._change_avatar(path)
            return

        if path == "/api/crew/create":
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._send(403, {"ok": False, "error": "Cross-origin changes are not allowed"})
                return
            body, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8") or "{}")
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"ok": False, "error": "invalid JSON"})
                return
            code, out = create_specialist(payload if isinstance(payload, dict) else {})
            self._send(code, out)
            return

        if path == "/api/models/set":
            body, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"ok": False, "error": "invalid JSON"})
                return
            member = member_by_key((payload or {}).get("agent"))
            if member is None:
                self._send(404, {"ok": False, "error": "unknown agent"})
                return
            ok, error = set_agent_model(
                member,
                str((payload or {}).get("provider") or "").strip(),
                str((payload or {}).get("model") or "").strip(),
            )
            self._send(200 if ok else 400,
                       {"ok": True} if ok else {"ok": False, "error": error})
            return

        if path == "/api/cron/action":
            self._read_body()          # drain; the parameters are in the query
            query = self._query()
            ok, error = run_cron_action(
                (query.get("action") or [""])[0], (query.get("id") or [""])[0]
            )
            self._send(200 if ok else 400,
                       {"ok": True} if ok else {"ok": False, "error": error})
            return

        if path == "/api/content/save":
            # File a note on the owner's own shelf (Spatial mode's Archive composer).
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            if (self.headers.get("Sec-Fetch-Site") == "cross-site"
                    or (origin and origin not in ("http://" + host, "https://" + host))):
                self._read_body()
                self._send(403, {"ok": False, "error": "Cross-origin changes are not allowed"})
                return
            body, problem = self._read_body()
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"ok": False, "error": "invalid JSON"})
                return
            title = str((payload or {}).get("title") or "").strip()[:200]
            text = str((payload or {}).get("text") or "").strip()
            if not title or not text:
                self._send(400, {"ok": False, "error": "a title and some text"})
                return
            if len(text) > 200_000:
                self._send(413, {"ok": False, "error": "that note is too long to file"})
                return
            shelf = CONTENT_DIR / OWNER_SHELF
            slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60] or "note"
            stem = time.strftime("%Y-%m-%d") + "_" + slug
            try:
                shelf.mkdir(parents=True, exist_ok=True)
                target, count = shelf / (stem + ".md"), 1
                while target.exists():
                    count += 1
                    target = shelf / f"{stem}-{count}.md"
                target.write_text("# " + title + "\n\n" + text + "\n", encoding="utf-8")
            except OSError as exc:
                self._send(500, {"ok": False, "error": "could not file that (" + type(exc).__name__ + ")"})
                return
            print(f"document filed: {OWNER_SHELF}/{target.name}", flush=True)
            self._send(200, {"ok": True, "agent": OWNER_SHELF, "file": target.name,
                             "id": OWNER_SHELF + "::" + target.name})
            return

        if path == "/api/content/delete":
            self._read_body()
            query = self._query()
            key = (query.get("agent") or [""])[0]
            doc_path, problem = safe_doc_path(key, (query.get("file") or [""])[0])
            if problem:
                self._send(400, {"ok": False, "error": problem})
                return
            if not doc_path.exists():
                self._send(404, {"ok": False, "error": "not found"})
                return
            try:
                kept = soft_delete_doc(key, doc_path)
            except OSError as exc:
                self._send(500, {"ok": False, "error": str(exc)})
                return
            print(f"document deleted: {key}/{doc_path.name} -> {kept}", flush=True)
            self._send(200, {"ok": True, "kept": os.path.relpath(kept, PROJECT_DIR)})
            return

        if path != "/api/upload":
            # Still drain the body, or keep-alive desynchronises the next request.
            self._read_body()
            self._send(404, {"ok": False, "error": "not found"})
            return

        body, problem = self._read_body()
        if problem:
            self._send(400, {"ok": False, "error": problem})
            return

        try:
            payload = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            self._send(400, {"ok": False, "error": f"invalid JSON: {exc}"})
            return
        if not isinstance(payload, dict):
            self._send(400, {"ok": False, "error": "expected a JSON object"})
            return

        name, problem = safe_upload_name(payload.get("name"))
        if problem:
            self._send(400, {"ok": False, "error": problem})
            return

        blob, problem = decode_data_url(payload.get("data"))
        if problem:
            self._send(400, {"ok": False, "error": problem})
            return
        if len(blob) > MAX_UPLOAD_BYTES:
            self._send(413, {"ok": False, "error": "file too large"})
            return

        if os.environ.get("MPA_RUNTIME") == "packaged":
            self._send(403, {"ok": False, "error": "the packaged app's files cannot be replaced"})
            return
        destination = PROJECT_DIR / name
        try:
            # Write to a temporary file in the same directory, then rename, so
            # a half-written file can never be served as if it were complete.
            # A repeat upload of the same name simply overwrites.
            staging = destination.with_name(destination.name + ".part")
            with open(staging, "wb") as handle:
                handle.write(blob)
            os.replace(staging, destination)
        except OSError as exc:
            self._send(500, {"ok": False, "error": f"could not save: {exc}"})
            return

        size = destination.stat().st_size
        print(f"upload saved: {name} ({size} bytes)", flush=True)
        self._send(
            200,
            {
                "ok": True,
                "filename": name,
                "path": str(destination),
                "size": size,
            },
        )

    def _handle_jev(self, method, path):
        """Jev routing settings: GET /api/jev; POST /api/jev/{key,settings,discover,strong}."""
        import jev
        jev.set_roster(_jev_agents, _jev_current_conv)

        def resolve(key):
            member = member_by_key(key)
            return (member["key"], newest_session(member)[0]) if member else None
        jev.handle(self, method, path, resolve_agent=resolve)

    def _handle_chat_send(self):
        """Run a real turn with a real Hermes profile and return PLAIN TEXT.

        This is the ONE place the dashboard causes an agent to act, so it is
        only ever reached from an explicit send — nothing calls it on page
        load.
        """
        body, problem = self._read_body()
        if problem:
            self._send_plain(400, f"[{problem}]")
            return
        try:
            payload = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send_plain(400, "[invalid JSON]")
            return

        member = member_by_key((payload or {}).get("agent"))
        if member is None:
            self._send_plain(404, "[unknown agent]")
            return
        text = ((payload or {}).get("text") or "").strip()
        if not text:
            self._send_plain(400, "[empty message]")
            return

        print(f"chat send -> {member['name']}: {text[:80]}", flush=True)
        route = {}
        reply, error = run_agent_turn(member, text, route_out=route)

        # Log the turn the way an agent logs its own work, prefixed so a
        # dashboard turn is distinguishable from one the agent started itself.
        log_activity(
            member["name"],
            "Comms: " + text,
            "completed" if reply else "failed",
            route.get("name") or configured_model(member),
        )

        if error:
            self._send_plain(502, f"[{error}]")
            return
        self._send_plain(200, reply)

        # Answer the dashboard FIRST, then mirror - so the buyer never waits on Telegram.
        mirror_to_telegram(member, text, reply)

    def _handle_chat_stream(self):
        """Stream one voice turn; closing the browser connection stops its Hermes process."""
        body, problem = self._read_body()
        if problem:
            self._send(400, {"error": problem})
            return
        try:
            payload = json.loads(body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._send(400, {"error": "invalid JSON"})
            return
        member = member_by_key((payload or {}).get("agent")) if isinstance(payload, dict) else None
        text = str((payload or {}).get("text") or "").strip() if isinstance(payload, dict) else ""
        if member is None or not text:
            self._send(400, {"error": "choose an agent and enter a message"})
            return
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        events = stream_agent_turn(member, text)
        try:
            for kind, data in events:
                frame = f"event: {kind}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode("utf-8")
                self.wfile.write(frame)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            try:
                self.wfile.write(b'event: error\ndata: {"error":"The voice turn could not complete"}\n\n')
                self.wfile.flush()
            except OSError:
                pass
        finally:
            events.close()

    def do_GET(self):
        if self.path.split('?', 1)[0].rstrip('/') == '/api/integrations/wingman/device/next':
            import wingman_relay
            wingman_relay.handle(self, 'GET', '/api/integrations/wingman/device/next')
            return
        if self._refused_as_foreign():
            return
        import staging_login
        if staging_login.handle(self, DATA_DIR):
            return
        if self.path.split('?', 1)[0].rstrip('/') == '/_mpa/identity':
            # Challenge-response identity for the packaged app. Only a fresh nonce gets an answer, the
            # answer is never cacheable, and redirects are never issued (the app refuses them).
            from urllib.parse import parse_qs, urlsplit
            nonce = (parse_qs(urlsplit(self.path).query).get("nonce") or [""])[0]
            answer = identity_answer(nonce)
            if answer is None:
                self._send(404, {"error": "not found"})
                return
            self.send_response(200)
            data = json.dumps(answer).encode("utf-8")
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.split('?', 1)[0].rstrip('/') == '/healthz':
            self._send(200, health_payload())
            return
        # PWA install files, served BEFORE the token gate. Browsers fetch the manifest without
        # cookies (credentials mode "omit"), so behind the gate a phone on the remote URL got a
        # 401 and the app could not be installed. Neither file holds anything private: a name,
        # colours and the logo.
        if self.path.split('?', 1)[0] in PWA_PUBLIC:
            self._send_file(PWA_PUBLIC[self.path.split('?', 1)[0]])
            return
        if GATE_ON and not self._gate():
            return
        try:
            self._do_GET()
        except Exception as exc:          # noqa: BLE001 - never drop a connection silently
            try:
                self._send(500, {"error": f"{type(exc).__name__}: {exc}"[:300]})
            except Exception:             # noqa: BLE001 - the socket is already gone
                pass
            print(f"do_GET failed: {type(exc).__name__}: {exc}", flush=True)

    def _do_GET(self):
        if self._jobsmgr("GET"):
            return
        path = self.path.split("?", 1)[0].rstrip("/") or "/"
        if path.startswith('/preview/'):
            import development
            try:
                development.proxy_preview(self)
            except development.DevelopmentError as exc:
                self._send(404, {'error': str(exc)})
            return
        if path.startswith('/staging'):
            import development
            try:
                development.proxy_staging(self)
            except development.DevelopmentError as exc:
                self._send(404, {'error': str(exc)})
            return
        if os.environ.get("JMC_PREVIEW") == "1" and path.startswith(("/api/integrations", "/api/terminal", "/api/work", "/api/development")):
            self._send(403, {"error": "Preview integrations are disabled"})
            return

        if path == "/sections-map.js":
            self._send(200, dashboard_sections.startup_script(DATA_DIR),
                       content_type="application/javascript; charset=utf-8")
            return
        if path == "/api/admin/sections":
            self._send(200, {"sections": dashboard_sections.listing(DATA_DIR)})
            return
        if path == "/avatars-map.js":
            maybe_refresh_crew()
            self._send(200, avatars.startup_script(DATA_DIR, [member["key"] for member in CREW]),
                       content_type="application/javascript; charset=utf-8")
            return
        if path.startswith("/avatars/"):
            self._send_avatar(path)
            return

        if path == "/api/crew/telegram":
            # For the Create a specialist dialog: can it also make a Telegram topic, and where.
            # No token, no ids beyond the group's own: just what the checkbox needs.
            info = telegram_create_info()
            if info["available"]:
                check_topic_health()
            self._send(200, {"available": info["available"], "group_title": info["group_title"],
                             "reason": info["reason"], "gateway_running": gateway_running()})
            return

        if path == "/api/crew/archive":
            import crew_archive
            try:
                with _CREW_ARCHIVE_LOCK:
                    maybe_refresh_crew()
                    active = [{"key": agent["key"], "name": agent["name"], "code": agent["code"]}
                              for agent in CREW if agent.get("specialist") or agent["key"] in ARCHIVABLE_CORE]
                    archived = crew_archive.list_archives(HERMES_HOME)
                self._send(200, {"ok": True, "agents": active, "archived": archived})
            except (OSError, ValueError) as exc:
                self._send(500, {"ok": False, "error": str(exc)[:300]})
            return

        if path == "/api/connections" or path.startswith("/api/connections/") or path == "/api/integrations/wingman":
            import connections
            connections.handle(self, "GET", path)
            return

        if path.startswith(("/api/resources/", "/api/files/", "/api/skills")):
            import resources
            resources.handle(self, "GET", path)
            return

        if path == "/api/knowledge" or path.startswith("/api/knowledge/"):
            import knowledge
            knowledge.handle(self, "GET", path)
            return

        if path == "/api/agents/activity":
            # Read-only feed behind the office's "Watch" window (agent-watch.js).
            import agent_activity
            agent_activity.handle(self, CREW)
            return

        if path.startswith("/api/terminal/"):
            import terminal_bridge
            terminal_bridge.handle(self, "GET", path)
            return

        if path == "/api/development":
            import development, work_board
            query = self._query()
            try:
                card = (query.get("id") or [""])[0]
                if (query.get("log") or [""])[0]:
                    self._send(200, {"log": development.logs(card, query["log"][0])})
                else:
                    self._send(200, development.execute({"id": card, "action": "status"}, HERMES_BIN,
                                                        lambda ident: work_board.detail(HERMES_BIN, ident),
                                                        lambda ident, body: work_board.mutate(HERMES_BIN, {'action': 'comment', 'id': ident, 'body': body})))
            except (development.DevelopmentError, ValueError, OSError) as exc:
                self._send(404, {"error": str(exc)[:400]})
            return

        if path == "/api/work/task":
            import work_board
            try:
                board = (self._query().get("board") or ["default"])[0]
                self._send(200, work_board.detail(HERMES_BIN, (self._query().get("id") or [""])[0], board=board))
            except work_board.WorkError as exc:
                self._send(400, {"error": str(exc)[:300]})
            except (ValueError, OSError) as exc:
                self._send(502, {"error": str(exc)[:300]})
            return

        if path == "/api/work/suggest":
            import agent_suggest
            query = (self._query().get("q") or [""])[0][:1000]
            crew = [{"key": m["key"], "name": m["name"], "role": m.get("role"), "tagline": m.get("tagline")} for m in CREW]
            self._send(200, {"agents": agent_suggest.suggest(query, crew, CONTENT_DIR)})
            return

        if path == "/api/work/mission":
            import mission_activity
            try:
                board = (self._query().get("board") or ["default"])[0]
                self._send(200, mission_activity.activity(board, (self._query().get("id") or [""])[0]))
            except ValueError as exc:   # ActivityError and work_board.WorkError are both ValueErrors
                self._send(404, {"error": str(exc)[:300]})
            except (sqlite3.Error, OSError) as exc:
                self._send(502, {"error": str(exc)[:300]})
            return

        if path == "/api/work/log":
            import work_board
            try:
                board = (self._query().get("board") or ["default"])[0]
                tail = int((self._query().get("tail") or [40000])[0])
                self._send(200, work_board.log(HERMES_BIN, (self._query().get("id") or [""])[0], tail=tail, board=board))
            except work_board.WorkError as exc:
                self._send(400, {"error": str(exc)[:300]})
            except (ValueError, OSError) as exc:
                self._send(502, {"error": str(exc)[:300]})
            return

        if path == "/api/work/attachment":
            import work_board
            try:
                board = (self._query().get("board") or ["default"])[0]
                att_id = (self._query().get("id") or [""])[0]
                meta, content = work_board.download_attachment(HERMES_BIN, att_id, board=board)
                self.send_response(200)
                self.send_header("Content-Type", meta.get("content_type") or "application/octet-stream")
                self.send_header("Content-Disposition", f'attachment; filename="{meta.get("filename") or "attachment"}"')
                self.send_header("Content-Length", str(len(content)))
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                self.wfile.write(content)
            except work_board.WorkError as exc:
                self._send(404, {"error": str(exc)[:300]})
            except (ValueError, OSError) as exc:
                self._send(502, {"error": str(exc)[:300]})
            return

        if path == "/api/work":
            import work_board
            try:
                query = self._query()
                board = (query.get("board") or ["default"])[0]
                fresh = (query.get("fresh") or ["0"])[0] == "1"
                self._send(200, work_board.snapshot(HERMES_BIN, board=board, fresh=fresh))
            except (ValueError, OSError) as exc:
                self._send(502, {"error": str(exc)[:300]})
            return

        # ---- the dashboard ------------------------------------------------
        if path == "/":
            self._send_file("index.html")
            return

        # The untouched original, kept as the design reference. This copy
        # still carries the template shim, so window.__TEMPLATE__ is true here
        # and undefined on /. Never edited.
        if path == "/template":
            self._send_file(EXPECTED_TEMPLATE)
            return

        # Starter UI kit: the shell and components the redesign builds on.
        if path == "/kit":
            self._send_file("kit.html")
            return

        # The page's own static assets. /docs.md sits here beside script.js and
        # styles.css deliberately: the Docs tab fetches it, and without the route
        # the fetch 404s and the tab falls back to the copy baked into the page —
        # so the file you edit never appears and nothing tells you why.
        if path in ("/agent-call.js", "/admin.js", "/admin.css", "/avatars.js", "/home.js", "/home.css", "/approval-center.js", "/approval-center.css", "/network.js", "/core_connections.js", "/connection_actions.js", "/connections.js", "/connections.css", "/conversation-shell.js", "/conversation-shell.css", "/resources.js", "/resources.css", "/knowledge.js", "/knowledge.css", "/settings.js", "/settings.css", "/jev.js", "/jev.css", "/links.js", "/agentsetup.js", "/agentsetup.css", "/crew.js", "/crew.css", "/office.js", "/office.css", "/agent-watch.js", "/agent-watch.css", "/styles.css", "/script.js", "/work.js", "/work.css", "/mission-activity.js", "/mission-activity.css", "/agent-suggest.js", "/terminal.js", "/xterm.js", "/xterm-fit.js", "/xterm.css", "/team-intro.js", "/team-intro.css", "/tokens.css", "/shell.css", "/shell.js", "/activity-calendar.js", "/wordmark.js", "/profiles-feed.js", "/kit.js", "/kit.css", "/favicon.svg", "/sw.js", "/docs.md"):
            name = path.lstrip("/")
            if name == "docs.md" and not (PROJECT_DIR / "docs.md").exists():
                # No file written yet: serve the manual the design carries, so the
                # tab still has content and the console still has no 404.
                seed = docs_seed()
                if seed:
                    body = seed.encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", CONTENT_TYPES[".md"])
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Cache-Control", "no-store")
                    self.end_headers()
                    self.wfile.write(body)
                    return
            self._send_file(name)
            return

        # "Meet your AI security team" intro on the Agents page: the video (served with byte
        # ranges by _send_file) and its captions. The poster is a .jpg, served by the image route.
        if path in ("/team-intro.mp4", "/team-intro.vtt"):
            self._send_file(path.lstrip("/"))
            return

        # Spatial mode: its scripts and styles, and the self-hosted hand-tracking bundle.
        if path.startswith(("/spatial/", "/lib/mediapipe/")):
            self._send_static(path.lstrip("/"), ("spatial", "lib/mediapipe"))
            return

        # Machine vitals for the Spatial mode Vitals card (ported from Alfred's health module).
        if path == "/api/health":
            import spatial_health
            spatial_health.configure(lambda: [{"name": m["name"], "home": str(m["home"])} for m in CREW])
            spatial_health.start()
            try:
                self._send(200, spatial_health.current())
            except Exception as exc:  # noqa: BLE001 - a failed sample must not drop the connection
                self._send(502, {"error": "vitals unavailable (" + type(exc).__name__ + ")"})
            return

        # A document as a download, from a shelf the Library already shows.
        if path == "/api/content/download":
            query = self._query()
            key = (query.get("agent") or [""])[0]
            doc_path, problem = safe_doc_path(key, (query.get("file") or [""])[0])
            if problem or not doc_path.is_file():
                self._send(404 if not problem else 400, {"error": problem or "not found"})
                return
            data = doc_path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/markdown; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % doc_path.name.replace('"', ""))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return

        # Agent Office ships a pinned Three.js build and OrbitControls locally so the
        # interactive floor keeps working without an external CDN or a package build.
        if path in ("/vendor/three.module.js", "/vendor/OrbitControls.js"):
            self._send_file(path.lstrip("/"))
            return

        # Markdown the page asks for (currently /docs.md), and any image that
        # has been uploaded into the project folder. Both must be a bare
        # filename directly in the folder — no directories, no traversal.
        extension = os.path.splitext(path)[1].lower()
        if extension == ".md" or extension in IMAGE_EXTS:
            candidate = path.lstrip("/")
            if "/" in candidate or "\\" in candidate or ".." in candidate:
                self._send(400, {"error": "illegal path"})
                return
            self._send_file(candidate)
            return

        if path == "/upload":
            page = UPLOAD_PAGE.replace("__EXPECTED__", EXPECTED_TEMPLATE).replace(
                "__HOST__", socket.gethostname()
            )
            self._send(200, page, content_type="text/html; charset=utf-8")
            return

        if path == "/api/uploads":
            # Lets /upload show the checklist already ticked on a return visit.
            try:
                names = sorted(
                    entry.name
                    for entry in PROJECT_DIR.iterdir()
                    if entry.is_file()
                    and entry.suffix.lower() in ALLOWED_UPLOAD_EXTS
                )
            except OSError:
                names = []
            self._send(200, {"files": names})
            return

        if path == "/events":
            self._serve_events()
            return

        if path == "/api/owner":
            # `name` is the documented contract. `greetings` is extra: it lets the
            # page show exactly the words the audio says, from one source, instead
            # of keeping its own copy that can drift out of step.
            self._send(200, {
                "name": owner_first_name(),
                "greetings": {
                    key: display_greeting(key)
                    for key in (load_voices().get("agents") or {})
                    if display_greeting(key)
                },
            })
            return

        if path == "/api/motion":
            saved = read_motion_config()
            self._send(200, {"saved": saved is not None, "state": saved or {}})
            return

        if path == "/api/voice/config":
            self._send(200, voice_config_payload())
            return

        if path == "/api/voice/options":
            local = []
            try:
                if not voice_identity_ok():
                    raise RuntimeError("voice identity not proven")
                with urllib.request.urlopen(KOKORO_URL + "/health", timeout=3) as response:
                    payload = json.loads(response.read())
                    local = payload.get("voices", []) if isinstance(payload, dict) else payload
            except Exception:
                pass
            studios = []
            key = read_el_key()
            if key:
                studios = el_voices(key) or []
            self._send(200, {"kokoro": local, "elevenlabs": studios,
                "google": ["en-GB-Neural2-B", "en-GB-Neural2-A", "en-GB-Neural2-C", "en-GB-Neural2-D", "en-GB-Neural2-F", "en-GB-Neural2-N", "en-GB-Neural2-O", "en-US-Neural2-A", "en-US-Neural2-C", "en-US-Neural2-D", "en-US-Neural2-E", "en-US-Neural2-F", "en-US-Neural2-G", "en-US-Neural2-H", "en-US-Neural2-I", "en-US-Neural2-J", "en-AU-Neural2-B"],
                "google_available": bool(_google_tts_key())})
            return

        if path == "/api/greeting":
            query = self._query()
            key = (query.get("agent") or ["default"])[0]
            # `scenario=N` speaks that scenario's own confirmation line, so a
            # switch is heard the moment it is made.
            scenario_line = (query.get("scenario") or [""])[0]
            if scenario_line:
                line = (load_voices().get("scenario_lines") or {}).get(str(scenario_line))
                if not line:
                    self._send(404, {"error": f"no line for scenario {scenario_line}"})
                    return
                engine = {1:"kokoro",2:"elevenlabs",3:"elevenlabs",4:"google"}[voice_config_payload()["scenario"]]
                clip, used, note = build_greeting("default", line, engine)
                if not clip and engine == "elevenlabs":
                    clip, used, local_note = build_greeting("default", line, "kokoro")
                    used = "kokoro-fallback"
                    note = "; ".join(n for n in (note, local_note) if n)
                if not clip:
                    self._send(502, {"error": note or "nothing could speak"})
                    return
                self._send_clip(clip, used, note)
                return

            if member_by_key(key) is None:
                self._send(404, {"error": f"unknown agent {key!r}"})
                return
            clip, engine, text, note = greeting_audio(key)
            if not clip:
                self._send(502, {"error": note or "nothing could speak"})
                return
            self._send_clip(clip, engine, note, text)
            return

        if path == "/api/jev" or path.startswith("/api/jev/"):
            self._handle_jev("GET", path)
            return

        if path == "/api/models":
            refresh = (self._query().get("refresh") or ["0"])[0] not in ("", "0")
            self._send(200, models_payload(refresh=refresh))
            return

        if path == "/api/cron":
            problems = []
            self._send(200, {"jobs": read_cron_jobs(problems), "problems": problems})
            return

        if path == "/api/content":
            problems = []
            payload = content_shelves(problems)
            payload["problems"] = problems
            self._send(200, payload)
            return

        if path == "/api/content/read":
            query = self._query()
            key = (query.get("agent") or [""])[0]
            doc_path, problem = safe_doc_path(key, (query.get("file") or [""])[0])
            if problem:
                self._send(400, {"error": problem})
                return
            summary = doc_summary(doc_path) if doc_path.exists() else None
            if summary is None:
                self._send(404, {"error": "not found"})
                return
            try:
                summary["text"] = doc_path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                self._send(404, {"error": "not found"})
                return
            summary["agent"] = key
            self._send(200, summary)
            return

        if path == "/api/composio/status":
            self._send(200, composio_status())
            return

        if path == "/api/chat/history":
            query = urllib.parse.parse_qs(
                self.path.split("?", 1)[1] if "?" in self.path else ""
            )
            key = (query.get("agent") or [""])[0]
            member = member_by_key(key)
            if member is None:
                self._send(404, {"error": f"unknown agent {key!r}"})
                return
            self._send(200, chat_history(member))
            return

        if path == "/api/boot-feed":
            self._send(200, boot_feed_payload())
            return

        if path == "/api/deploy/status":
            self._send(200, read_deployment())
            return

        if path == "/api/activity/history":
            try:
                self._send(200, activity_history())
            except Exception as exc:      # never 500 silently
                self._send(500, {"error": str(exc), "version": VERSION})
            return

        if path == "/api/state":
            try:
                self._send(200, build_state())
            except Exception as exc:      # never 500 silently
                self._send(500, {"error": str(exc), "version": VERSION})
            return

        if path == "/healthz":
            self._send(200, health_payload())
            return

        self._send(
            404,
            {
                "error": "not found",
                "hint": "The dashboard design has not been installed yet. "
                        "Data lives at /api/state.",
                "version": VERSION,
            },
        )

    def log_message(self, fmt, *args):
        import staging_login
        if staging_login.enabled():
            # Authorization codes and OAuth state never enter request logs.
            print(f'{self.address_string()} {self.command} {urllib.parse.urlsplit(self.path).path}', flush=True)
            return
        # One concise line to stderr, which systemd captures into the journal.
        print(f"{self.address_string()} {fmt % args}", flush=True)


class DashboardHTTPServer(ThreadingHTTPServer):
    # BaseHTTPRequestHandler speaks HTTP/1.0 (one TCP connection per asset), and Spatial Mode's
    # embedded ?holo=1 Dashboard card opens ~30 static files in a single burst; Python's default
    # listen(5) drops loopback connections on macOS/Linux under that burst.
    request_queue_size = 128


def _stop_children_then_exit(_signum, _frame):
    """Quitting the packaged app must not leave a reply, poller or terminal running. The app waits five seconds."""
    try:
        import psutil
        children = psutil.Process().children(recursive=True)
        for child in children:
            with contextlib.suppress(psutil.Error):
                child.terminate()
        _, alive = psutil.wait_procs(children, timeout=2.5)
        for child in alive:
            with contextlib.suppress(psutil.Error):
                child.kill()
    finally:
        os._exit(0)


def main():
    gateway_watchdog_stop = threading.Event()
    if os.environ.get("MPA_RUNTIME") == "packaged":
        signal.signal(signal.SIGTERM, _stop_children_then_exit)
    else:
        def stop_source_dashboard(_signum, _frame):
            gateway_watchdog_stop.set()
            raise SystemExit(0)
        signal.signal(signal.SIGTERM, stop_source_dashboard)
    if os.environ.get('MPA_STAGING_RUNTIME')=='1':
        import native_broker
        native_broker.start(DATA_DIR)
    server = DashboardHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    if os.environ.get("JMC_PREVIEW") != "1":
        sync_agent_configs()
        if os.environ.get("MPA_RUNTIME") != "packaged":
            from local_gateway import watch_for_app
            threading.Thread(target=watch_for_app,
                             args=(HERMES_HOME, PROJECT_DIR.parent / 'scripts/local-bin/hermes', gateway_watchdog_stop),
                             name='local-gateway-watchdog', daemon=True).start()
    if os.environ.get('JMC_PREVIEW') != '1':
        import development
        development.start_dispatcher(HERMES_BIN)
    threading.Thread(target=_crew_archive_cleanup_loop, name="crew-archive-cleanup", daemon=True).start()
    if os.environ.get("MPA_RUNTIME") == "packaged" and not GATE_ON and os.environ.get("JMC_PREVIEW") != "1":
        threading.Thread(target=_install_job_agents, name="job-agents", daemon=True).start()
    # Pre-generate the greetings now, off the request path, so the endpoint
    # only ever serves from the cache. Background so startup is not delayed.
    threading.Thread(target=pregenerate_greetings, daemon=True).start()
    print(f"Scylax-mission-control listening on http://{HOST}:{PORT}"
          + (" (token gate on: .jmc-token)" if GATE_ON else ""), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        gateway_watchdog_stop.set()
        server.server_close()


if __name__ == "__main__":
    main()
