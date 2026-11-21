import sqlite3
from pathlib import Path
import tempfile
import unittest

from staging_runtime import snapshot


class SnapshotTests(unittest.TestCase):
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
