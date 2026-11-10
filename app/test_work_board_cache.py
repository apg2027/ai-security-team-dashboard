"""The board snapshot cache in work_board.py: reuse while the board's database is unchanged,
re-read after any write, skip on Refresh, drop on mutate, and share one Hermes run between
simultaneous requests."""
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest import mock

import work_board


class SnapshotCacheTests(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        (self.home / "kanban.db").write_bytes(b"db")
        self.env = mock.patch.dict(os.environ, {"HERMES_HOME": str(self.home)})
        self.env.start()
        self.runs = []
        self.tasks = [{"id": "t1", "title": "One", "status": "todo"}]

        def fake_run(binary, *args, board="default", env=None):
            self.runs.append(args)
            if args[:2] == ("kanban", "list"):
                time.sleep(0.05)
                return json.dumps(self.tasks)
            if args[:3] == ("kanban", "boards", "list"):
                return json.dumps([])
            return "{}"

        self.run_patch = mock.patch.object(work_board, "_run", side_effect=fake_run)
        self.run_patch.start()
        self.agents = mock.patch.object(work_board, "_agents", return_value=[{"profile": "default"}])
        self.agents.start()
        work_board.invalidate_cache()

    def tearDown(self):
        work_board.invalidate_cache()
        self.agents.stop()
        self.run_patch.stop()
        self.env.stop()

    def list_runs(self):
        return sum(1 for args in self.runs if args[:2] == ("kanban", "list"))

    def touch_db(self):
        db = self.home / "kanban.db"
        db.write_bytes(db.read_bytes() + b"x")   # size changes too, so mtime granularity can't hide it

    def test_unchanged_board_reuses_the_last_card_list(self):
        first = work_board.snapshot("hermes")
        second = work_board.snapshot("hermes")
        self.assertEqual(self.list_runs(), 1)
        self.assertEqual(first["tasks"], second["tasks"])

    def test_a_write_to_the_board_database_forces_a_re_read(self):
        work_board.snapshot("hermes")
        self.tasks = [{"id": "t2", "title": "Two", "status": "todo"}]
        self.touch_db()
        self.assertEqual(work_board.snapshot("hermes")["tasks"][0]["id"], "t2")
        self.assertEqual(self.list_runs(), 2)

    def test_a_write_to_the_wal_alone_forces_a_re_read(self):
        work_board.snapshot("hermes")
        (self.home / "kanban.db-wal").write_bytes(b"w")
        work_board.snapshot("hermes")
        self.assertEqual(self.list_runs(), 2)

    def test_fresh_skips_the_cache(self):
        work_board.snapshot("hermes")
        work_board.snapshot("hermes", fresh=True)
        self.assertEqual(self.list_runs(), 2)

    def test_old_entries_expire_even_when_the_board_is_unchanged(self):
        work_board.snapshot("hermes")
        with mock.patch.object(work_board, "TASKS_MAX_AGE", 0.0), \
             mock.patch.object(work_board, "UNVERIFIED_MAX_AGE", 0.0):
            work_board.snapshot("hermes")
        self.assertEqual(self.list_runs(), 2)

    def test_mutate_drops_the_cache_even_when_it_fails(self):
        work_board.snapshot("hermes")
        with self.assertRaises(work_board.WorkError):
            work_board.mutate("hermes", {"action": "nope"})
        work_board.snapshot("hermes")
        self.assertEqual(self.list_runs(), 2)

    def test_simultaneous_requests_share_one_hermes_run(self):
        results = []
        threads = [threading.Thread(target=lambda: results.append(work_board.snapshot("hermes"))) for _ in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(results), 5)
        self.assertEqual(self.list_runs(), 1)

    def test_simultaneous_refreshes_share_one_hermes_run(self):
        work_board.snapshot("hermes")
        threads = [threading.Thread(target=work_board.snapshot, args=("hermes",), kwargs={"fresh": True}) for _ in range(5)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertLessEqual(self.list_runs(), 3)   # 1 initial + at most 2 rounds, not 1 + 5

    def test_mission_annotations_do_not_leak_into_the_cache(self):
        self.tasks = [{"id": "r1", "title": "Root", "body": "Kanban Swarm v1 planning/root card\nGoal:\nG", "status": "todo"}]
        work_board.snapshot("hermes")
        cached = work_board._task_cache["default"][2]
        self.assertNotIn("mission_id", cached[0])

    def test_a_failed_read_is_not_cached(self):
        self.run_patch.stop()
        with mock.patch.object(work_board, "_run", side_effect=work_board.WorkError("down")):
            self.assertEqual(work_board.snapshot("hermes")["tasks"], [])
        self.run_patch.start()
        self.assertEqual(work_board.snapshot("hermes")["tasks"][0]["id"], "t1")


if __name__ == "__main__":
    unittest.main()
