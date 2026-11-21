from contextlib import closing, contextmanager
import http.client
from http.server import ThreadingHTTPServer
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

import avatars
import server
from staging_runtime import snapshot
from test_avatars import png

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'sync-staging-avatars.py'
SPEC = importlib.util.spec_from_file_location('sync_staging_avatars', SCRIPT)
sync = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sync)
TOKEN = 'fixture-token'


class StagingAvatarTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.source = self.root / 'local' / 'avatars' / 'agents'
        self.source.mkdir(parents=True)
        self.portraits = {f'agent-{i:02d}': png(i + 2, i + 2) for i in range(17)}
        for key, image in self.portraits.items():
            (self.source / f'{key}.png').write_bytes(image)
        (self.source.parent / 'owner.png').write_bytes(png())
        (self.source / 'connections.json').write_text('ignored')
        self.runtime = self.root / 'runtime'
        self.saved = self.root / 'share' / 'state' / 'dashboard'

    @contextmanager
    def dashboard(self):
        class RemoteHandler(server.Handler):
            def setup(self):
                super().setup()
                self.client_address = ('198.51.100.10', self.client_address[1])

            def log_message(self, *args):
                pass

        with (ThreadingHTTPServer(('127.0.0.1', 0), RemoteHandler) as dashboard_http,
              patch.object(server, 'DATA_DIR', self.runtime), patch.object(server, 'TOKEN', TOKEN),
              patch.object(server, 'GATE_ON', True), patch.object(server, 'maybe_refresh_crew'),
              patch.object(server, 'CREW', [{'key': key} for key in self.portraits]),
              patch.dict('os.environ', {'MPA_LOGIN_ENABLED': '1', 'CONTAINER_APP_NAME': sync.APP}),
              closing(http.client.HTTPConnection('127.0.0.1', dashboard_http.server_port, timeout=5)) as connection):
            thread = threading.Thread(target=dashboard_http.serve_forever, daemon=True)
            thread.start()
            try:
                yield connection
            finally:
                dashboard_http.shutdown()
                thread.join(2)

    def test_source_is_limited_to_the_seventeen_agent_pngs(self):
        self.assertEqual(sync.load_portraits(self.source), self.portraits)
        target = self.source / 'agent-00.png'
        target.unlink()
        with self.assertRaisesRegex(ValueError, 'found 16'):
            sync.load_portraits(self.source)
        target.symlink_to(self.source.parent / 'owner.png')
        with self.assertRaisesRegex(ValueError, 'agent-00'):
            sync.load_portraits(self.source)
        target.unlink()
        target.write_bytes(png(2, 3))
        with self.assertRaisesRegex(ValueError, 'agent-00'):
            sync.load_portraits(self.source)

    def test_token_file_requires_private_mode_and_the_staging_origin(self):
        record = {'app': sync.APP, 'url': sync.ORIGIN, 'token': TOKEN}
        path = self.root / 'access.json'
        path.write_text(json.dumps(record))
        path.chmod(0o600)
        self.assertEqual(sync.read_token(path), TOKEN)
        path.chmod(0o644)
        with self.assertRaisesRegex(ValueError, 'private staging-access'):
            sync.read_token(path)
        path.chmod(0o600)
        path.write_text(json.dumps({**record, 'url': 'https://other.invalid'}))
        with self.assertRaisesRegex(ValueError, 'private staging-access'):
            sync.read_token(path)

    def test_upload_reuses_authenticated_avatar_api_and_survives_snapshot_restore(self):
        staging_owner = png(20, 20)
        avatars.save(self.runtime, avatars.OWNER, staging_owner)
        with self.dashboard() as connection:
            with self.assertRaisesRegex(RuntimeError, 'HTTP 401'):
                sync.restore_live(connection, 'wrong-token', self.portraits)
        with self.dashboard() as connection:
            self.assertEqual(sync.restore_live(connection, TOKEN, self.portraits), 17)
            self.assertEqual(sync.restore_live(connection, TOKEN, self.portraits), 0)
        snapshot(self.runtime, self.saved)
        self.assertEqual(avatars.file_for(self.saved, avatars.OWNER).read_bytes(), staging_owner)
        shutil.rmtree(self.runtime)
        shutil.copytree(self.saved, self.runtime)
        with self.dashboard() as connection:
            sync.verify_live(connection, TOKEN, self.portraits)

    def test_conflict_preflight_leaves_missing_and_existing_avatars_alone(self):
        old = png(24, 24)
        avatars.save(self.runtime, 'agents/agent-01', old)
        with self.dashboard() as connection:
            with self.assertRaisesRegex(RuntimeError, 'different avatar for agent-01'):
                sync.restore_live(connection, TOKEN, self.portraits)
        self.assertFalse(avatars.file_for(self.runtime, 'agents/agent-00').exists())
        self.assertEqual(avatars.file_for(self.runtime, 'agents/agent-01').read_bytes(), old)

    def test_retry_skips_a_portrait_saved_before_the_connection_failed(self):
        portraits = {key: self.portraits[key] for key in ('agent-00', 'agent-01')}
        request = sync.request

        def interrupt(connection, token, path, **options):
            response = request(connection, token, path, **options)
            if path == '/api/avatars/agents/agent-00':
                raise RuntimeError('Interrupted after the server saved the portrait')
            return response

        with self.dashboard() as connection:
            with patch.object(sync, 'request', side_effect=interrupt):
                with self.assertRaisesRegex(RuntimeError, 'Interrupted'):
                    sync.restore_live(connection, TOKEN, portraits)
            first_url = avatars.url_for(self.runtime, 'agents/agent-00')
            self.assertIsNotNone(first_url)
            self.assertEqual(sync.restore_live(connection, TOKEN, portraits), 1)
            self.assertEqual(avatars.url_for(self.runtime, 'agents/agent-00'), first_url)

    def test_share_check_reads_only_expected_paths_using_azure_login(self):
        for key, image in self.portraits.items():
            avatars.save(self.runtime, 'agents/' + key, image)
        snapshot(self.runtime, self.saved)

        def download(command, **options):
            self.assertEqual(command[:4], ['az', 'storage', 'file', 'download'])
            for argument, value in {'--account-name': 'mpastg53a0028b',
                                    '--file-endpoint': 'https://mpastg53a0028b.file.core.windows.net',
                                    '--share-name': 'dashboard-state', '--auth-mode': 'login'}.items():
                self.assertEqual(command[command.index(argument) + 1], value)
            self.assertIn('--backup-intent', command)
            self.assertNotIn('AZURE_STORAGE_CONNECTION_STRING', options['env'])
            self.assertEqual(options['stderr'], subprocess.DEVNULL)
            remote = command[command.index('--path') + 1]
            self.assertIn(remote, {'state/dashboard' + sync.image_path(key) for key in self.portraits})
            shutil.copyfile(self.root / 'share' / remote, command[command.index('--dest') + 1])

        with (patch.dict('os.environ', {'AZURE_STORAGE_CONNECTION_STRING': 'ignored'}),
              patch.object(sync.subprocess, 'run', side_effect=download) as az):
            sync.verify_share(self.portraits)
            self.assertEqual(az.call_count, 17)
            avatars.save(self.saved, 'agents/agent-00', png(30, 30))
            with self.assertRaisesRegex(RuntimeError, 'snapshot bytes differ for agent-00'):
                sync.verify_share(self.portraits)
