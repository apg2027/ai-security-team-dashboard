import json
from pathlib import Path
import tempfile
import unittest

import yaml

from staging_channels import configure_channels


class SeparateCredentialTests(unittest.TestCase):
    def test_teams_may_share_a_tenant_but_not_a_client_identity_or_secret(self):
        import runpy
        script = Path(__file__).resolve().parents[1] / 'scripts/stage-staging-channels.py'
        validate = runpy.run_path(str(script))['validate_credentials']
        original = {'TEAMS_CLIENT_ID': 'original-app', 'TEAMS_CLIENT_SECRET': 'original-secret',
                    'TEAMS_TENANT_ID': 'same-work-tenant'}
        staging = {'TEAMS_CLIENT_ID': 'staging-app', 'TEAMS_CLIENT_SECRET': 'staging-secret',
                   'TEAMS_TENANT_ID': 'same-work-tenant'}
        validate('teams', staging, [original])
        for key in ('TEAMS_CLIENT_ID', 'TEAMS_CLIENT_SECRET'):
            with self.subTest(key=key), self.assertRaises(ValueError):
                validate('teams', {**staging, key: original[key]}, [original])


class StagingChannelTests(unittest.TestCase):
    def test_default_disables_channels_and_drops_inherited_tokens(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            (home / 'config.yaml').write_text('model: {default: keep-model}\nplatforms: {telegram: {enabled: true}}')
            env = {'TELEGRAM_BOT_TOKEN': 'original-secret', 'JMC_NO_TELEGRAM': '1'}
            configure_channels(home, home / 'missing.json', env, {})
            cfg = yaml.safe_load((home / 'config.yaml').read_text())
            self.assertFalse(cfg['platforms']['telegram']['enabled'])
            self.assertNotIn('TELEGRAM_BOT_TOKEN', env)
            self.assertEqual(cfg['model']['default'], 'keep-model')

    def test_explicit_staging_credentials_enable_only_selected_adapter_and_routes(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            (home / 'config.yaml').write_text('platforms: {api_server: {enabled: true}}')
            (home / 'profiles' / 'watch').mkdir(parents=True)
            path = home / 'channels.json'
            path.write_text(json.dumps({'version': 1, 'channels': {'telegram': {
                'enabled': True, 'allowed_users': '123', 'routes': [
                    {'chat_id': '-100123', 'thread_id': '7', 'profile': 'watch'}]}}}))
            env = {'JMC_NO_TELEGRAM': '1'}
            configure_channels(home, path, env, {'MPA_CHANNEL_TELEGRAM_BOT_TOKEN': 'staging-secret'})
            cfg = yaml.safe_load((home / 'config.yaml').read_text())
            self.assertTrue(cfg['platforms']['telegram']['enabled'])
            self.assertTrue(cfg['platforms']['api_server']['enabled'])
            self.assertFalse(cfg['platforms']['slack']['enabled'])
            self.assertEqual(cfg['gateway']['profile_routes'][0]['profile'], 'watch')
            self.assertEqual(env['TELEGRAM_BOT_TOKEN'], 'staging-secret')
            self.assertEqual(env['TELEGRAM_ALLOWED_USERS'], '123')
            self.assertEqual(env['JMC_NO_TELEGRAM'], '1')  # dashboard never becomes a second bot consumer
            self.assertNotIn('staging-secret', (home / 'config.yaml').read_text())

    def test_incomplete_credentials_or_missing_allowlist_cannot_enable_adapter(self):
        for entry, credentials in [
            ({'enabled': True, 'allowed_users': '123'}, {}),
            ({'enabled': True, 'allowed_users': ''}, {'MPA_CHANNEL_TELEGRAM_BOT_TOKEN': 'secret'}),
            ({'enabled': True, 'allowed_users': '*'}, {'MPA_CHANNEL_TELEGRAM_BOT_TOKEN': 'secret'}),
        ]:
            with self.subTest(entry=entry), tempfile.TemporaryDirectory() as directory:
                home = Path(directory)
                path = home / 'channels.json'
                path.write_text(json.dumps({'version': 1, 'channels': {'telegram': entry}}))
                with self.assertRaises(ValueError):
                    configure_channels(home, path, {}, credentials)
                self.assertFalse((home / 'config.yaml').exists())

    def test_route_to_unknown_profile_is_rejected_before_writing_config(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            path = home / 'channels.json'
            path.write_text(json.dumps({'version': 1, 'channels': {'telegram': {
                'enabled': True, 'allowed_users': '123',
                'routes': [{'chat_id': '-100123', 'profile': '../../original'}]}}}))
            with self.assertRaises(ValueError):
                configure_channels(home, path, {}, {'MPA_CHANNEL_TELEGRAM_BOT_TOKEN': 'secret'})
            self.assertFalse((home / 'config.yaml').exists())
