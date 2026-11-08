"""Warm voice transport: native session continuity, terminal state and safe fallback."""
import io
import json
import urllib.error
import unittest
from pathlib import Path
from unittest import mock

import server
import voice_runtime


def response(*events):
    raw = ''.join('event: %s\ndata: %s\n\n' % (kind, json.dumps(data)) for kind, data in events)
    return io.BytesIO(raw.encode())


class NativeVoiceTests(unittest.TestCase):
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
        with (mock.patch.object(server, 'newest_session', return_value=('existing', 'cli')),
              mock.patch.object(server, '_voice_api_key', return_value='key'),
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
            with (mock.patch.object(server, 'newest_session', return_value=('existing', 'cli')),
                  mock.patch.object(server, '_voice_api_key', return_value='key'),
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
