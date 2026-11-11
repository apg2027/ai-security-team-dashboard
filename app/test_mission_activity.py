"""mission_activity: the ordered story of a mission, read from Kanban events."""
import json
import unittest

import mission_activity

ROOT = {"id": "t_root", "created_at": 100, "body": "Kanban Swarm v1 planning/root card", "status": "done"}


def step(sid, who, status, created=100, role="work", title=None, body="brief"):
    return {"id": sid, "assignee": who, "status": status, "created_at": created, "role": role,
            "title": title or f"{who} - Review the incidents", "body": body, "result": None}


def ev(task, kind, at, **payload):
    return {"task_id": task, "kind": kind, "created_at": at, "payload": json.dumps(payload) if payload else None}


class MissionActivityTests(unittest.TestCase):
    def story(self):
        steps = [step("t_a", "relay", "review"), step("t_b", "watch", "running"),
                 step("t_c", "default", "todo", role="check", title="Verify swarm outputs")]
        events = [ev("t_root", "created", 100), ev("t_a", "created", 100), ev("t_b", "created", 100),
                  ev("t_c", "created", 100), ev("t_a", "claimed", 105), ev("t_b", "claimed", 106),
                  ev("t_b", "heartbeat", 150), ev("t_a", "review_requested", 140, summary="Found 9 SEV1s."),
                  ev("t_c", "dependency_wait", 100)]
        comments = [{"task_id": "t_root", "author": "relay", "body": '{"k": 1}', "created_at": 130}]
        links = [{"parent_id": "t_a", "child_id": "t_c"}, {"parent_id": "t_b", "child_id": "t_c"}]
        return mission_activity.build(ROOT, steps, events, comments, links, now=160)

    def test_story_is_in_order_with_briefs_handoffs_and_open_lines(self):
        out = self.story()
        kinds = [(e["kind"], e.get("card")) for e in out["entries"]]
        self.assertEqual(kinds[0], ("event", None))
        self.assertIn(("brief", "t_a"), kinds)
        self.assertEqual([e["at"] for e in out["entries"]], sorted(e["at"] for e in out["entries"]))
        brief = next(e for e in out["entries"] if e["kind"] == "brief" and e["card"] == "t_a")
        self.assertEqual((brief["from"], brief["to"], brief["text"]), ("dashboard", ["relay"], "Review the incidents"))
        self.assertEqual(brief["detail"], "brief")
        note = next(e for e in out["entries"] if e["kind"] == "note")
        self.assertEqual((note["from"], note["to"]), ("relay", ["board"]))

    def test_marks_who_is_working_and_what_waits_on_you(self):
        out = self.story()["entries"]
        handoff = next(e for e in out if e["kind"] == "answer")
        self.assertEqual((handoff["from"], handoff["to"], handoff["state"]), ("relay", ["you"], "you"))
        self.assertTrue(handoff["current"])
        live = next(e for e in out if e.get("state") == "live")
        self.assertEqual(live["from"], "watch")
        self.assertIn("last heard 10s ago", live["text"])
        self.assertTrue(live["current"])
        waiting = next(e for e in out if e.get("card") == "t_c" and e["kind"] == "open")
        self.assertEqual(waiting["waiting_on"], ["relay", "watch"])
        self.assertNotIn("current", waiting)

    def test_finished_steps_and_progress(self):
        steps = [step("t_a", "relay", "done")]
        events = [ev("t_a", "created", 100), ev("t_a", "completed", 120, summary="Done it.", result_len=0)]
        out = mission_activity.build(ROOT, steps, events, [], [], now=200)
        tail = [(e["kind"], e["text"]) for e in out["entries"][-2:]]
        self.assertEqual(tail, [("answer", "Done it."), ("finished", "Step 1 finished, with a summary only.")])
        self.assertEqual(out["mission"]["percent"], 100)
        self.assertFalse(any(e.get("current") for e in out["entries"]))


if __name__ == "__main__":
    unittest.main()
