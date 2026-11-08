#!/usr/bin/env python3
"""
Local text-to-speech for the SCYLAX crew.

Kokoro running on onnxruntime, entirely on this machine: no API key, no
account, and nothing leaves the box. Stands alone as its own service — the
dashboard is a client of it, not its host.

  GET  /health                      -> {ok, loading, error, voices, default_voice, ...}
  POST /say?voice=bm_lewis&speed=1.0 -> audio/wav @ 24000 Hz, body is the text

Design notes:
  * Binds 127.0.0.1 ONLY. An open text-to-speech port on a reachable machine
    is someone else's free GPU.
  * The model loads ONCE, in a background thread, so /health answers
    immediately with {"loading": true} instead of hanging for the duration.
  * Synthesis is serialised behind a lock: the onnxruntime session is not
    thread-safe and concurrent calls crash it.
  * Finished audio is cached on disk by (voice, speed, text). SCYLAX repeats
    himself constantly — "gateway running", "nothing on the board" — and
    re-synthesising the same sentence is pure waste.
  * An unknown voice is an ERROR, never a silent substitution. A typo should
    surface, not quietly change who is speaking.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HOST = "127.0.0.1"          # loopback only — never 0.0.0.0
# Overridable so a port collision can be routed around at install time - the unit,
# the dashboard and this server all read the same JMC_VOICE_PORT.
PORT = int(os.environ.get("JMC_VOICE_PORT", "8767"))

HERE = Path(__file__).resolve().parent
MODEL_PATH = HERE / "kokoro-v1.0.onnx"
VOICES_PATH = HERE / "voices-v1.0.bin"
CACHE_DIR = HERE / "cache"

# Kokoro's native output rate. Resampling would only lose quality.
SAMPLE_RATE = 24000
# kokoro-onnx wants a BCP-47 tag, not a one-letter code.
LANG = "en-gb"
DEFAULT_VOICE = "bm_lewis"

MAX_TEXT_CHARS = 4000
MIN_SPEED, MAX_SPEED = 0.5, 2.0

# --------------------------------------------------------------------------
# Model state — loaded once, in the background
# --------------------------------------------------------------------------

_state = {
    "kokoro": None,
    "voices": [],
    "loading": True,
    "error": None,
    "loaded_at": None,
    "load_seconds": None,
}
_state_lock = threading.Lock()
# onnxruntime sessions are NOT thread-safe. Every synthesis goes through here.
_synth_lock = threading.Lock()


def load_model():
    """Load Kokoro once. Runs on a background thread at startup."""
    started = time.time()
    try:
        from kokoro_onnx import Kokoro

        kokoro = Kokoro(str(MODEL_PATH), str(VOICES_PATH))
        voices = sorted(kokoro.get_voices())
        with _state_lock:
            _state["kokoro"] = kokoro
            _state["voices"] = voices
            _state["loading"] = False
            _state["error"] = None
            _state["loaded_at"] = time.time()
            _state["load_seconds"] = round(time.time() - started, 2)
        print(
            f"kokoro loaded in {time.time() - started:.1f}s — {len(voices)} voices",
            flush=True,
        )
    except Exception as exc:                     # noqa: BLE001 - reported via /health
        with _state_lock:
            _state["loading"] = False
            _state["error"] = f"{type(exc).__name__}: {exc}"
        print("kokoro failed to load:\n" + traceback.format_exc(), flush=True)


def snapshot():
    with _state_lock:
        return dict(_state)


# --------------------------------------------------------------------------
# Disk cache
# --------------------------------------------------------------------------


def cache_path(voice, speed, text):
    key = f"{voice}|{speed:.3f}|{LANG}|{text}".encode("utf-8")
    return CACHE_DIR / (hashlib.sha256(key).hexdigest()[:40] + ".wav")


def synthesise(voice, speed, text):
    """Return (wav_bytes, from_cache, seconds). Raises ValueError on bad input."""
    cached = cache_path(voice, speed, text)
    if cached.exists():
        try:
            return cached.read_bytes(), True, 0.0
        except OSError:
            pass                                  # fall through and re-synthesise

    state = snapshot()
    kokoro = state["kokoro"]
    if kokoro is None:
        raise RuntimeError(state["error"] or "the model is still loading")

    started = time.time()
    # Serialised: concurrent calls into one onnxruntime session crash it.
    with _synth_lock:
        samples, rate = kokoro.create(text, voice=voice, speed=speed, lang=LANG)

    import io
    import soundfile

    buffer = io.BytesIO()
    soundfile.write(buffer, samples, rate, format="WAV", subtype="PCM_16")
    audio = buffer.getvalue()
    elapsed = round(time.time() - started, 2)

    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        # Write beside and rename, so a reader never sees a half-written file.
        staging = cached.with_suffix(".part")
        staging.write_bytes(audio)
        os.replace(staging, cached)
    except OSError:
        pass                                      # caching is an optimisation

    return audio, False, elapsed


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    server_version = "JarvisVoice/1.0"
    protocol_version = "HTTP/1.1"

    def _json(self, status, payload):
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _wav(self, audio):
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(audio)

    def do_GET(self):
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path != "/health":
            self._json(404, {"error": "not found"})
            return
        state = snapshot()
        cached = 0
        try:
            cached = len(list(CACHE_DIR.glob("*.wav")))
        except OSError:
            pass
        self._json(
            200,
            {
                "ok": state["kokoro"] is not None and state["error"] is None,
                "loading": state["loading"],
                "error": state["error"],
                "voices": state["voices"],
                "default_voice": DEFAULT_VOICE,
                "voice_count": len(state["voices"]),
                "sample_rate": SAMPLE_RATE,
                "lang": LANG,
                "load_seconds": state["load_seconds"],
                "cached_clips": cached,
            },
        )

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path.rstrip("/") != "/say":
            self._read_body()
            self._json(404, {"error": "not found"})
            return

        body, problem = self._read_body()
        if problem:
            self._json(400, {"error": problem})
            return

        text = (body or b"").decode("utf-8", "replace").strip()
        if not text:
            self._json(400, {"error": "no text"})
            return
        if len(text) > MAX_TEXT_CHARS:
            self._json(413, {"error": f"text longer than {MAX_TEXT_CHARS} characters"})
            return

        query = parse_qs(parsed.query)
        voice = (query.get("voice") or [DEFAULT_VOICE])[0].strip() or DEFAULT_VOICE
        try:
            speed = float((query.get("speed") or ["1.0"])[0])
        except ValueError:
            self._json(400, {"error": "speed must be a number"})
            return
        if not MIN_SPEED <= speed <= MAX_SPEED:
            self._json(400, {"error": f"speed must be between {MIN_SPEED} and {MAX_SPEED}"})
            return

        state = snapshot()
        if state["loading"]:
            self._json(503, {"error": "the model is still loading", "loading": True})
            return
        if state["error"]:
            self._json(500, {"error": state["error"]})
            return

        # An unknown voice is an error, not a silent substitution.
        if voice not in state["voices"]:
            self._json(
                400,
                {
                    "error": f"unknown voice {voice!r}",
                    "voices": state["voices"],
                },
            )
            return

        try:
            audio, from_cache, elapsed = synthesise(voice, speed, text)
        except Exception as exc:                  # noqa: BLE001
            self._json(500, {"error": f"{type(exc).__name__}: {exc}"})
            return

        print(
            f'say voice={voice} speed={speed} chars={len(text)} '
            f'bytes={len(audio)} {"cache" if from_cache else f"{elapsed}s"}',
            flush=True,
        )
        self._wav(audio)

    def _read_body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None, "bad Content-Length"
        if length <= 0:
            return b"", None
        chunks = []
        remaining = length
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 1 << 16))
            if not chunk:
                return None, "connection closed before the body finished"
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks), None

    def log_message(self, fmt, *args):
        print(f"{self.address_string()} {fmt % args}", flush=True)


def main():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    for path in (MODEL_PATH, VOICES_PATH):
        if not path.exists():
            print(f"missing model file: {path}", flush=True)

    # Background so /health answers straight away.
    threading.Thread(target=load_model, daemon=True).start()

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print(f"jarvis-voice listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
