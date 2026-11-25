"""Public install assets must work before login.

Run: python3 -m unittest discover -s app -p 'test_pwa.py' -v
Uses an ephemeral local server and a simulated remote client; no live dashboard calls.
"""
from http.server import ThreadingHTTPServer
import hashlib
import json
from pathlib import Path
import struct
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

import server

APP = Path(__file__).resolve().parent


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class PwaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        class RemoteHandler(server.Handler):
            def setup(self):
                super().setup()
                self.client_address = ('198.51.100.10', self.client_address[1])

            def log_message(self, *args):
                pass

        cls.http = ThreadingHTTPServer(('127.0.0.1', 0), RemoteHandler)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join(5)

    def setUp(self):
        for setting in (patch.object(server, 'GATE_ON', True),
                        patch.object(server, 'TOKEN', 'pwa-test-only-token'),
                        patch.dict('os.environ', {'MPA_LOGIN_ENABLED': '0'})):
            setting.start()
            self.addCleanup(setting.stop)
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, path):
        request = urllib.request.Request(
            f'http://127.0.0.1:{self.http.server_port}{path}',
            headers={'Accept': '*/*'})
        try:
            response = self.opener.open(request, timeout=5)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read()

    def test_install_assets_are_public_with_correct_content_types(self):
        assets = {
            '/manifest.webmanifest': 'application/manifest+json',
            '/sw.js': 'application/javascript',
            '/icons/apple-touch-icon.png': 'image/png',
        }
        manifest = json.loads((APP / 'manifest.webmanifest').read_text())
        assets.update({icon['src']: icon['type'] for icon in manifest['icons']})
        for path, content_type in assets.items():
            # Credentials mode omit and cache-busting queries must both work.
            for suffix in ('', '?v=pwa-test'):
                with self.subTest(path=path + suffix):
                    status, headers, body = self.request(path + suffix)
                    self.assertEqual(status, 200)
                    self.assertEqual(headers.get_content_type(), content_type)
                    self.assertEqual(hashlib.sha256(body).digest(),
                                     hashlib.sha256((APP / path.lstrip('/')).read_bytes()).digest())
                    self.assertIsNone(headers.get('Set-Cookie'))

    def test_public_install_assets_do_not_open_private_routes(self):
        for path in ('/', '/index.html', '/api/state', '/styles.css'):
            with self.subTest(path=path):
                self.assertEqual(self.request(path)[0], 401)

    def test_manifest_and_png_dimensions(self):
        manifest = json.loads((APP / 'manifest.webmanifest').read_text())
        self.assertTrue(manifest['name'].strip())
        self.assertEqual(manifest['start_url'], '/')
        self.assertEqual(manifest['display'], 'standalone')
        icons = manifest['icons']
        regular = [icon for icon in icons if 'any' in icon.get('purpose', 'any').split()]
        self.assertTrue({'192x192', '512x512'} <= {icon['sizes'] for icon in regular})
        self.assertTrue(any('maskable' in icon.get('purpose', '').split() for icon in icons))
        for icon in icons:
            with self.subTest(icon=icon['src']):
                self.assertEqual(icon['type'], 'image/png')
                png = (APP / icon['src'].lstrip('/')).read_bytes()
                self.assertEqual(png[:8], b'\x89PNG\r\n\x1a\n')
                self.assertEqual(png[12:16], b'IHDR')
                width, height = struct.unpack('>II', png[16:24])
                self.assertEqual(icon['sizes'], f'{width}x{height}')

    def test_maskable_png_is_distinct_from_regular_png(self):
        self.assertNotEqual(hashlib.sha256((APP / 'icons/icon-maskable-512.png').read_bytes()).hexdigest(),
                            hashlib.sha256((APP / 'icons/icon-512.png').read_bytes()).hexdigest(),
                            'Maskable artwork needs its own safe zone, not a copied regular icon')


if __name__ == '__main__':
    unittest.main()
