import http.client
import http.server
import json
import threading
import unittest
from urllib.parse import parse_qs, urlsplit

import mpa_identity as mi

TOKEN = "t" * 64
SCOPE = "backend:fp"
PID = 4242


def _make_handler(mode, captured):
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            url = urlsplit(self.path)
            nonce = parse_qs(url.query).get("nonce", [""])[0]
            if mode == "redirect":
                self.send_response(302)
                self.send_header("Location", "/elsewhere")
                self.end_headers()
                return
            if mode == "replay":
                # A static answer captured earlier, valid only for the nonce it was made for.
                body = captured
            elif mode == "wrongkey":
                body = mi.answer_challenge("x" * 64, nonce, PID, SCOPE)
            elif mode == "otherpid":
                body = mi.answer_challenge(TOKEN, nonce, PID + 1, SCOPE)
            else:  # honest
                body = mi.answer_challenge(TOKEN, nonce, PID, SCOPE)
            data = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    return Handler


def _serve(mode, captured=None):
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _make_handler(mode, captured))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"


class IdentityTests(unittest.TestCase):
    def tearDown(self):
        for server in getattr(self, "_servers", []):
            server.shutdown()
            server.server_close()

    def start(self, mode, captured=None):
        server, url = _serve(mode, captured)
        self._servers = getattr(self, "_servers", []) + [server]
        return url

    def test_mac_depends_on_nonce_pid_scope_and_key(self):
        base = mi.identity_mac(TOKEN, "aa" * 16, PID, SCOPE)
        self.assertNotEqual(base, mi.identity_mac(TOKEN, "bb" * 16, PID, SCOPE))
        self.assertNotEqual(base, mi.identity_mac(TOKEN, "aa" * 16, PID + 1, SCOPE))
        self.assertNotEqual(base, mi.identity_mac(TOKEN, "aa" * 16, PID, "voice"))
        self.assertNotEqual(base, mi.identity_mac("y" * 64, "aa" * 16, PID, SCOPE))

    def test_honest_listener_passes(self):
        ok, reason = mi.verify_identity(self.start("honest"), TOKEN, SCOPE, expected_pid=PID)
        self.assertTrue(ok, reason)

    def test_static_captured_answer_fails_for_a_fresh_challenge(self):
        # Capture a valid answer for some earlier nonce, then replay it to every later challenge.
        captured = mi.answer_challenge(TOKEN, "cc" * 16, PID, SCOPE)
        ok, reason = mi.verify_identity(self.start("replay", captured), TOKEN, SCOPE, expected_pid=PID)
        self.assertFalse(ok)
        self.assertEqual(reason, "answer does not match this challenge")

    def test_redirect_is_not_followed(self):
        ok, reason = mi.verify_identity(self.start("redirect"), TOKEN, SCOPE, expected_pid=PID)
        self.assertFalse(ok)

    def test_wrong_key_fails(self):
        ok, reason = mi.verify_identity(self.start("wrongkey"), TOKEN, SCOPE, expected_pid=PID)
        self.assertFalse(ok)
        self.assertEqual(reason, "wrong key")

    def test_answer_from_other_pid_fails(self):
        ok, reason = mi.verify_identity(self.start("otherpid"), TOKEN, SCOPE, expected_pid=PID)
        self.assertFalse(ok)

    def test_unrelated_listener_without_identity_route_fails(self):
        class Plain(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                data = b'{"ok": true, "service": "something else"}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Plain)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self._servers = getattr(self, "_servers", []) + [server]
        ok, reason = mi.verify_identity(f"http://127.0.0.1:{server.server_address[1]}", TOKEN, SCOPE)
        self.assertFalse(ok)

    def test_no_token_never_passes(self):
        ok, _ = mi.verify_identity(self.start("honest"), "", SCOPE)
        self.assertFalse(ok)

    def test_nonce_format(self):
        self.assertTrue(mi.NONCE_RE.match("ab" * 16))
        self.assertFalse(mi.NONCE_RE.match("../../etc"))
        self.assertFalse(mi.NONCE_RE.match("AB" * 16))


if __name__ == "__main__":
    unittest.main()


class SingleSocketVoiceTests(unittest.TestCase):
    """The text to speak must only ever be written to a socket that already proved identity."""

    def _serve(self, handler_cls):
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(lambda: (server.shutdown(), server.server_close()))
        return server.server_address[1]

    def test_honest_voice_listener_receives_the_text_once(self):
        received = []

        class Honest(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                nonce = parse_qs(urlsplit(self.path).query)["nonce"][0]
                self._reply(mi.answer_challenge(TOKEN, nonce, PID, "voice"))

            def do_POST(self):
                received.append(self.rfile.read(int(self.headers["Content-Length"])))
                self._reply_raw(b"RIFFwav")

            def _reply(self, obj):
                self._reply_raw(json.dumps(obj).encode())

            def _reply_raw(self, data):
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Content-Type", "audio/wav")
                self.end_headers()
                self.wfile.write(data)

        port = self._serve(Honest)
        status, headers, data = mi.proven_voice_say("127.0.0.1", port, TOKEN, "voice", "/say", b"hello",
                                                    "text/plain", timeout=5, expected_pid=PID)
        self.assertEqual(status, 200)
        self.assertEqual(received, [b"hello"])

    def test_listener_that_replaces_the_child_between_proof_and_post_gets_no_text(self):
        # The first socket answers the challenge correctly, then the connection is closed. A second
        # connection (what an unrelated process taking the port would see) must never be handed the text.
        seen_bodies = []
        attempts = {"n": 0}

        class Swapping(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                attempts["n"] += 1
                nonce = parse_qs(urlsplit(self.path).query)["nonce"][0]
                data = json.dumps(mi.answer_challenge(TOKEN, nonce, PID, "voice")).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                self.close_connection = True   # the proving socket goes away right after the answer

            def do_POST(self):
                seen_bodies.append(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

        port = self._serve(Swapping)

        class SwapAfterProof(http.client.HTTPConnection):
            """Simulates the child being replaced: after the proof, the socket is no longer the proven one."""
            def request(self, method, url, body=None, headers=None, **kw):
                if method == "POST":
                    # The authenticated socket was closed by the peer; a POST on it must not carry the text
                    # to some other listener. Refuse to send it on a dead socket.
                    self.sock = None
                    raise OSError("connection replaced before the private request")
                return super().request(method, url, body=body, headers=headers, **kw)

        with self.assertRaises(OSError):
            mi.proven_voice_say("127.0.0.1", port, TOKEN, "voice", "/say", b"SECRET-TEXT", "text/plain",
                                timeout=5, expected_pid=PID, _connect=SwapAfterProof)
        self.assertEqual(seen_bodies, [], "private text reached a listener without a proven socket")

    def test_wrong_pid_answer_sends_nothing(self):
        bodies = []

        class Wrong(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                nonce = parse_qs(urlsplit(self.path).query)["nonce"][0]
                data = json.dumps(mi.answer_challenge(TOKEN, nonce, PID + 9, "voice")).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                bodies.append(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

        port = self._serve(Wrong)
        with self.assertRaises(mi.IdentityBroken):
            mi.proven_voice_say("127.0.0.1", port, TOKEN, "voice", "/say", b"SECRET", "text/plain",
                                timeout=5, expected_pid=PID)
        self.assertEqual(bodies, [])

    def test_redirect_on_proof_sends_nothing(self):
        bodies = []

        class Redirect(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def do_GET(self):
                self.send_response(302)
                self.send_header("Location", "/elsewhere")
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_POST(self):
                bodies.append(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

        port = self._serve(Redirect)
        with self.assertRaises(mi.IdentityBroken):
            mi.proven_voice_say("127.0.0.1", port, TOKEN, "voice", "/say", b"SECRET", "text/plain",
                                timeout=5, expected_pid=PID)
        self.assertEqual(bodies, [])


class BackendScopeContractTests(unittest.TestCase):
    """The scope the real server answers with must be the one BackendSupervisor.swift demands."""

    def test_server_answers_with_the_scope_the_app_expects(self):
        import os
        import server

        original = server._LAUNCH.get("token")
        server._LAUNCH["token"] = TOKEN
        self.addCleanup(server._LAUNCH.__setitem__, "token", original)
        nonce = mi.new_nonce()
        scope = "backend:" + server._fingerprint(server.HERMES_HOME)

        answer = server.identity_answer(nonce)

        self.assertEqual(answer["scope"], scope)
        self.assertEqual(answer["nonce"], nonce)
        self.assertEqual(answer["pid"], os.getpid())
        self.assertEqual(answer["mac"], mi.identity_mac(TOKEN, nonce, os.getpid(), scope))
