"""The owner's "Request changes" on a card in review sends it back with `reopen-review`."""
import sqlite3
import unittest
from pathlib import Path
from unittest import mock

import work_board


class RequestChangesTests(unittest.TestCase):
    def test_owner_change_request_reopens_the_review(self):
        calls = []
        with mock.patch.object(work_board, "_run", side_effect=lambda *a, **k: calls.append(a) or "Reopened t_1"):
            out = work_board.mutate("hermes", {"action": "changes", "id": "t_1", "reason": "Use a wildcard."}, board="sec-ops")
        self.assertEqual(calls, [("hermes", "kanban", "reopen-review", "t_1", "--reason", "Use a wildcard.")])
        self.assertTrue(out["ok"])

    def test_a_reviewer_run_still_gets_request_changes(self):
        calls = []

        def run(*args, **kwargs):
            calls.append(args)
            if args[2] == "reopen-review":
                raise work_board.WorkError("cannot reopen t_1 (not in review?)")
            return "Requested changes for t_1"

        with mock.patch.object(work_board, "_run", side_effect=run):
            work_board.mutate("hermes", {"action": "changes", "id": "t_1", "reason": "Fix it."})
        self.assertEqual(calls[-1], ("hermes", "kanban", "request-changes", "t_1", "Fix it."))


class BoardFolderTests(unittest.TestCase):
    """Named boards live in kanban/boards/<slug>/ (Hermes); boards/<slug>/ is the older layout."""

    def setUp(self):
        import tempfile, os
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        patcher = mock.patch.dict(os.environ, {"HERMES_HOME": str(self.home)})
        patcher.start()
        self.addCleanup(patcher.stop)

    def make(self, *parts):
        folder = self.home.joinpath(*parts)
        folder.mkdir(parents=True)
        sqlite3.connect(folder / "kanban.db").close()
        return folder

    def test_named_board_is_found_where_hermes_keeps_it(self):
        folder = self.make("kanban", "boards", "sec-ops")
        self.assertEqual(work_board._board_db_path("sec-ops"), folder / "kanban.db")
        self.assertEqual(work_board._board_db_path("default"), self.home / "kanban.db")
        self.assertIsNotNone(work_board._db_signature("sec-ops"))
        self.assertIsNotNone(work_board._db_conn("sec-ops"))
        self.assertIsNotNone(work_board._boards_signature())

    def test_the_older_layout_still_works(self):
        folder = self.make("boards", "legacy")
        self.assertEqual(work_board._board_db_path("legacy"), folder / "kanban.db")
        self.assertIsNotNone(work_board._db_signature("legacy"))

class OwnerAuthorTest(unittest.TestCase):
    """Board actions taken from the app are recorded as the owner's, not as Atlas ("default")."""
    def env_for(self, *args):
        import subprocess
        from unittest.mock import patch
        seen = {}
        def fake(cmd, **kw):
            seen.update(kw["env"]); return subprocess.CompletedProcess(cmd, 0, "ok", "")
        with patch("work_board.subprocess.run", side_effect=fake):
            work_board._run("hermes", *args)
        return seen.get("HERMES_PROFILE_NAME")

    def test_owner_actions_are_labelled_and_agent_starting_ones_are_not(self):
        for args in (("kanban", "comment", "t_1", "hi"), ("kanban", "block", "t_1", "why"), ("kanban", "reopen-review", "t_1")):
            self.assertEqual(self.env_for(*args), "owner")
        for args in (("kanban", "dispatch"), ("kanban", "specify", "t_1")):
            self.assertNotEqual(self.env_for(*args), "owner")

    def test_actions_claude_takes_for_you_are_labelled_claude(self):
        import subprocess
        from unittest.mock import patch
        names = []
        def fake(cmd, **kw):
            names.append(kw["env"].get("HERMES_PROFILE_NAME")); return subprocess.CompletedProcess(cmd, 0, "ok", "")
        with patch("work_board.subprocess.run", side_effect=fake):
            work_board.mutate("hermes", {"action": "comment", "id": "t_1", "body": "hi", "by": "claude"})
            work_board.mutate("hermes", {"action": "comment", "id": "t_1", "body": "hi"})
        self.assertEqual(names[0], "claude")
        self.assertEqual(names[-1], "owner")  # the label does not stick to the next request
        with self.assertRaises(work_board.WorkError):
            work_board.mutate("hermes", {"action": "comment", "id": "t_1", "body": "hi", "by": "atlas"})


class LatestSummaryTest(unittest.TestCase):
    """Cards waiting on the owner carry the agent's latest answer, so a review can show it."""
    def test_review_and_blocked_cards_get_the_newest_run_summary(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "kanban.db"
            conn = sqlite3.connect(db)
            conn.execute("CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, summary TEXT)")
            conn.execute("CREATE TABLE task_comments (id INTEGER PRIMARY KEY, task_id TEXT, author TEXT, body TEXT, created_at INTEGER)")
            conn.executemany("INSERT INTO task_runs (task_id, summary) VALUES (?, ?)",
                             [("t_a", "first try"), ("t_a", "Found 7 open."), ("t_b", None), ("t_c", "done earlier")])
            conn.commit(); conn.close()
            tasks = [{"id": "t_a", "status": "review"}, {"id": "t_b", "status": "blocked"}, {"id": "t_c", "status": "done"}]
            def connect(board):
                c = sqlite3.connect(db); c.row_factory = sqlite3.Row; return c
            with mock.patch.object(work_board, "_db_conn", side_effect=connect):
                work_board._add_latest_summaries(tasks, "default")
        self.assertEqual(tasks[0]["latest_summary"], "Found 7 open.")
        self.assertNotIn("latest_by", tasks[0])  # a review hand-off is the agent's own
        self.assertEqual(tasks[1]["latest_summary"], "")  # none yet: present but empty, so the page does not ask again
        self.assertNotIn("latest_summary", tasks[2])  # not waiting on the owner


class BlockedByTest(unittest.TestCase):
    """A parked card says who parked it: its agent asking, or a note from the owner or Claude."""
    def test_block_note_author_and_reason(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "kanban.db"
            conn = sqlite3.connect(db)
            conn.execute("CREATE TABLE task_runs (id INTEGER PRIMARY KEY, task_id TEXT, summary TEXT)")
            conn.execute("CREATE TABLE task_comments (id INTEGER PRIMARY KEY, task_id TEXT, author TEXT, body TEXT, created_at INTEGER)")
            conn.executemany("INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?, ?, ?, ?)",
                             [("t_a", "gate", "BLOCKED: Need the vendor contact.", 10),
                              ("t_a", "claude", "BLOCKED: Demo card: parked.", 20),
                              ("t_b", "scout", "BLOCKED: No time range given.", 15)])
            conn.commit(); conn.close()
            tasks = [{"id": "t_a", "status": "blocked"}, {"id": "t_b", "status": "blocked"}]
            def connect(board):
                c = sqlite3.connect(db); c.row_factory = sqlite3.Row; return c
            with mock.patch.object(work_board, "_db_conn", side_effect=connect):
                work_board._add_latest_summaries(tasks, "default")
        self.assertEqual((tasks[0]["latest_by"], tasks[0]["latest_summary"]), ("claude", "Demo card: parked."))
        self.assertEqual((tasks[1]["latest_by"], tasks[1]["latest_summary"]), ("scout", "No time range given."))
        detail = {"task": {"status": "blocked"}, "comments": [{"author": "owner", "body": "BLOCKED: Wait for Monday."}]}
        self.assertEqual(work_board._blocked_by(detail), "owner")
        self.assertIsNone(work_board._blocked_by({"task": {"status": "review"}, "comments": detail["comments"]}))


if __name__ == "__main__":
    unittest.main()
