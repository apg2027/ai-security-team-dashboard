"""Admin section switches: what is stored, what the server accepts, and what the dashboard hides.

Run: python3 app/test_dashboard_sections.py   (local sockets only)
"""
import http.client
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import dashboard_sections as sections
import server


class StoreTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)

    def test_everything_starts_on(self):
        self.assertEqual(sections.switched_off(self.data), [])
        self.assertTrue(all(item["enabled"] for item in sections.listing(self.data)))

    def test_a_section_can_go_off_and_back_on(self):
        sections.set_enabled(self.data, "jobsmgr", False)
        self.assertEqual(sections.switched_off(self.data), ["jobsmgr"])
        sections.set_enabled(self.data, "jobsmgr", True)
        self.assertEqual(sections.switched_off(self.data), [])

    def test_pages_the_dashboard_depends_on_cannot_be_switched_off(self):
        for name in ("home", "settings", "admin", "nonsense", None):
            with self.assertRaises(ValueError):
                sections.set_enabled(self.data, name, False)

    def test_enabled_must_be_a_real_boolean(self):
        with self.assertRaises(ValueError):
            sections.set_enabled(self.data, "jobsmgr", "false")

    def test_a_damaged_file_leaves_every_section_on(self):
        for content in ("{not json", "[]", '{"off": "jobsmgr"}'):
            (self.data / "dashboard-sections.json").write_text(content)
            self.assertEqual(sections.switched_off(self.data), [])

    def test_unknown_saved_ids_are_ignored(self):
        (self.data / "dashboard-sections.json").write_text('{"off": ["home", "terminal", "gone"]}')
        self.assertEqual(sections.switched_off(self.data), ["terminal"])

    def test_startup_script_lists_what_is_off(self):
        sections.set_enabled(self.data, "spatial", False)
        self.assertEqual(sections.startup_script(self.data), 'window.__SECTIONS_OFF__=["spatial"];')


class RouteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for patcher in (mock.patch.object(server, "GATE_ON", False),
                        mock.patch.object(server, "DATA_DIR", Path(folder.name))):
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
        names = {"Host": f"127.0.0.1:{self.port}", **headers}
        connection.request(method, path, body=body, headers=names)
        response = connection.getresponse()
        data = response.read().decode("utf-8")
        connection.close()
        return response.status, data

    def post(self, payload, **headers):
        return self.call("POST", "/api/admin/sections", json.dumps(payload), **headers)

    def test_switching_off_reaches_the_listing_and_the_startup_script(self):
        status, _ = self.post({"id": "jobsmgr", "enabled": False})
        self.assertEqual(status, 200)
        listed = json.loads(self.call("GET", "/api/admin/sections")[1])["sections"]
        self.assertFalse(next(item for item in listed if item["id"] == "jobsmgr")["enabled"])
        self.assertIn('["jobsmgr"]', self.call("GET", "/sections-map.js")[1])

    def test_bad_requests_are_refused(self):
        self.assertEqual(self.post({"id": "home", "enabled": False})[0], 400)
        self.assertEqual(self.post({"id": "jobsmgr", "enabled": "no"})[0], 400)
        self.assertEqual(self.post(["jobsmgr"])[0], 400)

    def test_another_site_cannot_change_a_switch(self):
        status, _ = self.post({"id": "jobsmgr", "enabled": False}, Origin="https://evil.example")
        self.assertEqual(status, 403)
        self.assertEqual(sections.switched_off(server.DATA_DIR), [])

    def test_the_admin_files_are_served(self):
        self.assertEqual(self.call("GET", "/admin.js")[0], 200)
        self.assertEqual(self.call("GET", "/admin.css")[0], 200)


if __name__ == "__main__":
    unittest.main()
