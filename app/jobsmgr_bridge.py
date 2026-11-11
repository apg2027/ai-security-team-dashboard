"""Jobs Manager inside the dashboard: its static UI and a proxy to its API.

The UI is Alfred's Next.js app, built by scripts/build-jobsmgr.sh and served under /jobsmgr/. It expects
Alfred's gateway behind /api/jobsmgr/*; this module is the local stand-in for it. There is no sign-in, so
no credential is ever attached. The API behind it is the JobsMgr backend running on this Mac as its one
user (see jobsmgr_local_api.py), started the first time Jobs Manager is opened. JOBSMGR_API_URL replaces
that with another API, which must accept calls with no login.
"""
import http.client
import json
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATIC_ROOT = HERE / "jobsmgr_static"
API_BASE = os.environ.get("JOBSMGR_API_URL", "http://127.0.0.1:8979").rstrip("/")
MANAGED_BACKEND = "JOBSMGR_API_URL" not in os.environ
BACKEND_DIR = Path(os.environ.get("JOBSMGR_BACKEND_DIR") or Path.home() / "LinkedIn-Job-Scout" / "backend")
BACKEND_START_SECONDS = 90              # the first start also creates the database and runs every migration

USER_AGENT = "MyPersonalAssistant-JobsManager/1.0"
MAX_BODY = 5 * 1024 * 1024 + 65536      # the CV upload limit, plus multipart framing
FORWARDED_REQUEST_HEADERS = ("Content-Type", "Accept", "Accept-Language")
DROPPED_RESPONSE_HEADERS = {
    "set-cookie", "transfer-encoding", "connection", "keep-alive", "content-length", "vary", "server",
    "strict-transport-security", "content-security-policy", "x-frame-options",
}
LONG_POST_PREFIXES = ("/api/v1/tailor/", "/api/v1/chat/", "/api/v1/apply-assistant/")
LONG_POSTS = {
    "/api/v1/onboarding/parse-cv", "/api/v1/chat", "/api/v1/materials/generate",
    "/api/v1/communications/generate", "/api/v1/extension/answer-field", "/api/v1/agents/tailor-cv",
}
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".txt": "text/plain; charset=utf-8",
    ".map": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon",
    ".woff": "font/woff", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json",
}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Upstream redirects are checked and rewritten rather than followed."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = urllib.request.build_opener(_NoRedirect)
_start_lock = threading.Lock()


def _healthy():
    try:
        request = urllib.request.Request(API_BASE + "/health", headers={"User-Agent": USER_AGENT})
        with _opener.open(request, timeout=2) as response:
            return json.loads(response.read(4096)).get("db") is True
    except (OSError, ValueError, http.client.HTTPException):
        return False


def _ensure_backend():
    """True once the API is answering, starting the local backend if it is this module's to start."""
    if _healthy():
        return True
    python = BACKEND_DIR / "venv" / "bin" / "python"
    if not MANAGED_BACKEND or not python.is_file():
        return False
    with _start_lock:
        if _healthy():                      # another request started it while this one waited
            return True
        data_dir = Path(os.environ.get("JMC_DATA_DIR") or (HERE / "data"))
        data_dir.mkdir(parents=True, exist_ok=True)
        with open(data_dir / "jobsmgr-api.log", "ab") as log:
            process = subprocess.Popen(
                [str(python), str(HERE / "jobsmgr_local_api.py")], stdin=subprocess.DEVNULL, stdout=log,
                stderr=subprocess.STDOUT, start_new_session=True, cwd=BACKEND_DIR,
                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            )
        deadline = time.monotonic() + BACKEND_START_SECONDS
        while time.monotonic() < deadline and process.poll() is None:
            if _healthy():
                return True
            time.sleep(0.5)
        return False


def owns(request_path):
    path = request_path.split("?", 1)[0]
    return path == "/jobsmgr" or path.startswith(("/jobsmgr/", "/auth/jobsmgr/", "/api/jobsmgr/"))


def handle(handler, method, gate_on):
    """Answers every path owns() claims. gate_on means a remote deployment, where this is switched off."""
    raw, _, query = handler.path.partition("?")
    try:
        if raw == "/jobsmgr" or raw.startswith("/jobsmgr/"):
            if method in ("GET", "HEAD"):       # Next.js prefetches its pages with HEAD
                _serve_static(handler, raw)
            else:
                _json(handler, 405, {"detail": "Method not allowed."})
        elif raw == "/auth/jobsmgr/status":
            _json(handler, 200, {
                "built": (STATIC_ROOT / "dashboard" / "index.html").is_file(), "available": not gate_on,
                "backend": not gate_on and _ensure_backend(),
            })
        elif gate_on:
            _json(handler, 503, {"detail": "Jobs Manager is only available from the dashboard running on this Mac."})
        elif handler.headers.get("Sec-Fetch-Site") == "cross-site":
            _json(handler, 403, {"detail": "Requests from other sites are not allowed."})
        elif raw.startswith("/api/jobsmgr/"):
            _proxy(handler, method, raw, query)
        else:
            _json(handler, 404, {"detail": "Not found."})
    except (BrokenPipeError, ConnectionResetError):
        pass
    except Exception as exc:  # noqa: BLE001 - never drop a connection silently
        print(f"jobsmgr bridge failed: {type(exc).__name__}", flush=True)
        _json(handler, 500, {"detail": "Jobs Manager hit a local error."})


def _json(handler, status, payload):
    body = json.dumps(payload).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def _serve_static(handler, raw):
    relative = urllib.parse.unquote(raw[len("/jobsmgr/"):])
    if "\x00" in relative or "\\" in relative:
        _json(handler, 400, {"detail": "Illegal path."})
        return
    root = STATIC_ROOT.resolve()
    target = (root / relative.lstrip("/")).resolve()
    status = 200
    if target.is_relative_to(root) and target.is_dir():
        target = target / "index.html"
    if not target.is_relative_to(root) or not target.is_file():
        target, status = root / "404.html", 404
        if not target.is_file():
            _json(handler, 404, {"detail": "Jobs Manager has not been built."})
            return
    payload = target.read_bytes()
    handler.send_response(status)
    handler.send_header("Content-Type", STATIC_TYPES.get(target.suffix.lower(), "application/octet-stream"))
    handler.send_header("Content-Length", str(len(payload)))
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.send_header("X-Frame-Options", "SAMEORIGIN")
    # Next.js content-hashes everything under _next/static, so those files can be kept for good.
    immutable = raw.startswith("/jobsmgr/_next/static/") and status == 200
    handler.send_header("Cache-Control", "public, max-age=31536000, immutable" if immutable else "no-store")
    handler.end_headers()
    if handler.command != "HEAD":
        handler.wfile.write(payload)


def _allowed(method, api_path):
    """The product API the standalone app uses, minus Alfred's private identity bridge."""
    return (method in ("GET", "POST", "PUT", "PATCH", "DELETE")
            and re.fullmatch(r"/api/v1/[A-Za-z0-9_/-]+", api_path) is not None
            and "//" not in api_path
            and api_path != "/api/v1/alfred" and not api_path.startswith("/api/v1/alfred/"))


def _timeout(method, api_path):
    operation = api_path.rstrip("/")
    if method == "POST" and operation == "/api/v1/tailor/execute":
        return 300
    if method == "POST" and (operation.startswith(LONG_POST_PREFIXES) or operation in LONG_POSTS):
        return 180
    if method == "POST":
        return 130                          # scoring a scan runs inside the request; the UI allows 120s
    return 15


def _public_location(value, request_url, method):
    """Maps an upstream redirect back onto this server, or None if it leaves the approved API."""
    if any(c in value for c in "\r\n\\"):
        return None
    destination = urllib.parse.urlsplit(urllib.parse.urljoin(request_url, value))
    base = urllib.parse.urlsplit(API_BASE)
    prefix = base.path + "/api/v1/"
    if (destination.scheme, destination.netloc) != (base.scheme, base.netloc) or destination.username \
            or destination.password or destination.fragment or not destination.path.startswith(prefix):
        return None
    tail = destination.path[len(prefix):]
    if not _allowed(method, "/api/v1/" + tail):
        return None
    return "/api/jobsmgr/v1/" + tail + ("?" + destination.query if destination.query else "")


def _proxy(handler, method, raw, query):
    api_path = "/api" + raw[len("/api/jobsmgr"):]
    if not _allowed(method, api_path):
        _json(handler, 404, {"detail": "Jobs Manager operation not available."})
        return
    try:
        length = int(handler.headers.get("Content-Length") or 0)
    except ValueError:
        length = -1
    if length < 0:
        _json(handler, 400, {"detail": "Invalid request length."})
        return
    if length > MAX_BODY:
        _json(handler, 413, {"detail": "That upload is too large."})
        return
    body = handler.rfile.read(length) if length else None

    headers = {"User-Agent": USER_AGENT}
    for name in FORWARDED_REQUEST_HEADERS:          # an allowlist: dashboard cookies stay on this machine
        if handler.headers.get(name):
            headers[name] = handler.headers[name]
    url = API_BASE + api_path + ("?" + query if query else "")
    try:
        request = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with _opener.open(request, timeout=_timeout(method, api_path)) as response:
                status, payload, upstream = response.status, response.read(), response.getheaders()
        except urllib.error.HTTPError as exc:       # 3xx (redirects are not followed), 4xx and 5xx
            with exc:
                status, payload, upstream = exc.code, exc.read(), list(exc.headers.items())
    except (OSError, ValueError, http.client.HTTPException):
        _json(handler, 502, {"detail": "The Jobs Manager service can't be reached right now."})
        return

    if status == 401:
        _json(handler, 503, {"detail": "The Jobs Manager API requires a sign-in, and this dashboard doesn't use one."})
        return
    forwarded = []
    for name, value in upstream:
        lowered = name.lower()
        if lowered in DROPPED_RESPONSE_HEADERS or lowered.startswith("access-control-"):
            continue
        if lowered == "location":
            value = _public_location(value, url, method)
            if value is None:
                _json(handler, 502, {"detail": "The Jobs Manager service returned an unapproved redirect."})
                return
        forwarded.append((name, value))
    handler.send_response(status)
    for name, value in forwarded:
        handler.send_header(name, value)
    if not any(name.lower() == "cache-control" for name, _ in forwarded):
        handler.send_header("Cache-Control", "no-store")
    handler.send_header("Content-Length", str(len(payload)))
    handler.end_headers()
    handler.wfile.write(payload)
