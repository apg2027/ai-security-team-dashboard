"""Pictures for the owner and the agents.

Run: python3 app/test_avatars.py   (local sockets and a temporary folder only)
"""
import http.client
import json
import struct
import tempfile
import threading
import unittest
import zlib
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import avatars
import server


def png(width=2, height=2):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = b"".join(b"\x00" + b"\x10\x20\x30" * width for _ in range(height))
    return (avatars.PNG_SIGNATURE + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


class AvatarTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data = Path(self.tmp.name)
        for patcher in (mock.patch.object(server, "DATA_DIR", self.data), mock.patch.object(server, "GATE_ON", False),
                        mock.patch.object(server, "maybe_refresh_crew")):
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
        connection.request(method, path, body=body, headers={k.replace("_", "-"): v for k, v in headers.items()})
        response = connection.getresponse()
        payload = response.read()
        connection.close()
        return response.status, dict(response.getheaders()), payload

    def upload(self, subject="owner", image=None, **headers):
        status, _, payload = self.call("POST", "/api/avatars/" + subject, body=png() if image is None else image, **headers)
        return status, json.loads(payload)

    def test_owner_picture_round_trip(self):
        status, answer = self.upload()
        self.assertEqual(status, 200)
        status, headers, image = self.call("GET", answer["url"])
        self.assertEqual((status, image), (200, png()))
        self.assertEqual(headers["Content-Type"], "image/png")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")

    def test_an_agent_can_have_a_picture_and_lose_it(self):
        _, answer = self.upload("agents/dev")
        self.assertEqual(self.call("GET", answer["url"])[0], 200)
        self.assertEqual(self.call("DELETE", "/api/avatars/agents/dev")[0], 200)
        self.assertEqual(self.call("GET", answer["url"])[0], 404)

    def test_a_new_picture_gets_a_new_address(self):
        first = self.upload()[1]["url"]
        with mock.patch.object(avatars, "url_for", return_value="/avatars/owner.png?v=2"):
            second = self.upload()[1]["url"]
        self.assertNotEqual(first, second)

    def test_only_a_square_png_is_accepted(self):
        svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        for image in (svg, b"x" * 200, png()[:-4], png(2, 3), png(2000, 2000), b"x" * (avatars.MAX_BYTES + 1)):
            self.assertEqual(self.upload(image=image)[0], 400)
        self.assertFalse((self.data / "avatars" / "owner.png").exists())

    def test_unknown_profiles_and_odd_paths_are_refused(self):
        for subject in ("agents/nobody", "agents/../../etc", "agents/DEV", "agents/", "other"):
            self.assertEqual(self.upload(subject)[0], 404, subject)
        self.assertEqual(self.call("GET", "/avatars/../secret.png")[0], 404)
        self.assertEqual(self.call("GET", "/avatars/agents/%2e%2e.png")[0], 404)

    def test_other_sites_cannot_change_a_picture(self):
        self.assertEqual(self.upload(Sec_Fetch_Site="cross-site")[0], 403)
        self.assertEqual(self.call("DELETE", "/api/avatars/owner", Origin="https://evil.example")[0], 403)

    def test_the_page_learns_the_pictures_before_it_draws(self):
        _, answer = self.upload()
        agent = self.upload("agents/research")[1]
        script = self.call("GET", "/avatars-map.js")[2].decode()
        self.assertIn(json.dumps(answer["url"]), script)
        self.assertIn(json.dumps({"research": agent["url"]}), script)

    def test_with_no_pictures_the_built_in_ones_stay(self):
        status, headers, script = self.call("GET", "/avatars-map.js")
        self.assertEqual(status, 200)
        self.assertIn("javascript", headers["Content-Type"])
        self.assertIn(b"__CUSTOM_PORTRAITS__={}", script)
        self.assertIn(b"__OWNER_AVATAR__=null", script)


if __name__ == "__main__":
    unittest.main()
