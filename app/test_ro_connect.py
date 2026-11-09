import os
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path


class ReadOnlyWalVisibility(unittest.TestCase):
    """Rows committed to the WAL and not yet checkpointed must be visible to the dashboard's readers.

    The regression: ro_connect opened with immutable=1 first, which ignores the WAL, so the newest sessions
    disappeared from transcripts and the turn-to-session link never happened.
    """

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.db = os.path.join(self.dir, "state.db")
        writer = sqlite3.connect(self.db)
        writer.execute("PRAGMA journal_mode=WAL")
        writer.execute("PRAGMA wal_autocheckpoint=0")
        writer.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT)")
        writer.execute("CREATE TABLE messages (session_id TEXT, role TEXT, content TEXT)")
        writer.execute("INSERT INTO sessions VALUES ('s1', 'oneshot')")
        writer.execute("INSERT INTO messages VALUES ('s1', 'user', 'latest turn')")
        writer.commit()
        self.writer = writer  # keep open so the rows stay in the -wal file

    def tearDown(self):
        self.writer.close()

    def test_immutable_open_cannot_see_uncheckpointed_rows(self):
        # Documents why immutable was wrong: the old helper's reader saw neither the table nor its rows.
        reader = sqlite3.connect(f"file:{self.db}?immutable=1", uri=True)
        try:
            count = reader.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
        except sqlite3.OperationalError:
            count = None
        finally:
            reader.close()
        self.assertIn(count, (None, 0))

    def test_mode_ro_sees_uncheckpointed_rows(self):
        reader = sqlite3.connect(f"file:{self.db}?mode=ro", uri=True)
        count = reader.execute("SELECT COUNT(*) FROM messages WHERE content = 'latest turn'").fetchone()[0]
        reader.close()
        self.assertEqual(count, 1)

    def test_helper_does_not_use_immutable(self):
        source = (Path(__file__).parent / "server.py").read_text(encoding="utf-8")
        body = source[source.index("def ro_connect(path):"):]
        body = body[:body.index("\n\n\n")] if "\n\n\n" in body else body
        self.assertNotIn('f"file:{path}?immutable=1"', body, "ro_connect must not open databases immutable")
        self.assertIn("mode=ro", body)


if __name__ == "__main__":
    unittest.main()
