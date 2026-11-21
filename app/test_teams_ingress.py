import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

import server
import teams_ingress


class TeamsIngressTests(unittest.TestCase):
    def test_teams_jwt_is_forwarded_to_adapter_without_dashboard_auth(self):
        received = []
        class Adapter(BaseHTTPRequestHandler):
            def do_POST(self):
                received.append((self.path, self.headers.get('Authorization'),
                                 self.headers.get('Cookie'), self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(401)
                self.send_header('Content-Length', '0')
                self.end_headers()
            def log_message(self, *args):
                pass
        adapter = ThreadingHTTPServer(('127.0.0.1', 0), Adapter)
        handler = type('QuietHandler', (server.Handler,), {'log_message': lambda *args: None})
        dashboard = ThreadingHTTPServer(('127.0.0.1', 0), handler)
        threads = [threading.Thread(target=x.serve_forever, daemon=True) for x in (adapter, dashboard)]
        for thread in threads:
            thread.start()
        try:
            with (patch.dict('os.environ', {'MPA_STAGING_TEAMS_WEBHOOK': '1'}),
                  patch.object(teams_ingress, 'ADAPTER_PORT', adapter.server_port),
                  patch.object(server.Handler, '_authed', return_value=False),
                  patch.object(server, 'GATE_ON', True)):
                base = 'http://127.0.0.1:' + str(dashboard.server_port)
                for authorization, expected in [('', 401), ('Bearer invalid-teams-jwt', 401)]:
                    request = urllib.request.Request(base + '/api/messages', data=b'{}',
                        headers={'Content-Type': 'application/json', 'Authorization': authorization,
                                 'Cookie': 'jmc_auth=private-dashboard-cookie'})
                    with self.assertRaises(urllib.error.HTTPError) as error:
                        urllib.request.urlopen(request, timeout=5)
                    self.assertEqual(error.exception.code, expected)
                    error.exception.close()
                self.assertEqual(received, [('/api/messages', 'Bearer invalid-teams-jwt', None, b'{}')])
                for headers, expected in [({'Content-Length': '1048577'}, 413),
                                          ({'Content-Length': '2', 'Content-Type': 'text/plain'}, 415)]:
                    request = urllib.request.Request(base + '/api/messages', data=b'{}',
                        headers={'Authorization': 'Bearer fake', **headers})
                    with self.assertRaises(urllib.error.HTTPError) as error:
                        urllib.request.urlopen(request, timeout=5)
                    self.assertEqual(error.exception.code, expected)
                    error.exception.close()
                self.assertEqual(len(received), 1)
        finally:
            for http in (dashboard, adapter):
                http.shutdown()
                http.server_close()
            for thread in threads:
                thread.join(2)
