"""Jobs Manager's proxy to its API and its static files. There is deliberately no sign-in.

Run: python3 app/test_jobsmgr_bridge.py   (local sockets only; the upstream is a stub)
"""
import http.client
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import jobsmgr_bridge as bridge
import server


class Upstream(BaseHTTPRequestHandler):
    """Records what the bridge sends, and answers by path."""
    seen = []

    def log_message(self, *args):
        pass

    def answer(self):
        length = int(self.headers.get("Content-Length") or 0)
        Upstream.seen.append((self.command, self.path, dict(self.headers.items()), self.rfile.read(length)))
        status, headers, body = 200, [("Content-Type", "application/json"), ("Set-Cookie", "a=b")], b'{"ok":true}'
        if "refused" in self.path:
            status = 401
        elif "moved" in self.path:
            status, headers, body = 307, [("Location", "/base/api/v1/jobs/")], b""
        elif "escape" in self.path:
            status, headers, body = 307, [("Location", "https://evil.example/x")], b""
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = answer


class BridgeTests(unittest.TestCase):
    def setUp(self):
        Upstream.seen = []
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.static = Path(self.tmp.name) / "static"
        (self.static / "dashboard").mkdir(parents=True)
        (self.static / "dashboard" / "index.html").write_text("<p>jobs</p>")
        (self.static / "404.html").write_text("missing")
        (Path(self.tmp.name) / "secret.txt").write_text("outside")

        self.upstream = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        threading.Thread(target=self.upstream.serve_forever, daemon=True).start()
        self.addCleanup(self.upstream.server_close)
        self.addCleanup(self.upstream.shutdown)

        for patcher in (
            mock.patch.object(bridge, "API_BASE", f"http://127.0.0.1:{self.upstream.server_address[1]}/base"),
            mock.patch.object(bridge, "STATIC_ROOT", self.static),
            mock.patch.object(bridge, "_healthy", return_value=True),
            mock.patch.object(bridge, "BACKEND_DIR", Path(self.tmp.name) / "backend"),
            mock.patch.object(bridge, "MANAGED_BACKEND", True),
            mock.patch.object(bridge.subprocess, "Popen"),
            mock.patch.dict(os.environ, {"JMC_DATA_DIR": self.tmp.name}),
            mock.patch.object(server, "GATE_ON", False),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

        handler = type("H", (server.Handler,), {"log_message": lambda *a: None})
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def call(self, method, path, body=None, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        names = {key.replace("_", "-"): value for key, value in headers.items()}
        connection.request(method, path, body=body, headers=names)
        response = connection.getresponse()
        payload = response.read()
        connection.close()
        return response.status, dict(response.getheaders()), payload

    # ---- proxy ------------------------------------------------------------
    def test_requests_are_forwarded_without_browser_credentials(self):
        status, headers, payload = self.call("PATCH", "/api/jobsmgr/v1/profile/?a=1", body=b'{"x":1}',
                                             Cookie="jmc_auth=dashboard", Authorization="Bearer browser",
                                             Content_Type="application/json")
        self.assertEqual((status, payload), (200, b'{"ok":true}'))
        method, path, sent, body = Upstream.seen[0]
        self.assertEqual((method, path, body), ("PATCH", "/base/api/v1/profile/?a=1", b'{"x":1}'))
        self.assertNotIn("Authorization", sent)
        self.assertNotIn("Cookie", sent)
        self.assertNotIn("Set-Cookie", headers)

    def test_every_write_method_is_routed(self):
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            self.assertEqual(self.call(method, "/api/jobsmgr/v1/reminders/1", body=b"{}")[0], 200, method)

    def test_only_the_product_api_is_reachable(self):
        for path in ("/api/jobsmgr/v1/alfred/link", "/api/jobsmgr/v1/alfred", "/api/jobsmgr/v2/jobs",
                     "/api/jobsmgr/v1/a/../../x", "/api/jobsmgr/v1//jobs"):
            self.assertEqual(self.call("GET", path)[0], 404, path)
        self.assertEqual(Upstream.seen, [])

    def test_an_api_that_demands_a_login_is_explained(self):
        status, _, payload = self.call("GET", "/api/jobsmgr/v1/refused")
        self.assertEqual(status, 503)
        self.assertIn("requires a sign-in", json.loads(payload)["detail"])

    def test_redirects_stay_on_this_server(self):
        status, headers, _ = self.call("GET", "/api/jobsmgr/v1/moved")
        self.assertEqual((status, headers["Location"]), (307, "/api/jobsmgr/v1/jobs/"))
        self.assertEqual(self.call("GET", "/api/jobsmgr/v1/escape")[0], 502)

    def test_an_oversized_upload_is_refused(self):
        self.assertEqual(self.call("POST", "/api/jobsmgr/v1/x", Content_Length=str(bridge.MAX_BODY + 1))[0], 413)

    def test_slow_operations_get_time_to_finish(self):
        self.assertGreaterEqual(bridge._timeout("POST", "/api/v1/scan/score"), 120)
        self.assertEqual(bridge._timeout("POST", "/api/v1/tailor/execute"), 300)
        self.assertEqual(bridge._timeout("GET", "/api/v1/jobs/"), 15)

    def test_an_unreachable_api_is_reported(self):
        with mock.patch.object(bridge, "API_BASE", "http://127.0.0.1:1/base"):
            self.assertEqual(self.call("GET", "/api/jobsmgr/v1/jobs")[0], 502)

    # ---- guards -----------------------------------------------------------
    def test_other_sites_are_refused(self):
        self.assertEqual(self.call("GET", "/api/jobsmgr/v1/jobs", Sec_Fetch_Site="cross-site")[0], 403)
        self.assertEqual(self.call("PATCH", "/api/jobsmgr/v1/jobs", Origin="https://evil.example")[0], 403)
        self.assertEqual(self.call("GET", "/api/jobsmgr/v1/jobs", Host="evil.example")[0], 403)
        self.assertEqual(Upstream.seen, [])

    def test_patch_and_put_exist_only_for_jobs_manager(self):
        self.assertEqual(self.call("PATCH", "/api/state")[0], 404)
        self.assertEqual(self.call("PUT", "/api/state")[0], 404)

    def test_a_remote_deployment_has_it_switched_off(self):
        with mock.patch.object(server, "GATE_ON", True), mock.patch.object(server.Handler, "_gate", return_value=True):
            self.assertEqual(self.call("GET", "/api/jobsmgr/v1/jobs")[0], 503)
            self.assertFalse(json.loads(self.call("GET", "/auth/jobsmgr/status")[2])["available"])
        self.assertEqual(Upstream.seen, [])

    def test_the_sign_in_routes_are_gone(self):
        for path in ("/auth/jobsmgr/login", "/auth/jobsmgr/callback", "/auth/jobsmgr/logout", "/auth/jobsmgr/me"):
            self.assertEqual(self.call("GET", path)[0], 404, path)

    # ---- static -----------------------------------------------------------
    def test_pages_are_served_and_only_embeddable_here(self):
        status, headers, payload = self.call("GET", "/jobsmgr/dashboard/")
        self.assertEqual((status, payload), (200, b"<p>jobs</p>"))
        self.assertEqual(headers["X-Frame-Options"], "SAMEORIGIN")

    def test_pages_can_be_prefetched_with_head(self):
        status, headers, payload = self.call("HEAD", "/jobsmgr/dashboard/")
        self.assertEqual((status, payload), (200, b""))
        self.assertEqual(headers["Content-Length"], "11")

    def test_head_is_only_for_jobs_manager(self):
        self.assertEqual(self.call("HEAD", "/")[0], 404)

    def test_a_missing_page_is_a_404(self):
        self.assertEqual(self.call("GET", "/jobsmgr/nope/")[0], 404)

    def test_files_outside_the_build_are_unreachable(self):
        for path in ("/jobsmgr/../secret.txt", "/jobsmgr/%2e%2e/secret.txt", "/jobsmgr/%2e%2e%2fsecret.txt"):
            self.assertNotIn(b"outside", self.call("GET", path)[2], path)

    def status(self):
        return json.loads(self.call("GET", "/auth/jobsmgr/status")[2])

    def install_backend(self):
        python = bridge.BACKEND_DIR / "venv" / "bin" / "python"
        python.parent.mkdir(parents=True)
        python.write_text("")
        bridge.subprocess.Popen.return_value.poll.return_value = None

    def test_status_reports_the_build(self):
        self.assertTrue(self.status()["built"])

    # ---- local backend ----------------------------------------------------
    def test_a_running_backend_is_left_alone(self):
        self.assertTrue(self.status()["backend"])
        bridge.subprocess.Popen.assert_not_called()

    def test_a_stopped_backend_is_started_detached(self):
        self.install_backend()
        bridge._healthy.side_effect = [False, False, True]
        self.assertTrue(self.status()["backend"])
        bridge.subprocess.Popen.assert_called_once()
        command, options = bridge.subprocess.Popen.call_args
        self.assertTrue(command[0][1].endswith("jobsmgr_local_api.py"))
        self.assertTrue(options["start_new_session"])

    def test_a_missing_checkout_is_reported(self):
        bridge._healthy.return_value = False
        self.assertFalse(self.status()["backend"])
        bridge.subprocess.Popen.assert_not_called()

    def test_a_crashed_start_is_reported(self):
        self.install_backend()
        bridge._healthy.return_value = False
        bridge.subprocess.Popen.return_value.poll.return_value = 1
        self.assertFalse(self.status()["backend"])

    def test_another_api_is_never_started_for(self):
        self.install_backend()
        bridge._healthy.return_value = False
        with mock.patch.object(bridge, "MANAGED_BACKEND", False):
            self.assertFalse(self.status()["backend"])
        bridge.subprocess.Popen.assert_not_called()

    def test_a_remote_deployment_never_starts_it(self):
        self.install_backend()
        bridge._healthy.return_value = False
        with mock.patch.object(server, "GATE_ON", True), mock.patch.object(server.Handler, "_gate", return_value=True):
            self.assertFalse(self.status()["backend"])
        bridge.subprocess.Popen.assert_not_called()


if __name__ == "__main__":
    unittest.main()
