"""Run: python3 -m unittest test_agent_activity — uses a throwaway state.db, never a real one."""
import sqlite3
import tempfile
import unittest
import urllib.parse
from pathlib import Path

import agent_activity as aa


class Request:
    def __init__(self, query):
        self.query = query

    def _query(self):
        return urllib.parse.parse_qs(self.query)

    def _send(self, status, data):
        self.status, self.data = status, data


class AgentActivityTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        con = sqlite3.connect(self.home / "state.db")
        con.executescript("""
            CREATE TABLE sessions (id TEXT, source TEXT, title TEXT, system_prompt TEXT);
            CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT,
                                   timestamp REAL, tool_calls TEXT, tool_name TEXT, tool_call_id TEXT,
                                   reasoning TEXT);
            INSERT INTO sessions VALUES ('s1', 'api_server', 'Fix the build', 'SECRET SYSTEM PROMPT');
            INSERT INTO messages VALUES (1, 's1', 'user', 'run it with token=abc123', 100, NULL, NULL, NULL, NULL);
            INSERT INTO messages VALUES (2, 's1', 'assistant', 'On it', 101, NULL, NULL, NULL, 'private thoughts');
        """)
        con.commit()
        con.close()
        self.crew = [{"key": "dev", "home": self.home}]

    def call(self, query):
        req = Request(query)
        aa.handle(req, self.crew)
        return req

    def test_reads_activity_without_secrets_or_prompts(self):
        req = self.call("agent=DEV")
        self.assertEqual(req.status, 200)
        self.assertTrue(req.data["available"])
        self.assertEqual(req.data["cursor"], 2)
        blob = repr(req.data)
        self.assertNotIn("abc123", blob)
        self.assertNotIn("SECRET SYSTEM PROMPT", blob)
        self.assertNotIn("private thoughts", blob)
        self.assertIn("On it", blob)

    def test_cursor_returns_only_newer_messages(self):
        req = self.call("agent=dev&after=1")
        self.assertEqual([e["text"] for e in req.data["events"]], ["On it"])
        self.assertEqual(self.call("agent=dev&after=2").data["events"], [])

    def test_rejects_unknown_agent_and_bad_cursor(self):
        self.assertEqual(self.call("agent=nobody").status, 404)
        self.assertEqual(self.call("agent=dev&after=-1").status, 400)
        self.assertEqual(self.call("agent=dev&limit=0").status, 400)

    def test_missing_database_is_reported_not_created(self):
        (self.home / "state.db").unlink()
        req = self.call("agent=dev")
        self.assertFalse(req.data["available"])
        self.assertFalse((self.home / "state.db").exists())


if __name__ == "__main__":
    unittest.main()
