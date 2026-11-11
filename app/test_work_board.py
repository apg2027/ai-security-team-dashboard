"""Unit tests for work_board.py: boards, tasks, missions, dependencies, attachments, bulk actions."""
import base64
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import work_board


class WorkBoardTests(unittest.TestCase):
    def test_group_missions_assembles_swarm_cards(self):
        tasks = [
            {
                "id": "root-1",
                "title": "Swarm root",
                "body": "Kanban Swarm v1 planning/root card\nGoal:\nBuild authentication system",
                "status": "done",
                "created_at": 100,
            },
            {
                "id": "step-1",
                "title": "Implement JWT",
                "body": "Swarm root / shared blackboard: `root-1`\nDo auth",
                "status": "running",
                "assignee": "dev",
                "skills": ["coding"],
                "created_at": 101,
            },
            {
                "id": "step-2",
                "title": "Verify swarm outputs",
                "body": "Swarm root / shared blackboard: `root-1`\nCheck auth",
                "status": "todo",
                "assignee": "default",
                "skills": ["requesting-code-review"],
                "created_at": 102,
            },
            {
                "id": "loose-1",
                "title": "Standalone card",
                "body": "A normal task without swarm links",
                "status": "todo",
                "assignee": "research",
                "created_at": 105,
            },
        ]
        missions = work_board.group_missions(tasks)
        self.assertEqual(len(missions), 1)
        m = missions[0]
        self.assertEqual(m["id"], "root-1")
        self.assertEqual(m["goal"], "Build authentication system")
        self.assertEqual(len(m["steps"]), 2)
        self.assertEqual(m["steps"][0]["id"], "step-1")
        self.assertEqual(m["steps"][0]["role"], "work")
        self.assertEqual(m["steps"][1]["id"], "step-2")
        self.assertEqual(m["steps"][1]["role"], "check")

    def test_snapshot_returns_boards_missions_and_agents(self):
        sample_tasks = [
            {"id": "t1", "title": "First task", "status": "ready", "assignee": "dev"},
            {"id": "t2", "title": "Second task", "status": "todo", "assignee": "research"},
        ]
        sample_boards = [{"slug": "default", "name": "Default board"}, {"slug": "mobile", "name": "Mobile app"}]

        with mock.patch.object(work_board, "_run", return_value=json.dumps(sample_tasks)), \
             mock.patch.object(work_board, "list_boards", return_value=sample_boards):
            snap = work_board.snapshot("/bin/hermes", board="default")
            self.assertEqual(snap["tasks"], sample_tasks)
            self.assertEqual(snap["selected_board"], "default")
            self.assertEqual(snap["boards"], sample_boards)
            self.assertIn("profiles", snap)
            self.assertIn("agents", snap)
            # Ensure snapshot is strictly JSON serializable (no raw PosixPath objects from roster)
            serialized = json.dumps(snap)
            self.assertIsInstance(serialized, str)
            self.assertTrue(all(isinstance(a.get("home"), (str, type(None))) for a in snap["agents"]))

    def test_detail_loads_task_links_and_attachments(self):
        sample_detail = {
            "task": {"id": "t1", "title": "Task One", "status": "ready"},
            "comments": [{"id": 1, "author": "Scylax", "body": "Context note"}],
            "links": {"parents": ["p1"], "children": ["c1"]},
            "attachments": [{"id": 10, "filename": "spec.md", "size": 1024}],
        }
        with mock.patch.object(work_board, "_run", return_value=json.dumps(sample_detail)), \
             mock.patch.object(work_board, "_db_conn", return_value=None):
            d = work_board.detail("/bin/hermes", "t1", board="default")
            self.assertEqual(d["task"]["id"], "t1")
            self.assertEqual(d["links"]["parents"], ["p1"])
            self.assertEqual(d["attachments"][0]["filename"], "spec.md")

    def test_mutate_task_creation_with_dependencies_and_priority(self):
        with mock.patch.object(work_board, "_run", return_value='{"id": "t99"}') as mock_run:
            res = work_board.mutate(
                "/bin/hermes",
                {
                    "action": "task",
                    "title": "New feature",
                    "body": "Brief details",
                    "assignee": "dev",
                    "priority": 2,
                    "parent": "t1",
                    "workspace_kind": "scratch",
                },
                board="default",
            )
            self.assertTrue(res["ok"])
            args = mock_run.call_args[0]
            self.assertEqual(args[1], "kanban")
            self.assertEqual(args[2], "create")
            self.assertIn("--parent", args)
            self.assertIn("t1", args)
            self.assertIn("--priority", args)
            self.assertIn("2", args)
            self.assertIn("--assignee", args)
            self.assertIn("dev", args)

    def test_mutate_links_and_unlinks(self):
        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            work_board.mutate("/bin/hermes", {"action": "link", "parent_id": "p1", "child_id": "c1"})
            args = mock_run.call_args[0]
            self.assertEqual(args[1:], ("kanban", "link", "p1", "c1"))

            work_board.mutate("/bin/hermes", {"action": "unlink", "parent_id": "p1", "child_id": "c1"})
            args = mock_run.call_args[0]
            self.assertEqual(args[1:], ("kanban", "unlink", "p1", "c1"))

    def test_mutate_board_management(self):
        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            # Create board
            res = work_board.mutate(
                "/bin/hermes",
                {"action": "create_board", "slug": "finance", "name": "Finance & Invoicing", "description": "Financial tasks"},
            )
            self.assertTrue(res["ok"])
            self.assertEqual(res["board"]["slug"], "finance")
            args = mock_run.call_args[0]
            self.assertIn("boards", args)
            self.assertIn("create", args)
            self.assertIn("finance", args)

            # Edit board
            res = work_board.mutate(
                "/bin/hermes",
                {"action": "edit_board", "slug": "finance", "name": "Global Finance"},
            )
            self.assertTrue(res["ok"])
            self.assertEqual(res["board"]["name"], "Global Finance")

            # Archive board
            work_board.mutate("/bin/hermes", {"action": "archive_board", "slug": "finance"})
            args = mock_run.call_args[0]
            self.assertIn("rm", args)

            # Archiving default board is blocked
            with self.assertRaises(work_board.WorkError):
                work_board.mutate("/bin/hermes", {"action": "archive_board", "slug": "default"})

    def test_mutate_bulk_action(self):
        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            res = work_board.mutate(
                "/bin/hermes",
                {"action": "bulk", "ids": ["t1", "t2"], "assignee": "dev", "status": "ready"},
            )
            self.assertTrue(res["ok"])
            self.assertEqual(len(res["results"]), 2)
            self.assertTrue(all(r["ok"] for r in res["results"]))

            # Bulk move to triage
            res_triage = work_board.mutate(
                "/bin/hermes",
                {"action": "bulk", "ids": ["t1"], "status": "triage"},
            )
            self.assertTrue(res_triage["ok"])

    def test_mutate_bulk_review_requests_review(self):
        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            res = work_board.mutate("/bin/hermes", {"action": "bulk", "ids": ["t1"], "status": "review"})
            self.assertTrue(res["results"][0]["ok"])
            args = mock_run.call_args[0]
            self.assertEqual(args[1:4], ("kanban", "request-review", "t1"))

    def test_mutate_bulk_unknown_status_reports_failure(self):
        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            res = work_board.mutate("/bin/hermes", {"action": "bulk", "ids": ["t1"], "status": "running"})
            self.assertFalse(res["results"][0]["ok"])
            mock_run.assert_not_called()

    def test_mutate_edit_priority(self):
        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            work_board.mutate("/bin/hermes", {"action": "edit", "id": "t1", "priority": 3})
            args = mock_run.call_args[0]
            self.assertEqual(args[1:], ("kanban", "edit", "t1", "--priority", "3"))

            work_board.mutate("/bin/hermes", {"action": "edit", "id": "t1", "priority": 0})
            self.assertEqual(mock_run.call_args[0][1:], ("kanban", "edit", "t1", "--priority", "0"))

            for bad in (4, -1, "high", True, None.__class__):
                with self.assertRaises(work_board.WorkError):
                    work_board.mutate("/bin/hermes", {"action": "edit", "id": "t1", "priority": bad})

    def test_mutate_attachment_upload_and_removal(self):
        content_bytes = b"Hello, world! Attachment payload."
        content_b64 = base64.b64encode(content_bytes).decode("ascii")

        with mock.patch.object(work_board, "_run", return_value='ok') as mock_run:
            res = work_board.mutate(
                "/bin/hermes",
                {"action": "attach", "id": "t1", "name": "notes.txt", "content": content_b64},
            )
            self.assertTrue(res["ok"])
            args = mock_run.call_args[0]
            self.assertEqual(args[1], "kanban")
            self.assertEqual(args[2], "attach")
            self.assertIn("t1", args)
            self.assertIn("--name", args)
            self.assertIn("notes.txt", args)

            # Remove attachment
            res = work_board.mutate(
                "/bin/hermes",
                {"action": "remove_attachment", "id": 42},
            )
            self.assertTrue(res["ok"])
            args = mock_run.call_args[0]
            self.assertEqual(args[1:], ("kanban", "attach-rm", "42"))

    def test_log_retrieval(self):
        with mock.patch.object(work_board, "_run", return_value="[Worker 101] started task t1"):
            res = work_board.log("/bin/hermes", "t1")
            self.assertTrue(res["ok"])
            self.assertIn("started task t1", res["content"])

    def test_validation_errors(self):
        with self.assertRaises(work_board.WorkError):
            work_board._ident("invalid/task/id")
        with self.assertRaises(work_board.WorkError):
            work_board._text("", "blank field")
        with self.assertRaises(work_board.WorkError):
            work_board.mutate("/bin/hermes", {"action": "create_board", "slug": "Invalid Slug!"})


if __name__ == "__main__":
    unittest.main()
