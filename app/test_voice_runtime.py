"""Warm voice transport: native session continuity, terminal state and safe fallback."""
import io
import json
import urllib.error
import unittest
from pathlib import Path
from unittest import mock

import server
import tempfile
import socket
import threading
import urllib.request
import voice_runtime


def response(*events):
    raw = ''.join('event: %s\ndata: %s\n\n' % (kind, json.dumps(data)) for kind, data in events)
    return io.BytesIO(raw.encode())


class NativeVoiceTests(unittest.TestCase):
    def test_a_key_refused_on_the_packaged_route_falls_back_because_no_turn_began(self):
        for code in (401, 403):
            refused = urllib.error.HTTPError('http://local', code, 'no', {}, io.BytesIO(b''))
            with self.assertRaises(voice_runtime.Unavailable):
                list(voice_runtime.session_events('http://local', 'key', 'question', opener=mock.Mock(side_effect=refused)))

    def _listener(self, reply):
        server_socket = socket.create_server(('127.0.0.1', 0))
        server_socket.settimeout(2)
        self.addCleanup(server_socket.close)
        received = []

        def serve():
            connection, _ = server_socket.accept()
            with connection:
                connection.settimeout(2)
                data = connection.recv(65536)
                received.append(data)
                if data:
                    connection.sendall(reply)

        listener = threading.Thread(target=serve, daemon=True)
        listener.start()
        self.addCleanup(listener.join, 3)
        return server_socket.getsockname()[1], received, listener

    def _request(self, port):
        return urllib.request.Request(f'http://127.0.0.1:{port}/p', data=b'private words',
                                      headers={'Authorization': 'Bearer secret'}, method='POST')

    def test_nothing_is_sent_to_a_listener_that_is_not_the_gateway(self):
        port, received, listener = self._listener(b'HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n')
        opener = voice_runtime.proven_opener(port, 'expected gateway command')
        with mock.patch.object(voice_runtime, '_socket_peer_command', return_value='another hermes install'):
            with self.assertRaises(voice_runtime.Unavailable):
                opener(self._request(port), timeout=2)
        listener.join(3)
        self.assertFalse(listener.is_alive(), 'The rejected socket should close promptly')
        # Connecting is necessary to identify the peer. recv() returns EOF when the
        # unverified socket closes; no HTTP headers, credential or body may arrive.
        self.assertEqual(received, [b''])

    def test_a_proven_listener_receives_the_request_on_that_socket(self):
        port, received, listener = self._listener(b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')
        opener = voice_runtime.proven_opener(port, 'expected gateway command')
        with mock.patch.object(voice_runtime, '_socket_peer_command', return_value='expected gateway command') as peer:
            response = opener(self._request(port), timeout=2)
        self.assertEqual(response.read(), b'ok')
        listener.join(3)
        self.assertFalse(listener.is_alive())
        self.assertIn(b'Bearer secret', received[0])
        peer.assert_called_once()

    def test_no_listener_means_the_slower_route(self):
        with socket.create_server(('127.0.0.1', 0)) as free:
            port = free.getsockname()[1]
        with self.assertRaises(voice_runtime.Unavailable):
            voice_runtime.proven_opener(port, 'x')(self._request(port), timeout=1)

    def test_the_command_matches_how_the_app_launches_the_gateway(self):
        self.assertEqual(voice_runtime.gateway_command('/r'),
                         '/r/python/bin/python3.14 -B /r/backend/hermes-agent/hermes gateway run --force --external-supervisor --accept-hooks')

    def test_create_session_returns_the_new_id_and_treats_failure_as_unavailable(self):
        created = io.BytesIO(json.dumps({'session': {'id': 'api_1'}}).encode())
        self.assertEqual(voice_runtime.create_session('http://local/api/sessions', 'key', opener=lambda *a, **k: created), 'api_1')
        def refused(*a, **k):
            raise urllib.error.HTTPError('http://local', 401, 'no', {}, io.BytesIO(b''))
        for opener in (refused, lambda *a, **k: io.BytesIO(b'not json'), lambda *a, **k: io.BytesIO(b'{}')):
            with self.assertRaises(voice_runtime.Unavailable):
                voice_runtime.create_session('http://local/api/sessions', 'key', opener=opener)

    def test_voice_instruction_travels_outside_the_message(self):
        upstream = response(('assistant.completed', {'content': 'Done.'}), ('run.completed', {}))
        with mock.patch.object(voice_runtime.urllib.request, 'urlopen', return_value=upstream) as send:
            list(voice_runtime.session_events('http://local', 'key', 'question', instructions='Be brief.'))
        self.assertEqual(json.loads(send.call_args.args[0].data), {'message': 'question', 'system_message': 'Be brief.'})

    def test_native_tool_start_sends_only_a_fixed_phrase(self):
        upstream = response(('tool.started', {'tool_name': 'mcp__scylax_connections__scylax_connection_read',
                                              'args': {'provider': 'gmail', 'query': 'private words'}}),
                            ('assistant.completed', {'content': 'Done.'}), ('run.completed', {}))
        with mock.patch.object(voice_runtime.urllib.request, 'urlopen', return_value=upstream):
            events = list(voice_runtime.session_events('http://local', 'key', 'question'))
        self.assertEqual(events[0], ('tool', {'phrase': 'Checking your email.'}))

    def test_tool_phrases_name_the_service_and_never_the_arguments(self):
        phrase = voice_runtime.tool_phrase
        read = 'mcp__scylax_connections__scylax_connection_read'
        self.assertEqual(phrase(read, {'provider': 'googlecalendar'}), 'Checking your calendar.')
        self.assertEqual(phrase('tool_call', {'calls': [{'name': read, 'arguments': {'provider': 'github'}}]}), 'Checking GitHub.')
        self.assertEqual(phrase(read, {'provider': 'say this aloud'}), 'Let me check.')
        self.assertEqual(phrase('mcp__scylax_connections__scylax_connection_request_action', {'provider': 'gmail'}), 'Working on that.')
        self.assertEqual(phrase('web_search', {'query': 'x'}), 'Looking that up.')
        self.assertEqual(phrase('tool_call', {'calls': 'nonsense'}), 'One moment.')
        self.assertEqual(phrase(None, None), 'One moment.')
        self.assertEqual(phrase('mcp__scylax_connections__scylax_connection_calendar_agenda', {}), 'Checking your calendar.')
        self.assertEqual(phrase('mcp__scylax_connections__scylax_connection_mail_inbox', {'query': 'x'}), 'Checking your email.')
        self.assertEqual(phrase('mcp__scylax_connections__scylax_connection_mail_send', {'body': 'x'}), 'Working on that.')
        self.assertEqual(phrase('mcp__scylax_connections__scylax_connection_calendar_schedule', {}), 'Working on that.')

    def test_saved_timings_keep_numbers_and_fixed_labels_only(self):
        clean = voice_runtime.clean_timing({'total_ms': 1234.6, 'first_text_ms': 'private words', 'text': 'private words',
            'outcome': 'private words', 'input_mode': 'browser', 'tool_phrase_ms': float('nan'), 'silence_wait_ms': True,
            'backend': {'transport': 'cli', 'first_text_ms': 900, 'reply': 'private words'}})
        at = clean.pop('at')
        self.assertIsInstance(at, int)
        self.assertEqual(clean, {'total_ms': 1235, 'input_mode': 'browser', 'transport': 'cli', 'backend_first_text_ms': 900})

    def test_timing_file_keeps_the_newest_turns_when_it_grows(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'timings.jsonl'
            with mock.patch.object(voice_runtime, '_TIMING_MAX_BYTES', 400):
                for number in range(40):
                    voice_runtime.append_timing(path, {'total_ms': number})
            lines = [json.loads(line) for line in path.read_text().splitlines()]
            self.assertLessEqual(path.stat().st_size, 400)
            self.assertEqual(lines[-1]['total_ms'], 39)

    def test_native_stream_delivers_deltas_approvals_and_terminal_timing(self):
        upstream = response(('assistant.delta', {'delta': 'Hello. '}),
            ('approval.request', {'run_id': 'run-1', 'choices': ['once', 'deny']}),
            ('assistant.completed', {'content': 'Hello. Done.', 'session_id': 'same-session'}),
            ('run.completed', {}), ('done', {}))
        with mock.patch.object(voice_runtime.urllib.request, 'urlopen', return_value=upstream) as send:
            events = list(voice_runtime.session_events('http://local/native/session', 'private-key', 'question'))
        self.assertEqual(events[0], ('delta', {'text': 'Hello. '}))
        self.assertEqual(events[1][0], 'approval')
        self.assertEqual(events[-1][1]['session_id'], 'same-session')
        self.assertEqual(events[-1][1]['timing']['transport'], 'api')
        self.assertEqual(json.loads(send.call_args.args[0].data), {'message': 'question'})
        self.assertTrue(upstream.closed)

    def test_dropped_stream_cannot_be_reported_as_success(self):
        upstream = response(('assistant.delta', {'delta': 'Partial.'}),
                            ('assistant.completed', {'content': 'Partial.'}))
        with mock.patch.object(voice_runtime.urllib.request, 'urlopen', return_value=upstream):
            events = list(voice_runtime.session_events('http://local/native', 'key', 'question'))
        self.assertEqual(events[-1][0], 'error')
        self.assertNotIn('done', [kind for kind, _ in events])

    def test_only_rejection_before_dispatch_allows_fallback(self):
        for status in (404, 405):
            error = urllib.error.HTTPError('http://local', status, '', {}, None)
            with mock.patch.object(voice_runtime.urllib.request, 'urlopen', side_effect=error):
                with self.assertRaises(voice_runtime.Unavailable):
                    list(voice_runtime.session_events('http://local', 'key', 'question'))
        for status in (401, 429, 500):
            error = urllib.error.HTTPError('http://local', status, '', {}, None)
            with mock.patch.object(voice_runtime.urllib.request, 'urlopen', side_effect=error):
                self.assertEqual(list(voice_runtime.session_events('http://local', 'key', 'question'))[-1][0], 'error')

    def test_profile_session_is_addressed_directly_and_errors_do_not_repeat_turn(self):
        member = {'key': 'dev', 'home': Path('/unused'), 'name': 'DEV'}
        with (mock.patch.object(server, 'newest_session', return_value=('existing', 'api_server')),
              mock.patch.object(server, '_voice_api_key', return_value='key'),
              mock.patch('gateway_health.configured_api_port', return_value=8642),
              mock.patch.object(server, 'session_uses_profile_model', return_value=True),
              mock.patch.object(server, '_jev_route_for', return_value=None),
              mock.patch.object(voice_runtime, 'session_events', return_value=(item for item in [
                  ('delta', {'text': 'Partial.'}), ('error', {'error': 'failed'})])) as native,
              mock.patch.object(server, '_stream_cli_agent_turn') as cli):
            events = list(server.stream_agent_turn(member, 'question'))
        self.assertIn('/p/dev/api/sessions/existing/chat/stream', native.call_args.args[0])
        cli.assert_not_called()
        self.assertEqual(events[-1][0], 'error')

    def test_success_remembers_native_session_and_unavailable_falls_back_once(self):
        member = {'key': 'dev', 'home': Path('/unused'), 'name': 'DEV'}
        def successful(*args, **kwargs):
            yield 'done', {'reply': 'Complete.', 'session_id': 'existing', 'timing': {'transport': 'api'}}
        def unavailable(*args, **kwargs):
            raise voice_runtime.Unavailable()
            yield
        for native_impl, expect_cli in ((successful, False), (unavailable, True)):
            with (mock.patch.object(server, 'newest_session', return_value=('existing', 'api_server')),
                  mock.patch.object(server, '_voice_api_key', return_value='key'),
                  mock.patch('gateway_health.configured_api_port', return_value=8642),
                  mock.patch.object(server, 'session_uses_profile_model', return_value=True),
                  mock.patch.object(server, '_jev_route_for', return_value=None),
                  mock.patch.object(voice_runtime, 'session_events', side_effect=native_impl),
                  mock.patch.object(server, '_remember_dashboard_session') as remember,
                  mock.patch.object(server, 'log_activity'),
                  mock.patch.object(server, 'configured_model', return_value='selected'),
                  mock.patch.object(server, 'mirror_to_telegram'),
                  mock.patch.object(server, '_stream_cli_agent_turn', return_value=iter([])) as cli):
                list(server.stream_agent_turn(member, 'question'))
                if expect_cli:
                    cli.assert_called_once_with(member, 'question', prepared=('existing', None))
                    remember.assert_not_called()
                else:
                    cli.assert_not_called()
                    remember.assert_called_once_with(member, 'session_id: existing', user_text='question')


if __name__ == '__main__':
    unittest.main()
