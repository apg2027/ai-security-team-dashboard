"""Spatial mode, server side: the static routes, the vitals feed and the document save/download
routes it uses. Real handler, temporary content folder, no network.

Run: python3 app/test_spatial_server.py
"""
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import server


def start(gate=False, authed=True, content=None):
    handler = type("H", (server.Handler,), {"log_message": lambda *a: None, "_authed": lambda self: authed})
    patches = [patch.object(server, "GATE_ON", gate)]
    if content is not None:
        patches.append(patch.object(server, "CONTENT_DIR", content))
    for p in patches:
        p.start()
    http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    http.daemon_threads = True
    threading.Thread(target=http.serve_forever, daemon=True).start()

    def stop():
        http.shutdown()
        http.server_close()
        for p in patches:
            p.stop()

    def req(path, method="GET", data=None, headers=None):
        r = urllib.request.Request(f"http://127.0.0.1:{http.server_port}{path}", method=method, data=data, headers=headers or {})
        try:
            with urllib.request.urlopen(r) as x:
                return x.status, dict(x.headers), x.read()
        except urllib.error.HTTPError as e:
            with e:
                return e.code, dict(e.headers), e.read()
    return req, stop


class SpatialRoutes(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.content = Path(self.tmp.name)
        self.req, self.stop = start(content=self.content)

    def tearDown(self):
        self.stop()
        self.tmp.cleanup()

    def test_static_files_have_the_right_types(self):
        for path, kind in [("/spatial/holo.js", "javascript"), ("/spatial/holo-pop.js", "javascript"), ("/spatial/holo.css", "css"),
                           ("/lib/mediapipe/vision_bundle.mjs", "javascript"),
                           ("/lib/mediapipe/wasm/vision_wasm_internal.wasm", "application/wasm"),
                           ("/lib/mediapipe/hand_landmarker.task", "octet-stream")]:
            status, headers, body = self.req(path)
            self.assertEqual(status, 200, path)
            self.assertIn(kind, headers["Content-Type"], path)
            self.assertTrue(body, path)

    def test_the_heavy_bundle_is_cached_and_scripts_are_not(self):
        _, heavy, _ = self.req("/lib/mediapipe/vision_bundle.mjs")
        self.assertIn("max-age", heavy["Cache-Control"])
        status, _, _ = self.req("/lib/mediapipe/vision_bundle.mjs", headers={"If-None-Match": heavy["ETag"]})
        self.assertEqual(status, 304)
        _, light, _ = self.req("/spatial/holo.js")
        self.assertEqual(light["Cache-Control"], "no-store")

    def test_nothing_outside_the_two_folders_is_reachable(self):
        for path in ["/spatial/../server.py", "/spatial/..%2fserver.py", "/spatial/%2e%2e/server.py",
                     "/lib/mediapipe/../../server.py", "/lib/mediapipe/wasm/..%2f..%2f..%2fserver.py",
                     "/spatial/", "/spatial/nope.js", "/lib/other/x.js"]:
            status, _, body = self.req(path)
            self.assertIn(status, (400, 404), path)
            self.assertNotIn(b"ThreadingHTTPServer", body, path)

    def test_health_has_the_shape_the_vitals_card_reads(self):
        status, _, body = self.req("/api/health")
        self.assertEqual(status, 200)
        h = json.loads(body)
        for key in ("cpu", "memory", "disk", "network", "processes", "host", "diagnostics", "history", "connections", "volumes"):
            self.assertIn(key, h)
        self.assertIn("pct", h["cpu"])
        self.assertIsInstance(h["processes"]["top"], list)
        self.assertGreater(h["diagnostics"]["checks"], 0)
        self.assertTrue(any(i["name"].startswith("Agent ") for i in h["diagnostics"]["items"]), "the crew is checked")

    def test_a_note_is_filed_read_and_downloaded(self):
        status, _, body = self.req("/api/content/save", "POST", json.dumps({"title": "Launch plan", "text": "Ship **Friday**."}).encode(),
                                   {"Content-Type": "application/json"})
        self.assertEqual(status, 200)
        saved = json.loads(body)
        self.assertEqual(saved["agent"], "you")
        self.assertTrue((self.content / "you" / saved["file"]).read_text().startswith("# Launch plan"))
        status, _, body = self.req(f"/api/content/read?agent=you&file={saved['file']}")
        self.assertEqual(json.loads(body)["title"], "Launch plan")
        status, headers, body = self.req(f"/api/content/download?agent=you&file={saved['file']}")
        self.assertEqual(status, 200)
        self.assertIn("attachment", headers["Content-Disposition"])
        self.assertIn(b"Ship **Friday**.", body)
        # same title twice never overwrites
        _, _, body2 = self.req("/api/content/save", "POST", json.dumps({"title": "Launch plan", "text": "Second."}).encode())
        self.assertNotEqual(json.loads(body2)["file"], saved["file"])

    def test_save_and_download_refuse_bad_input(self):
        self.assertEqual(self.req("/api/content/save", "POST", b'{"title":"","text":""}')[0], 400)
        self.assertEqual(self.req("/api/content/save", "POST", b"not json")[0], 400)
        self.assertEqual(self.req("/api/content/save", "POST", b'{"title":"x","text":"y"}', {"Origin": "http://evil.example"})[0], 403)
        self.assertEqual(self.req("/api/content/save", "POST", json.dumps({"title": "x", "text": "y" * 200_001}).encode())[0], 413)
        self.assertEqual(self.req("/api/content/download?agent=you&file=..%2f..%2fserver.py")[0], 400)
        self.assertEqual(self.req("/api/content/download?agent=nobody&file=a.md")[0], 400)
        self.assertEqual(self.req("/api/content/download?agent=you&file=missing.md")[0], 404)
        self.assertEqual(list(self.content.rglob("*.md")), [], "a refused save wrote nothing")


class SpatialGate(unittest.TestCase):
    def test_the_token_gate_covers_every_spatial_route(self):
        req, stop = start(gate=True, authed=False)
        try:
            for path in ["/spatial/holo.js", "/lib/mediapipe/vision_bundle.mjs", "/lib/mediapipe/wasm/vision_wasm_internal.wasm",
                         "/api/health", "/api/content/download?agent=you&file=a.md"]:
                self.assertEqual(req(path)[0], 401, path)
            self.assertEqual(req("/api/content/save", "POST", b'{"title":"a","text":"b"}')[0], 401)
        finally:
            stop()


if __name__ == "__main__":
    unittest.main(verbosity=1)
