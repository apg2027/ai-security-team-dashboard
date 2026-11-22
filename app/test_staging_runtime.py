import sqlite3
from pathlib import Path
import tempfile
import unittest

from staging_runtime import snapshot, child_environment, gateway_environment, persistent_composio


class SnapshotTests(unittest.TestCase):
    def test_restored_staging_connections_keep_their_shared_state_paths(self):
        import yaml
        from staging_runtime import restore_connection_environment
        with tempfile.TemporaryDirectory() as directory:
            home=Path(directory)/'hermes';dashboard=Path(directory)/'dashboard'
            for profile in ('default','dev'):
                folder=home if profile=='default' else home/'profiles'/profile
                folder.mkdir(parents=True)
                config={'model':{'default':'unchanged'},'mcp_servers':{
                    'scylax-connections':{'command':'python','args':['/opt/jarvis/app/connection_runtime.py',profile]},
                    'other':{'command':'original','env':{'UNCHANGED':'yes'}}}}
                (folder/'config.yaml').write_text(yaml.safe_dump(config))
            restore_connection_environment(home,dashboard)
            for profile in ('default','dev'):
                folder=home if profile=='default' else home/'profiles'/profile
                config=yaml.safe_load((folder/'config.yaml').read_text())
                env=config['mcp_servers']['scylax-connections']['env']
                self.assertEqual(env['HERMES_HOME'],str(home))
                self.assertEqual(env['JMC_DATA_DIR'],str(dashboard))
                self.assertTrue(env['SCYLAX_NATIVE_KEY'])
                self.assertNotIn('IDENTITY_HEADER',env)
                self.assertEqual(config['model'],{'default':'unchanged'})
                self.assertEqual(config['mcp_servers']['other'],{'command':'original','env':{'UNCHANGED':'yes'}})

    def test_staging_composio_session_survives_snapshot_and_restore(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            runtime = root / 'runtime'
            dashboard = runtime / 'dashboard'
            dashboard.mkdir(parents=True)
            persistent_composio(runtime, dashboard)
            (runtime / '.composio' / 'user_data.json').write_text('staging-only-session')
            snapshot(dashboard, root / 'saved')
            restored = root / 'next'
            restored.mkdir()
            import shutil
            shutil.copytree(root / 'saved', restored / 'dashboard')
            persistent_composio(restored, restored / 'dashboard')
            self.assertEqual((restored / '.composio' / 'user_data.json').read_text(), 'staging-only-session')
            persistent_composio(restored, restored / 'dashboard')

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

    def test_child_environment_forwards_connection_config_and_isolates_voice_keys_to_dashboard(self):
        env = child_environment(Path('/tmp/stage/.hermes'), Path('/tmp/stage/dashboard'), {
            'SCYLAX_KEY_VAULT': 'mpa-staging-kv',
            'SCYLAX_KEY_VAULT_CLIENT_ID': 'vault-only-identity',
            'SCYLAX_ADO_CLIENT_ID': 'devops-only-identity',
            'SCYLAX_SECRETS': 'azure-keyvault',
            'SCYLAX_ADO_AUTH': 'identity',
            'OBSIDIAN_VAULT_PATH': '/opt/obsidian-vault',
            'GOOGLE_TTS_API_KEY': 'staging-google-tts-key',
            'ELEVENLABS_API_KEY': 'staging-el-key',
            'VAULT_TOKEN': 'do-not-forward',
            'TELEGRAM_BOT_TOKEN': 'do-not-forward',
        })
        self.assertEqual(env['SCYLAX_KEY_VAULT'], 'mpa-staging-kv')
        self.assertEqual(env['SCYLAX_KEY_VAULT_CLIENT_ID'], 'vault-only-identity')
        self.assertEqual(env['SCYLAX_ADO_CLIENT_ID'], 'devops-only-identity')
        self.assertEqual(env['SCYLAX_SECRETS'], 'azure-keyvault')
        self.assertEqual(env['SCYLAX_ADO_AUTH'], 'identity')
        self.assertEqual(env['OBSIDIAN_VAULT_PATH'], '/opt/obsidian-vault')
        self.assertEqual(env['MPA_STAGING_RUNTIME'], '1')
        self.assertEqual(env['GOOGLE_TTS_API_KEY'], 'staging-google-tts-key')
        self.assertEqual(env['ELEVENLABS_API_KEY'], 'staging-el-key')
        self.assertNotIn('VAULT_TOKEN', env)
        self.assertNotIn('TELEGRAM_BOT_TOKEN', env)
        gateway = gateway_environment(env)
        self.assertEqual(gateway['SCYLAX_KEY_VAULT'], 'mpa-staging-kv')
        self.assertEqual(gateway['OBSIDIAN_VAULT_PATH'], '/opt/obsidian-vault')
        self.assertNotIn('MPA_STAGING_RUNTIME', gateway)
        self.assertNotIn('GOOGLE_TTS_API_KEY', gateway)
        self.assertNotIn('ELEVENLABS_API_KEY', gateway)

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
