"""Other web pages must not be able to reach the dashboard server, which has no login on loopback.

Run: python3 app/test_request_guard.py   (local sockets only)
"""
import http.client
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest import mock

import server


class RequestGuardTests(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(server, "GATE_ON", False)
        patcher.start()
        self.addCleanup(patcher.stop)
        handler = type("H", (server.Handler,), {"log_message": lambda *a: None})
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def status(self, method, path, **headers):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        names = {key.replace("_", "-"): value for key, value in headers.items()}
        names.setdefault("Host", f"127.0.0.1:{self.port}")
        connection.request(method, path, body=b"{}" if method == "POST" else None, headers=names)
        response = connection.getresponse()
        response.read()
        connection.close()
        return response.status

    def test_local_addresses_are_served(self):
        self.assertEqual(self.status("GET", "/healthz"), 200)
        self.assertEqual(self.status("GET", "/healthz", Host=f"localhost:{self.port}"), 200)
        self.assertEqual(self.status("GET", "/healthz", Host="localhost"), 200)

    def test_a_rebound_hostname_is_refused(self):
        self.assertEqual(self.status("GET", "/healthz", Host=f"evil.example:{self.port}"), 403)
        self.assertEqual(self.status("POST", "/api/none", Host="evil.example"), 403)

    def test_a_post_from_another_site_is_refused(self):
        self.assertEqual(self.status("POST", "/api/none", Origin="https://evil.example"), 403)
        self.assertEqual(self.status("POST", "/api/none", Origin="null"), 403)
        self.assertEqual(self.status("POST", "/api/none", Sec_Fetch_Site="cross-site"), 403)

    def test_a_same_origin_post_reaches_the_route(self):
        origin = f"http://127.0.0.1:{self.port}"
        self.assertNotEqual(self.status("POST", "/api/none", Origin=origin), 403)
        self.assertNotEqual(self.status("POST", "/api/none"), 403)

    def test_azure_deploys_are_off_by_default(self):
        origin = f"http://127.0.0.1:{self.port}"
        with mock.patch.object(server, "trigger_azure_deploy") as deploy:
            self.assertEqual(self.status("POST", "/api/deploy/trigger", Origin=origin), 403)
        deploy.assert_not_called()


if __name__ == "__main__":
    unittest.main()
