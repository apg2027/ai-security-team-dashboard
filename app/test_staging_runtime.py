import sqlite3
from pathlib import Path
import tempfile
import unittest

from staging_runtime import snapshot, child_environment, gateway_environment


class SnapshotTests(unittest.TestCase):
    def test_dashboard_login_credentials_do_not_reach_gateway_agents(self):
        env = child_environment(Path('/tmp/stage/.hermes'), Path('/tmp/stage/dashboard'), {
            'MPA_LOGIN_ENABLED': '1', 'MPA_LOGIN_CLIENT_SECRET': 'web-only-secret',
            'MPA_LOGIN_CLIENT_ID': 'web-app', 'GOOGLE_APPLICATION_CREDENTIALS': '/opt/data/model-auth/wif.json',
        })
        self.assertEqual(env['MPA_LOGIN_CLIENT_SECRET'], 'web-only-secret')
        gateway = gateway_environment(env)
        self.assertNotIn('MPA_LOGIN_CLIENT_SECRET', gateway)
        self.assertNotIn('MPA_LOGIN_CLIENT_ID', gateway)
        self.assertNotIn('MPA_LOGIN_ENABLED', gateway)
        self.assertEqual(gateway['GOOGLE_APPLICATION_CREDENTIALS'], '/opt/data/model-auth/wif.json')

    def test_child_environment_uses_only_staging_auth_and_discards_inherited_credentials(self):
        env = child_environment(Path('/tmp/stage/.hermes'), Path('/tmp/stage/dashboard'), {
            'IDENTITY_ENDPOINT': 'http://localhost:123/token', 'IDENTITY_HEADER': 'staging-header',
            'AZURE_CLIENT_ID': 'approved-identity', 'GOOGLE_APPLICATION_CREDENTIALS': '/opt/data/model-auth/wif.json',
            'TELEGRAM_BOT_TOKEN': 'do-not-import', 'OPENAI_API_KEY': 'do-not-import',
            'HERMES_HOME': '/original/hermes', 'JMC_TOKEN': 'dashboard-access',
        })
        self.assertEqual(env['IDENTITY_HEADER'], 'staging-header')
        self.assertEqual(env['HERMES_HOME'], '/tmp/stage/.hermes')
        self.assertEqual(env['HOME'], '/tmp/stage')
        self.assertEqual(env['JMC_NO_TELEGRAM'], '1')
        self.assertNotIn('TELEGRAM_BOT_TOKEN', env)
        self.assertNotIn('OPENAI_API_KEY', env)

    def test_snapshot_backs_up_sqlite_and_excludes_process_state(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'runtime'
            target = Path(directory) / 'persistent'
            source.mkdir()
            (source / 'config.yaml').write_text('platforms: {}')
            (source / 'gateway_state.json').write_text('{}')
            (source / 'gateway.pid').write_text('123')
            (source / 'logs').mkdir()
            (source / 'logs' / 'private.log').write_text('private')
            with sqlite3.connect(source / 'state.db') as db:
                db.execute('PRAGMA journal_mode=WAL')
                db.execute('CREATE TABLE messages (text TEXT)')
                db.execute("INSERT INTO messages VALUES ('persisted')")
                db.commit()
                snapshot(source, target)
            with sqlite3.connect(target / 'state.db') as db:
                self.assertEqual(db.execute('SELECT text FROM messages').fetchone()[0], 'persisted')
            self.assertTrue((target / 'config.yaml').exists())
            self.assertFalse((target / 'gateway.pid').exists())
            self.assertFalse((target / 'gateway_state.json').exists())
            self.assertFalse((target / 'logs').exists())
