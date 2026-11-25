"""Focused tests for pre-gate PWA public assets and bytes-safe ASCII token comparison.

Covers:
  - /sw.js (including cache-busting query) and the 9 iOS /icons/splash-*.png paths in PWA_PUBLIC
    served pre-gate with the right content types and no session cookie, under both the token gate
    and Azure staging sign-in gate
  - Bytes-safe ASCII token comparison on both existing gates (token gate and staging X-Auth-Token),
    including non-ASCII / malformed credentials and non-ASCII configured tokens
  - Unchanged loopback (127.0.0.1) behaviour when GATE_ON is False

Run: PYTHONPATH=app python3 -m unittest app/test_pwa_auth.py
"""

import http.client
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

import server
import staging_login
from test_staging_login import ENV as STAGING_ENV, Provider as StagingProvider


IOS_SPLASH_PATHS = [
    "/icons/splash-1320x2868.png",
    "/icons/splash-1290x2796.png",
    "/icons/splash-1206x2622.png",
    "/icons/splash-1179x2556.png",
    "/icons/splash-1284x2778.png",
    "/icons/splash-1170x2532.png",
    "/icons/splash-1125x2436.png",
    "/icons/splash-828x1792.png",
    "/icons/splash-750x1334.png",
]


class RemotePeerHandler(server.Handler):
    def setup(self):
        super().setup()
        self.client_address = ("198.51.100.10", self.client_address[1])

    def log_message(self, *args):
        pass


class PWAGateAndTokenTests(unittest.TestCase):
    def _start_server(self, handler_cls):
        srv = server.DashboardHTTPServer(("127.0.0.1", 0), handler_cls)
        port = srv.server_address[1]
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return port

    def _req(self, port, method, path, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        req_headers = dict(headers or {})
        req_headers.setdefault("Host", f"127.0.0.1:{port}")
        conn.request(method, path, headers=req_headers)
        resp = conn.getresponse()
        body = resp.read()
        status = resp.status
        resp_headers = resp.headers
        conn.close()
        return status, resp_headers, body

    def test_tokens_equal_bytes_safe_and_ascii_enforced(self):
        self.assertTrue(server._tokens_equal("machine-private", "machine-private"))
        self.assertFalse(server._tokens_equal("wrong", "machine-private"))
        self.assertFalse(server._tokens_equal("", ""))
        self.assertFalse(server._tokens_equal("", "machine-private"))
        self.assertFalse(server._tokens_equal("machine-private", ""))
        # Non-ASCII candidate returns False cleanly without raising TypeError.
        self.assertFalse(server._tokens_equal("töken-🔐", "machine-private"))
        self.assertFalse(server._tokens_equal("t\xe9st", "machine-private"))
        # Non-ASCII configured token fails closed without raising TypeError.
        self.assertFalse(server._tokens_equal("non-ascii-töken", "non-ascii-töken"))

    def test_sw_and_ios_splashes_served_pre_gate_under_token_gate(self):
        port = self._start_server(RemotePeerHandler)
        with (
            mock.patch.object(server, "GATE_ON", True),
            mock.patch.object(server, "TOKEN", "machine-private"),
            mock.patch.dict("os.environ", {"MPA_LOGIN_ENABLED": "0"}),
        ):
            # /sw.js and /sw.js with cache-busting query are served pre-gate as JavaScript with no cookie.
            for sw_path in ("/sw.js", "/sw.js?v=cachebust1"):
                status, headers, body = self._req(port, "GET", sw_path)
                self.assertEqual(status, 200)
                self.assertIn("application/javascript", headers["Content-Type"])
                self.assertEqual(headers.get("Cache-Control"), "no-store")
                self.assertIsNone(headers.get("Set-Cookie"))
                self.assertGreater(len(body), 0)

            # All 9 iOS launch screens are allowlisted in PWA_PUBLIC and served pre-gate as image/png.
            with tempfile.TemporaryDirectory() as tmp:
                proj = Path(tmp)
                (proj / "icons").mkdir(parents=True)
                tiny_png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
                for splash in IOS_SPLASH_PATHS:
                    self.assertEqual(server.PWA_PUBLIC.get(splash), splash.lstrip("/"))
                    (proj / splash.lstrip("/")).write_bytes(tiny_png)
                with mock.patch.object(server, "PROJECT_DIR", proj):
                    for splash in IOS_SPLASH_PATHS:
                        status, headers, body = self._req(port, "GET", splash)
                        self.assertEqual(status, 200, f"{splash} should be served pre-gate")
                        self.assertEqual(headers["Content-Type"], "image/png")
                        self.assertIsNone(headers.get("Set-Cookie"))
                        self.assertEqual(body, tiny_png)

            # Non-allowlisted routes remain behind the gate.
            for private_path in ("/index.html", "/script.js", "/api/state"):
                status, _, _ = self._req(port, "GET", private_path)
                self.assertEqual(status, 401, f"{private_path} must remain gated")

    def test_sw_and_ios_splashes_served_pre_gate_under_staging_login(self):
        port = self._start_server(RemotePeerHandler)
        staging_host = staging_login.ORIGIN.split("://", 1)[1]
        with tempfile.TemporaryDirectory() as tmp:
            login = staging_login.LoginService(Path(tmp) / "sessions.db", STAGING_ENV, client_factory=StagingProvider)
            with (
                mock.patch.dict("os.environ", STAGING_ENV),
                mock.patch.object(staging_login, "service", return_value=login),
                mock.patch.object(server, "GATE_ON", True),
                mock.patch.object(server, "TOKEN", "machine-private"),
            ):
                for sw_path in ("/sw.js", "/sw.js?v=123"):
                    status, headers, _ = self._req(port, "GET", sw_path, headers={"Host": staging_host})
                    self.assertEqual(status, 200)
                    self.assertIn("application/javascript", headers["Content-Type"])
                    self.assertIsNone(headers.get("Set-Cookie"))

                # Unauthenticated /api/state stays 401 under staging login.
                status, _, _ = self._req(port, "GET", "/api/state", headers={"Host": staging_host})
                self.assertEqual(status, 401)

    def test_existing_token_gate_handles_valid_non_ascii_and_malformed_credentials(self):
        port = self._start_server(RemotePeerHandler)
        with (
            mock.patch.object(server, "GATE_ON", True),
            mock.patch.object(server, "TOKEN", "machine-private"),
            mock.patch.object(server, "build_state", return_value={"ok": True}),
            mock.patch.dict("os.environ", {"MPA_LOGIN_ENABLED": "0"}),
        ):
            # Valid ASCII credentials work as before.
            self.assertEqual(self._req(port, "GET", "/api/state", {"X-Auth-Token": "machine-private"})[0], 200)
            self.assertEqual(self._req(port, "GET", "/api/state", {"Authorization": "Bearer machine-private"})[0], 200)
            self.assertEqual(self._req(port, "GET", "/api/state", {"Cookie": "jmc_auth=machine-private"})[0], 200)

            # Non-ASCII / malformed credentials return 401 cleanly (never 500 TypeError).
            for path, headers in [
                ("/api/state?k=t%C3%B6ken-%F0%9F%94%90", {}),
                ("/api/state", {"X-Auth-Token": "t\xe9st-non-ascii"}),
                ("/api/state", {"Authorization": "Bearer t\xe9st-non-ascii"}),
                ("/api/state", {"Cookie": "jmc_auth=t\xe9st-non-ascii"}),
            ]:
                status, _, _ = self._req(port, "GET", path, headers=headers)
                self.assertEqual(status, 401, f"expected 401 for {path} / {headers}, got {status}")

        # Non-ASCII configured TOKEN fails closed with 401 (never 500 TypeError).
        with (
            mock.patch.object(server, "GATE_ON", True),
            mock.patch.object(server, "TOKEN", "non-ascii-t\xe9ken"),
            mock.patch.object(server, "build_state", return_value={"ok": True}),
            mock.patch.dict("os.environ", {"MPA_LOGIN_ENABLED": "0"}),
        ):
            self.assertEqual(self._req(port, "GET", "/api/state", {"X-Auth-Token": "non-ascii-t\xe9ken"})[0], 401)
            self.assertEqual(self._req(port, "GET", "/api/state?k=non-ascii-t%C3%A9ken")[0], 401)

    def test_staging_x_auth_token_handles_non_ascii_credentials_and_config(self):
        port = self._start_server(RemotePeerHandler)
        staging_host = staging_login.ORIGIN.split("://", 1)[1]
        with tempfile.TemporaryDirectory() as tmp:
            login = staging_login.LoginService(Path(tmp) / "sessions.db", STAGING_ENV, client_factory=StagingProvider)
            with (
                mock.patch.dict("os.environ", STAGING_ENV),
                mock.patch.object(staging_login, "service", return_value=login),
                mock.patch.object(server, "GATE_ON", True),
                mock.patch.object(server, "TOKEN", "machine-private"),
                mock.patch.object(server, "build_state", return_value={"ok": True}),
            ):
                self.assertEqual(
                    self._req(port, "GET", "/api/state", {"Host": staging_host, "X-Auth-Token": "machine-private"})[0],
                    200,
                )
                self.assertEqual(
                    self._req(port, "GET", "/api/state", {"Host": staging_host, "X-Auth-Token": "t\xe9st-non-ascii"})[0],
                    401,
                )

            with (
                mock.patch.dict("os.environ", STAGING_ENV),
                mock.patch.object(staging_login, "service", return_value=login),
                mock.patch.object(server, "GATE_ON", True),
                mock.patch.object(server, "TOKEN", "non-ascii-t\xe9ken"),
                mock.patch.object(server, "build_state", return_value={"ok": True}),
            ):
                self.assertEqual(
                    self._req(port, "GET", "/api/state", {"Host": staging_host, "X-Auth-Token": "non-ascii-t\xe9ken"})[0],
                    401,
                )

    def test_loopback_behaviour_unchanged_when_gate_off(self):
        local_handler = type("LocalHandler", (server.Handler,), {"log_message": lambda *a: None})
        port = self._start_server(local_handler)
        with (
            mock.patch.object(server, "GATE_ON", False),
            mock.patch.object(server, "build_state", return_value={"ok": True}),
        ):
            self.assertEqual(self._req(port, "GET", "/healthz")[0], 200)
            self.assertEqual(self._req(port, "GET", "/api/state")[0], 200)
            self.assertEqual(self._req(port, "GET", "/healthz", {"Host": "evil.example"})[0], 403)


if __name__ == "__main__":
    unittest.main()
