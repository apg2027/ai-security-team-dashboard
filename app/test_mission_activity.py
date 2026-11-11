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

    def test_with_nobody_working_the_cards_on_a_desk_are_current(self):
        steps = [step("t_a", "relay", "ready"), step("t_b", "watch", "ready"),
                 step("t_c", "default", "todo", role="check", title="Verify swarm outputs")]
        links = [{"parent_id": "t_a", "child_id": "t_c"}, {"parent_id": "t_b", "child_id": "t_c"}]
        out = mission_activity.build(ROOT, steps, [], [], links, now=200)["entries"]
        current = sorted(e["from"] for e in out if e.get("current"))
        self.assertEqual(current, ["relay", "watch"])

    def test_live_line_carries_its_pick_up_time(self):
        live = next(e for e in self.story()["entries"] if e.get("state") == "live")
        self.assertEqual((live["picked_at"], live["heard_ago"]), (106, 10))

    def test_approving_a_review_reads_as_yours_not_the_agents(self):
        steps = [step("t_a", "relay", "done")]
        events = [ev("t_a", "created", 100), ev("t_a", "review_requested", 110, summary="Found 9."),
                  ev("t_a", "completed", 120, summary="Review approved without additional evidence.", result_len=0)]
        out = mission_activity.build(ROOT, steps, events, [], [], now=200)["entries"]
        approval = [(e["from"], e["to"], e["text"]) for e in out if e["kind"] == "answer"]
        self.assertEqual(approval, [("relay", ["you"], "Found 9."), ("you", ["relay"], "Approved.")])
        self.assertEqual(out[-1]["text"], "Step 1 finished and approved by you.")

    def test_a_card_sent_back_reads_as_your_change_request(self):
        steps = [step("t_a", "watch", "ready")]
        events = [ev("t_a", "created", 100), ev("t_a", "review_requested", 110, summary="None found."),
                  ev("t_a", "review_reopened", 130)]
        comments = [{"task_id": "t_a", "author": "operator", "created_at": 130, "body": "CHANGES REQUESTED: Use a wildcard."}]
        out = mission_activity.build(ROOT, steps, events, comments, [], now=200)["entries"]
        sent = [(e["from"], e["to"], e["text"]) for e in out if e["kind"] == "answer"]
        self.assertEqual(sent[-1], ("you", ["watch"], "Sent back for changes: Use a wildcard."))
        self.assertFalse(any(e["kind"] == "answer" and e.get("state") == "you" for e in out))

    def test_final_answer_is_the_synthesis_not_your_approval_note(self):
        steps = [step("t_a", "relay", "done"),
                 step("t_s", "default", "done", role="summary", title="Synthesize swarm outputs")]
        steps[1]["result"] = "Approved"  # the owner's approval overwrote the card's result
        events = [ev("t_s", "created", 100), ev("t_s", "review_requested", 150, summary="Posted the synthesis."),
                  ev("t_s", "completed", 160, summary="Approved")]
        comments = [{"task_id": "t_root", "author": "default", "created_at": 149, "body": '[swarm:synthesis] {"fix_first": "DM-VULN-2026-001"}'}]
        final = mission_activity.build(ROOT, steps, events, comments, [], now=200)["mission"]["final"]
        self.assertIn('"fix_first": "DM-VULN-2026-001"', final["text"])
        # Without a synthesis note, the hand-off summary; never the approval note.
        self.assertEqual(mission_activity.build(ROOT, steps, events, [], [], now=200)["mission"]["final"]["text"], "Posted the synthesis.")

    def test_your_notes_on_the_board_read_as_yours(self):
        comments = [{"task_id": "t_root", "author": "owner", "created_at": 120, "body": "Use last week only."},
                    {"task_id": "t_root", "author": "relay", "created_at": 130, "body": "Found 2."},
                    {"task_id": "t_root", "author": "claude", "created_at": 140, "body": "Retry with a range."}]
        out = mission_activity.build(ROOT, [step("t_a", "relay", "running")], [ev("t_a", "created", 100)], comments, [], now=200)["entries"]
        notes = [(e["from"], e["text"]) for e in out if e["kind"] == "note"]
        self.assertEqual(notes, [("you", "Added a note to the shared board."), ("relay", "Posted findings to the shared board."),
                                 ("claude", "Added a note to the shared board.")])

    def test_the_summary_hand_off_is_the_missions_answer(self):
        steps = [step("t_a", "relay", "done"),
                 step("t_s", "default", "done", role="summary", title="Synthesize swarm outputs")]
        events = [ev("t_s", "created", 100), ev("t_s", "review_requested", 150, summary="Answer: 9 SEV1s.\nSee report.md"),
                  ev("t_s", "completed", 160, summary="Review approved without additional evidence.", result_len=0)]
        final = mission_activity.build(ROOT, steps, events, [], [], now=200)["mission"]["final"]
        self.assertEqual((final["text"], final["status"], final["by"]), ("Answer: 9 SEV1s.\nSee report.md", "done", "default"))
        steps[1]["result"] = "Stored result."
        self.assertEqual(mission_activity.build(ROOT, steps, events, [], [], now=200)["mission"]["final"]["text"], "Stored result.")
        steps[1]["status"], steps[1]["result"] = "running", None
        self.assertIsNone(mission_activity.build(ROOT, steps, events, [], [], now=200)["mission"]["final"])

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
