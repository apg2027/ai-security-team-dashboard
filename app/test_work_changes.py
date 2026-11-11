"""The owner's "Request changes" on a card in review sends it back with `reopen-review`."""
import unittest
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


if __name__ == "__main__":
    unittest.main()
