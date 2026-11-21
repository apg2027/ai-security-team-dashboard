from http.server import ThreadingHTTPServer
from http.cookies import SimpleCookie
import json
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from unittest.mock import patch

import server
import staging_login
from test_staging_login import ENV, Provider


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class LoginHTTPTests(unittest.TestCase):
    def test_browser_login_api_protection_logout_and_legacy_isolation(self):
        with tempfile.TemporaryDirectory() as directory:
            login = staging_login.LoginService(Path(directory) / 'sessions.db', ENV,
                                               client_factory=Provider)
            class RemoteHandler(server.Handler):
                def setup(self):
                    super().setup()
                    self.client_address = ('198.51.100.10', self.client_address[1])
                def log_message(self, *args):
                    pass
            http = ThreadingHTTPServer(('127.0.0.1', 0), RemoteHandler)
            thread = threading.Thread(target=http.serve_forever, daemon=True)
            thread.start()
            opener = urllib.request.build_opener(NoRedirect())
            base = 'http://127.0.0.1:' + str(http.server_port)
            def request(path, headers=None, method='GET'):
                req = urllib.request.Request(base + path,
                    headers={'Host': staging_login.ORIGIN.split('://')[1], **(headers or {})}, method=method)
                try:
                    response = opener.open(req, timeout=5)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    return response.code, response.headers, response.read()
            try:
                with (patch.dict('os.environ', ENV), patch.object(staging_login, 'service', return_value=login),
                      patch.object(server, 'GATE_ON', True), patch.object(server, 'TOKEN', 'machine-private'),
                      patch.object(server, 'build_state', return_value={'ok': True})):
                    status, headers, _ = request('/', {'Accept': 'text/html'})
                    self.assertEqual(status, 303)
                    self.assertEqual(headers['Location'], '/login')
                    status, headers, body = request('/login')
                    self.assertEqual(status, 200)
                    self.assertIn(b'Sign in with Microsoft', body)
                    self.assertNotIn(b'machine-private', body)
                    self.assertIn("frame-ancestors 'none'", headers['Content-Security-Policy'])
                    self.assertEqual(request('/login.css')[0], 200)
                    for path, auth in [('/api/state', {}), ('/api/state', {'Cookie': 'jmc_auth=machine-private'}),
                                       ('/api/state?k=machine-private', {}),
                                       ('/api/state', {'X-MS-CLIENT-PRINCIPAL-ID': ENV['MPA_LOGIN_ALLOWED_USER_ID']})]:
                        self.assertEqual(request(path, auth)[0], 401)
                    self.assertEqual(request('/api/state', {'X-Auth-Token': 'machine-private'})[0], 200)
                    self.assertEqual(request('/healthz')[0], 200)
                    status, headers, _ = request('/auth/start')
                    self.assertEqual(status, 303)
                    self.assertTrue(headers['Location'].startswith('https://login.microsoftonline.com/'))
                    flow = headers['Set-Cookie'].split(';')[0]
                    self.assertIn('Secure', headers['Set-Cookie'])
                    self.assertIn('HttpOnly', headers['Set-Cookie'])
                    status, headers, _ = request('/auth/callback?state=one-use-state&code=private-code', {'Cookie': flow})
                    self.assertEqual(status, 303)
                    cookies = SimpleCookie()
                    for value in headers.get_all('Set-Cookie'):
                        cookies.load(value)
                    session = staging_login.SESSION_COOKIE + '=' + cookies[staging_login.SESSION_COOKIE].value
                    self.assertEqual(request('/api/state', {'Cookie': session})[0], 200)
                    self.assertEqual(request('/auth/callback?state=one-use-state&code=private-code', {'Cookie': flow})[0], 403)
                    self.assertEqual(request('/api/anything', {'Cookie': session, 'Origin': 'https://attacker.example'}, 'POST')[0], 403)
                    self.assertEqual(request('/logout', {'Cookie': session, 'Origin': 'https://attacker.example'}, 'POST')[0], 403)
                    self.assertEqual(request('/logout', {'Cookie': session, 'Origin': staging_login.ORIGIN}, 'POST')[0], 303)
                    self.assertEqual(request('/api/state', {'Cookie': session})[0], 401)
                    with patch.dict('os.environ', {'MPA_LOGIN_ENABLED': '0'}):
                        self.assertEqual(request('/api/state', {'Cookie': 'jmc_auth=machine-private'})[0], 200)
            finally:
                http.shutdown()
                http.server_close()
                thread.join(2)
