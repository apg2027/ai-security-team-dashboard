"""/api/activity/history: per-agent event counts by UTC hour for the activity calendar.

Run: python3 app/test_activity_history.py   (no network; only a temp folder is written)
"""
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import server
from test_isolation import isolate_backups


def setUpModule():
    isolate_backups()


def iso(ts):
    return time.strftime("%Y-%m-%d %H:%M:%S", time.gmtime(ts))


class ActivityHistoryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.now = time.time()
        self.agent = server.CREW[0]

    def history(self, rows):
        database = self.home / "agent-logs.db"
        with sqlite3.connect(database) as conn:
            conn.execute("CREATE TABLE agent_logs (id INTEGER PRIMARY KEY, agent_name TEXT, task_description TEXT, "
                         "model_used TEXT, status TEXT, created_at TEXT)")
            conn.executemany("INSERT INTO agent_logs (agent_name, task_description, status, created_at) "
                             "VALUES (?, 'task', 'ok', ?)", rows)
        conn.close()
        with mock.patch.object(server, "ACTIVITY_DB", database), mock.patch.object(server, "HERMES_HOME", self.home):
            return server.activity_history()

    def test_counts_are_grouped_by_agent_and_hour(self):
        name = self.agent["name"]
        two_hours_ago = self.now - 2 * 3600
        result = self.history([(name, iso(two_hours_ago)), (name, iso(two_hours_ago)), (name, iso(self.now - 30 * 86400))])
        self.assertTrue(result["available"])
        self.assertEqual(result["days"], server.ACTIVITY_HISTORY_DAYS)
        row = next(a for a in result["agents"] if a["key"] == self.agent["key"])
        self.assertEqual(sum(count for _, count in row["hours"]), 3)
        self.assertIn([int(two_hours_ago // 3600), 2], row["hours"])
        self.assertEqual(row["hours"], sorted(row["hours"]), "oldest hour first")

    def test_events_older_than_the_window_and_unknown_names_are_left_out(self):
        result = self.history([(self.agent["name"], iso(self.now - 400 * 86400)), ("Nobody Known", iso(self.now - 3600))])
        self.assertEqual(sum(c for a in result["agents"] for _, c in a["hours"]), 0)
        self.assertEqual({a["key"] for a in result["agents"]}, {m["key"] for m in server.CREW}, "every agent has a row")

    def test_a_missing_log_reports_unavailable_rather_than_failing(self):
        with mock.patch.object(server, "ACTIVITY_DB", self.home / "missing.db"):
            result = server.activity_history()
        self.assertFalse(result["available"])
        self.assertTrue(result["problems"])


if __name__ == "__main__":
    unittest.main()
