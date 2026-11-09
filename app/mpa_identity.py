"""Identity challenge for the packaged app's own backend and voice child.

A listener proves who it is by answering a challenge that only the launching app and that child can
answer: the app sends a fresh random nonce, the child returns HMAC-SHA256(token, nonce|pid|scope).
Nothing static is ever returned, so a captured response is worthless for any other nonce, and a
redirect or a cached answer fails the check.

Stdlib only: imported by server.py and by app/test_mpa_identity.py. The voice server computes the same
MAC with the same message format (see macos/voice/voice-server.py).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import urllib.error
import urllib.request

NONCE_RE = re.compile(r"^[0-9a-f]{32,128}$")


def new_nonce() -> str:
    return secrets.token_hex(32)


def identity_mac(token: str, nonce: str, pid: int, scope: str) -> str:
    message = f"{nonce}|{int(pid)}|{scope}".encode("utf-8")
    return hmac.new(token.encode("utf-8"), message, hashlib.sha256).hexdigest()


def answer_challenge(token: str, nonce: str, pid: int, scope: str) -> dict:
    """What a child returns for a valid nonce. Caller validates the nonce first."""
    return {"pid": int(pid), "scope": scope, "nonce": nonce,
            "mac": identity_mac(token, nonce, pid, scope)}


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        return None  # a redirect is never followed: the identity must answer at the URL we asked


_OPENER = urllib.request.build_opener(_NoRedirect)


def verify_identity(base_url: str, token: str, scope: str, timeout: float = 2.0,
                    expected_pid: int | None = None) -> tuple[bool, str]:
    """Challenge the listener at base_url. Returns (ok, reason). Fails closed on any doubt."""
    if not token:
        return False, "no token"
    nonce = new_nonce()
    request = urllib.request.Request(f"{base_url}/_mpa/identity?nonce={nonce}",
                                     headers={"Cache-Control": "no-store"})
    try:
        with _OPENER.open(request, timeout=timeout) as response:
            if response.status != 200:
                return False, f"status {response.status}"
            body = json.loads(response.read(4096).decode("utf-8") or "{}")
    except urllib.error.HTTPError as error:
        error.close()
        return False, "identity route refused or redirected"
    except (urllib.error.URLError, OSError, ValueError):
        return False, "no identity answer"
    if not isinstance(body, dict) or body.get("nonce") != nonce or body.get("scope") != scope:
        return False, "answer does not match this challenge"
    pid = body.get("pid")
    if not isinstance(pid, int):
        return False, "no pid"
    if expected_pid is not None and pid != expected_pid:
        return False, "answered from another process"
    expected = identity_mac(token, nonce, pid, scope)
    if not hmac.compare_digest(str(body.get("mac", "")), expected):
        return False, "wrong key"
    return True, "ok"


class IdentityBroken(Exception):
    """The listener on this connection did not prove its identity. Nothing private was sent over it."""


def proven_voice_say(host: str, port: int, token: str, scope: str, path: str, body: bytes,
                     content_type: str, timeout: float = 120.0, expected_pid: int | None = None,
                     _connect=None) -> tuple[int, dict, bytes]:
    """Challenge and synthesis POST over ONE socket.

    The identity challenge and the private request share a single connected socket. The private body
    (the text to speak) is written only after the challenge answer verified on that same socket, so a
    listener that replaces the child between the two steps receives nothing private. Redirects are not
    followed (the response is returned as-is and the caller treats a non-200 as failure). Each call opens
    and closes its own connection; nothing is kept between calls.
    """
    import http.client
    if not token:
        raise IdentityBroken("no token")
    conn = (_connect or http.client.HTTPConnection)(host, port, timeout=timeout)
    try:
        conn.connect()
        nonce = new_nonce()
        conn.request("GET", f"/_mpa/identity?nonce={nonce}", headers={"Cache-Control": "no-store"})
        r1 = conn.getresponse()
        raw1 = r1.read(4096)
        if r1.status != 200:
            raise IdentityBroken(f"identity status {r1.status}")
        answer = json.loads(raw1.decode("utf-8") or "{}")
        if not isinstance(answer, dict) or answer.get("nonce") != nonce or answer.get("scope") != scope:
            raise IdentityBroken("answer does not match this challenge")
        pid = answer.get("pid")
        if not isinstance(pid, int) or (expected_pid is not None and pid != expected_pid):
            raise IdentityBroken("answered from another process")
        if not hmac.compare_digest(str(answer.get("mac", "")), identity_mac(token, nonce, pid, scope)):
            raise IdentityBroken("wrong key")
        # Only now, on the same socket that just proved identity, is the private body sent.
        conn.request("POST", path, body=body, headers={"Content-Type": content_type,
                                                       "Cache-Control": "no-store"})
        r2 = conn.getresponse()
        data = r2.read()
        return r2.status, {k.lower(): v for k, v in r2.getheaders()}, data
    finally:
        conn.close()
