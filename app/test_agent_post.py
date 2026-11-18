"""Agents post in their own name through their own chat bots, and only in their own chats."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import agent_post as ap
import connection_runtime as runtime


class AgentPostTests(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        patch = mock.patch.dict(os.environ, {'HERMES_HOME': str(self.home)})
        patch.start()
        self.addCleanup(patch.stop)
        (self.home / '.env').write_text('\n'.join([
            'SLACK_BOT_TOKEN=xoxb-atlas', 'SLACK_HOME_CHANNEL=C1',
            'TEAMS_CLIENT_ID=cid', 'TEAMS_CLIENT_SECRET=secret', 'TEAMS_TENANT_ID=tenant-1', 'TEAMS_HOME_CHANNEL=a:conv',
            'DISCORD_HOME_CHANNEL=99',  # no Discord token: Atlas has no Discord bot
        ]))
        (self.home / 'channel_directory.json').write_text(json.dumps({'platforms': {
            'slack': [{'id': 'C1', 'name': 'crew-atlas'}, {'id': 'D2', 'name': 'mubz25', 'type': 'dm'}]}}))

    def test_only_platforms_with_a_bot_are_offered(self):
        self.assertEqual([r['platform'] for r in ap.available('default')], ['slack', 'teams'])
        self.assertEqual(ap.tool('default')['inputSchema']['properties']['platform']['enum'], ['slack', 'teams'])

    def test_slack_posts_with_the_bot_token_to_the_home_channel(self):
        with mock.patch.object(ap, '_send_slack', return_value=('C1', 'C1', '123.4')) as send, \
             mock.patch.object(ap, 'mirror', return_value=False):
            result = ap.post({'platform': 'slack', 'text': 'Hello from Atlas'}, 'default')
        env, chat, text = send.call_args.args
        self.assertEqual(env['SLACK_BOT_TOKEN'], 'xoxb-atlas')
        self.assertEqual((chat, text), ('C1', 'Hello from Atlas'))
        self.assertFalse(result['saved_to_chat_history'])
        self.assertNotIn('xoxb', json.dumps(result))

    def test_any_named_channel_goes_to_the_platform_and_bad_names_are_refused(self):
        with mock.patch.object(ap, '_send_slack', return_value=('C9', '#general', '1')) as send:
            result = ap.post({'platform': 'slack', 'text': 'hi', 'chat': '#general'}, 'default')
        self.assertEqual(send.call_args.args[1], '#general')
        self.assertEqual((result['chat'], result['chat_name']), ('C9', '#general'))
        with self.assertRaisesRegex(ValueError, 'not a channel'):
            ap.post({'platform': 'slack', 'text': 'hi', 'chat': '../x?y'}, 'default')

    def test_slack_joins_a_public_channel_before_posting(self):
        calls = []
        class Http:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def get(self, url, headers, params):
                return mock.Mock(json=lambda: {'ok': True, 'channels': [{'id': 'C9', 'name': 'general', 'is_member': False}]})
            def post(self, url, headers, json):
                calls.append((url.rsplit('/', 1)[1], json))
                return mock.Mock(json=lambda: {'ok': True, 'ts': '5'})
        with mock.patch.object(ap, '_client', return_value=Http()):
            self.assertEqual(ap._send_slack({'SLACK_BOT_TOKEN': 'x'}, '#general', 'hi'), ('C9', '#general', '5'))
        self.assertEqual([c[0] for c in calls], ['conversations.join', 'chat.postMessage'])
        self.assertEqual(calls[1][1], {'channel': 'C9', 'text': 'hi'})

    def test_post_is_saved_into_the_chat_history(self):
        with mock.patch.object(ap, '_send_teams', return_value=('a:conv', 'a:conv', '7')), \
             mock.patch.object(ap, 'mirror', return_value=True) as saved:
            result = ap.post({'platform': 'teams', 'text': 'hi'}, 'default')
        saved.assert_called_once_with('default', 'teams', 'a:conv', 'hi')
        self.assertTrue(result['saved_to_chat_history'])

    def test_discord_without_a_bot_says_so(self):
        with self.assertRaisesRegex(ValueError, 'no Discord bot'):
            ap.post({'platform': 'discord', 'text': 'hi'}, 'default')

    def test_network_failure_is_reported_as_uncertain(self):
        with mock.patch.object(ap, '_send_teams', side_effect=OSError('down')):
            with self.assertRaisesRegex(ValueError, 'may not have gone through'):
                ap.post({'platform': 'teams', 'text': 'hi'}, 'default')

    def test_specialist_reads_its_own_profile(self):
        prof = self.home / 'profiles' / 'scout'
        prof.mkdir(parents=True)
        (prof / '.env').write_text('DISCORD_BOT_TOKEN=tok\nDISCORD_HOME_CHANNEL=55\n')
        self.assertEqual([r['platform'] for r in ap.available('scout')], ['discord'])
        self.assertTrue(ap.available('scout')[0]['home_channel'])
        with self.assertRaises(ValueError):
            ap.profile_home('../escape')

    def test_runtime_lists_and_routes_the_tool(self):
        with mock.patch.object(runtime, 'profile', 'default'), mock.patch.object(runtime, 'permitted', return_value=[]):
            names = [t['name'] for t in runtime.tools()]
            self.assertEqual(names, ['scylax_post_as_agent'])
            with mock.patch.object(ap, '_send_slack', return_value=('C1', 'C1', '9')), mock.patch.object(ap, 'mirror', return_value=False):
                reply = runtime.handle({'method': 'tools/call', 'params': {
                    'name': 'scylax_post_as_agent', 'arguments': {'platform': 'slack', 'text': 'hi'}}})
        self.assertFalse(reply['isError'])
        self.assertEqual(json.loads(reply['content'][0]['text'])['status'], 'posted')


if __name__ == '__main__':
    unittest.main()
