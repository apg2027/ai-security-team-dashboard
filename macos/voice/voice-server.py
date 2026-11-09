#!/usr/bin/env python3
"""Loopback-only Piper service for Scylax; no text or audio leaves this Mac."""

from __future__ import annotations

# Packaged app: the voice child runs isolated (-I), which ignores PYTHONPATH. Put the bundled
# site-packages on sys.path here, before any import. Source runs leave sys.path alone.
def _prepend_bundled_packages() -> None:
    import os as _os
    import sys as _sys
    root = _os.environ.get("MPA_RUNTIME_ROOT")
    if not root:
        return
    packages = _os.path.join(root, "site-packages")
    if packages not in _sys.path:
        _sys.path.insert(0, packages)


_prepend_bundled_packages()

import hashlib
import hmac
import io
import json
import logging
import os
import re
import tempfile
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


HOST = "127.0.0.1"
# Packaged app: the backend sets JMC_VOICE_PORT, and the Host allow-list follows it. The legacy
# default of 8767 is kept only when nothing is configured.
PORT = int(os.environ.get("MPA_VOICE_PORT") or os.environ.get("JMC_VOICE_PORT") or "8767")
BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = Path(os.environ.get(
    "PIPER_MODEL", str(BASE_DIR / "models" / "en_GB-alan-medium.onnx")
)).expanduser()
MODEL_DIR = Path(os.environ.get("PIPER_MODEL_DIR", str(MODEL_PATH.parent))).expanduser()
DEFAULT_VOICE = os.environ.get("PIPER_DEFAULT_VOICE", MODEL_PATH.stem)
CACHE_DIR = Path(os.environ.get("PIPER_CACHE_DIR", str(BASE_DIR / "cache"))).expanduser()
MAX_TEXT_BYTES = 32 * 1024
MAX_CACHE_BYTES = 128 * 1024 * 1024
ALLOWED_ORIGIN = "https://scylax-mission-control.tailcc419d.ts.net"
ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}

_VOICE_TOKEN: str | None = None
_voices: dict[str, object] = {}
_voice_error: str | None = None
_voice_loading = True
_voice_ready = threading.Event()
_synthesis_lock = threading.Lock()
_cache_lock = threading.Lock()
_voice_list: list[str] = []
_sample_rate: int | None = None


def _load_voice() -> None:
    global _voices, _voice_error, _voice_loading, _voice_list, _sample_rate
    try:
        from piper import PiperVoice

        paths = sorted(MODEL_DIR.glob("*.onnx"))
        if MODEL_PATH.exists() and MODEL_PATH not in paths:
            paths.insert(0, MODEL_PATH)
        if not paths:
            raise FileNotFoundError("no Piper voice models are installed")
        failures = []
        for path in paths:
            try:
                if path.is_symlink() or not path.is_file():
                    raise FileNotFoundError("voice model is not a regular file")
                config_path = Path(str(path) + ".json")
                if config_path.is_symlink() or not config_path.is_file():
                    raise FileNotFoundError("voice config is missing")
                # Packaged: espeak-ng fails on long data paths (the bundle path is ~200 characters).
                # The app passes a short, app-owned symlink to the bundled data; source runs pass nothing.
                espeak_dir = os.environ.get("PIPER_ESPEAK_DATA_DIR")
                if espeak_dir:
                    _voices[path.stem] = PiperVoice.load(path, espeak_data_dir=Path(espeak_dir))
                else:
                    _voices[path.stem] = PiperVoice.load(path)
                logging.info("Loaded Piper voice %s", path.stem)
            except Exception as exc:
                failures.append(f"{path.stem} ({type(exc).__name__})")
                logging.exception("Piper voice %s failed to load", path.stem)
        _voice_list = sorted(_voices)
        if not _voices:
            raise RuntimeError("no Piper voices could be loaded")
        default = _voices.get(DEFAULT_VOICE) or next(iter(_voices.values()))
        _sample_rate = int(default.config.sample_rate)
        if failures:
            _voice_error = "Some Piper voices could not load."
        logging.info("Loaded %d Piper voices at %d Hz", len(_voices), _sample_rate)
    except Exception as exc:
        _voice_error = f"Piper voice could not load ({type(exc).__name__})."
        logging.exception("Piper model initialization failed")
    finally:
        _voice_loading = False
        _voice_ready.set()


def _cache_path(voice: str, speed: float, text: str) -> Path:
    key = hashlib.sha256(
        (voice + "\0" + format(speed, ".6g") + "\0" + text).encode("utf-8")
    ).hexdigest()
    return CACHE_DIR / f"{key}.wav"


def _prune_cache(new_size: int) -> None:
    CACHE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    entries = []
    total = 0
    for path in CACHE_DIR.glob("*.wav"):
        try:
            stat = path.stat()
            total += stat.st_size
            entries.append((stat.st_mtime, path, stat.st_size))
        except OSError:
            continue
    for _mtime, path, size in sorted(entries):
        if total + new_size <= MAX_CACHE_BYTES:
            break
        try:
            path.unlink()
            total -= size
        except OSError:
            continue


def _synthesize(text: str, speed: float, voice_name: str) -> tuple[bytes, bool, float]:
    if not _voice_ready.is_set():
        raise RuntimeError("loading")
    if _voice_error and not _voices:
        raise RuntimeError("unavailable")
    if voice_name not in _voice_list:
        raise ValueError("unknown voice")

    CACHE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    cache_path = _cache_path(voice_name, speed, text)
    try:
        return cache_path.read_bytes(), True, 0.0
    except FileNotFoundError:
        pass

    from piper.config import SynthesisConfig

    started = time.perf_counter()
    with _synthesis_lock:
        # Another request may have generated this exact phrase while we waited.
        try:
            return cache_path.read_bytes(), True, 0.0
        except FileNotFoundError:
            pass
        output = io.BytesIO()
        synthesis = SynthesisConfig(length_scale=1.0 / speed)
        voice = _voices.get(voice_name)
        if voice is None:
            raise RuntimeError("unavailable")
        with wave.open(output, "wb") as wav_file:
            voice.synthesize_wav(text, wav_file, syn_config=synthesis)
        audio = output.getvalue()
        _prune_cache(len(audio))
        temporary_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="wb", prefix=".piper-", suffix=".tmp", dir=CACHE_DIR, delete=False
            ) as cache_file:
                temporary_path = Path(cache_file.name)
                cache_file.write(audio)
                cache_file.flush()
                os.fsync(cache_file.fileno())
            os.replace(temporary_path, cache_path)
        finally:
            if temporary_path is not None:
                temporary_path.unlink(missing_ok=True)
    return audio, False, time.perf_counter() - started


class VoiceHandler(BaseHTTPRequestHandler):
    server_version = "ScylaxPiper/1.0"

    def _origin_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        return origin is None or origin == ALLOWED_ORIGIN

    def _send(self, status: int, body: bytes, content_type: str,
              extra_headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if origin == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, payload: dict) -> None:
        self._send(status, json.dumps(payload, separators=(",", ":")).encode(),
                   "application/json; charset=utf-8")

    def _json_body(self, payload: dict) -> None:
        self._send(200, json.dumps(payload, separators=(",", ":")).encode(),
                   "application/json; charset=utf-8", {"Cache-Control": "no-store"})

    def _check_request(self) -> bool:
        if self.headers.get("Host", "").lower() not in ALLOWED_HOSTS:
            self._json(403, {"error": "Host is not allowed."})
            return False
        if not self._origin_allowed():
            self._json(403, {"error": "Origin is not allowed."})
            return False
        return True

    def do_OPTIONS(self) -> None:
        if not self._check_request():
            return
        headers = {
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Max-Age": "600",
        }
        if self.headers.get("Origin") == ALLOWED_ORIGIN:
            headers["Access-Control-Allow-Private-Network"] = "true"
        self._send(204, b"", "text/plain; charset=utf-8", headers)

    def do_GET(self) -> None:
        if not self._check_request():
            return
        if urlsplit(self.path).path == "/_mpa/identity":
            # Challenge-response: a fresh nonce answered with HMAC(launch token, nonce|pid|scope).
            from urllib.parse import parse_qs
            nonce = (parse_qs(urlsplit(self.path).query).get("nonce") or [""])[0]
            if not _VOICE_TOKEN or not re.fullmatch(r"[0-9a-f]{32,128}", nonce):
                self._json(404, {"error": "not found"})
                return
            mac = hmac.new(_VOICE_TOKEN.encode(), f"{nonce}|{os.getpid()}|voice".encode(),
                           hashlib.sha256).hexdigest()
            self.send_response(200)
            self.send_header("Cache-Control", "no-store")
            self._json_body({"pid": os.getpid(), "scope": "voice", "nonce": nonce, "mac": mac})
            return
        if urlsplit(self.path).path != "/health":
            self._json(404, {"error": "not found"})
            return
        self._json(200, {
            "ok": not _voice_loading and bool(_voices),
            "loading": _voice_loading,
            "error": _voice_error,
            "voices": list(_voice_list),
            "default_voice": DEFAULT_VOICE,
            "sample_rate": _sample_rate,
        })

    def do_POST(self) -> None:
        if not self._check_request():
            return
        parsed = urlsplit(self.path)
        if parsed.path != "/say":
            self._json(404, {"error": "not found"})
            return
        content_type = self.headers.get("Content-Type", "").split(";", 1)[0].lower()
        if content_type != "text/plain":
            self._json(415, {"error": "Content-Type must be text/plain."})
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._json(411, {"error": "Content-Length is required."})
            return
        if length < 1 or length > MAX_TEXT_BYTES:
            self._json(413 if length > MAX_TEXT_BYTES else 400,
                       {"error": "Text must be 1–32768 bytes."})
            return
        raw = self.rfile.read(length)
        if len(raw) != length:
            self._json(400, {"error": "Request body was incomplete."})
            return
        try:
            text = raw.decode("utf-8").strip()
        except UnicodeDecodeError:
            self._json(400, {"error": "Text must be UTF-8."})
            return
        if not text:
            self._json(400, {"error": "Text is empty."})
            return

        try:
            query = parse_qs(parsed.query, keep_blank_values=True, strict_parsing=True)
        except ValueError:
            self._json(400, {"error": "Malformed query string."})
            return
        if set(query) - {"voice", "speed"}:
            self._json(400, {"error": "Only voice and speed query parameters are accepted."})
            return
        if any(len(values) != 1 for values in query.values()):
            self._json(400, {"error": "Each query parameter may appear once."})
            return
        voice_name = query.get("voice", [DEFAULT_VOICE])[0]
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", voice_name):
            self._json(400, {"error": "Invalid voice name."})
            return
        try:
            speed = float(query.get("speed", ["1.0"])[0])
        except ValueError:
            self._json(400, {"error": "Speed must be a number from 0.5 to 2.0."})
            return
        if not 0.5 <= speed <= 2.0:
            self._json(400, {"error": "Speed must be a number from 0.5 to 2.0."})
            return
        try:
            audio, cached, elapsed = _synthesize(text, speed, voice_name)
        except ValueError:
            self._json(400, {"error": "Requested voice is not installed."})
            return
        except RuntimeError as exc:
            if str(exc) == "loading":
                self._json(503, {"error": "Piper model is still loading."})
            else:
                self._json(503, {"error": "Piper voice is unavailable."})
            return
        except Exception as exc:
            logging.exception("Piper synthesis failed (%s)", type(exc).__name__)
            self._json(500, {"error": "Piper could not synthesize this text."})
            return
        self._send(200, audio, "audio/wav", {
            "X-Piper-Cache": "HIT" if cached else "MISS",
            "X-Piper-Synthesis-Seconds": f"{elapsed:.3f}",
        })

    def log_message(self, _format: str, *args) -> None:
        # Avoid putting user text or request query strings into persistent logs.
        logging.info("%s %s %s", self.address_string(), self.command,
                     urlsplit(self.path).path)


def _read_launch_token() -> None:
    """Packaged: the app writes {"voiceToken": ...} to stdin, then closes it. Without a token the server
    still answers /health, but the backend will not trust it (no identity, no voice)."""
    global _VOICE_TOKEN
    if os.environ.get("MPA_CHANNEL") != "stdin":
        return
    import sys as _sys
    raw = _sys.stdin.buffer.read(65537)
    if len(raw) <= 65536:
        _VOICE_TOKEN = str(json.loads(raw.decode("utf-8") or "{}").get("voiceToken") or "") or None


def serve() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    _read_launch_token()
    CACHE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    threading.Thread(target=_load_voice, name="piper-model-loader", daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), VoiceHandler)
    server.daemon_threads = True
    logging.info("Piper service listening on %s:%d as uid %d", HOST, PORT, os.getuid())
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()


if __name__ == "__main__":
    serve()
