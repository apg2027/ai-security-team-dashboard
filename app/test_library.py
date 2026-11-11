"""Library shelves: the owner's own shelf and recoverable deletes."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import server


class LibraryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name, value in (("PROJECT_DIR", self.root), ("CONTENT_DIR", self.root / "content"),
                            ("DELETED_DOCS_DIR", self.root / "data" / "docs-deleted")):
            patcher = mock.patch.object(server, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def write(self, shelf, name, text="# Plan\n\nSome words here."):
        path = server.CONTENT_DIR / shelf / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def test_owner_has_a_shelf_and_unknown_keys_do_not(self):
        self.assertEqual(server.shelf_dir("you"), server.CONTENT_DIR / "you")
        self.assertIsNone(server.shelf_dir("stranger"))
        path, problem = server.safe_doc_path("you", "notes.md")
        self.assertIsNone(problem)
        self.assertEqual(path, server.CONTENT_DIR / "you" / "notes.md")
        self.assertEqual(server.safe_doc_path("you", "../x.md")[1], "illegal filename")

    def test_owner_shelf_is_always_listed_after_the_crew(self):
        empty = server.content_shelves([])
        self.assertEqual([s["agent"] for s in empty["shelves"]], [m["key"] for m in server.CREW] + ["you"])
        self.write("you", "plan.md")
        full = server.content_shelves([])
        self.assertEqual(full["total"], 1)
        self.assertEqual(full["shelves"][-1]["docs"][0]["title"], "Plan")

    def test_agents_are_told_where_their_shelf_is(self):
        member = server.CREW[0]
        self.write(member["key"], "brief.md", "# Weekly brief\n\nText.")
        brief = server.library_brief(member)
        self.assertIn(str(server.CONTENT_DIR / member["key"]), brief)
        self.assertIn("1 Markdown files", brief)
        self.assertIn("brief.md: Weekly brief", brief)
        self.assertIn("not your skills", brief)
        combined = server._with_library(member, "Speak briefly.")
        self.assertTrue(combined.startswith("Speak briefly.\n\n"))
        self.assertIn("Weekly brief", combined)

    def test_every_agent_is_given_the_activity_log_rule(self):
        relay = {"key": "relay", "name": "Relay", "home": self.root / "relay"}
        rule = server.log_brief(relay)
        self.assertIn(str(server.ACTIVITY_LOG), rule)
        self.assertIn("TIMESTAMP | Relay | what was done | how long it took", rule)
        with mock.patch.object(server, "vault_brief", return_value=""):
            self.assertIn(rule, server.managed_prompt(relay))
            self.assertIn(rule, server._with_library(relay))

    def test_every_agent_gets_the_shared_board_rules_and_atlas_the_checker_rule(self):
        scout = {"key": "scout", "name": "Scout", "home": self.root / "scout"}
        atlas = {"key": "default", "name": "Atlas", "home": self.root / "default"}
        with mock.patch.object(server, "vault_brief", return_value=""):
            for member in (scout, atlas):
                prompt = server.managed_prompt(member)
                self.assertIn("FINAL - replaces my earlier figures", prompt)
                self.assertIn("count_by", prompt)
            self.assertIn("latest note marked FINAL", server.managed_prompt(atlas))
            self.assertNotIn("latest note marked FINAL", server.managed_prompt(scout))

    def test_only_agents_assigned_to_the_vault_are_told_about_it(self):
        atlas, other = server.CREW[0], {"key": "elsewhere", "name": "Other"}
        row = {"obsidian": {"agents": [atlas["key"]], "access": "approval", "vault": str(self.root / "Knowledge")}}
        import connections
        with mock.patch.object(connections, "load", return_value=row):
            brief = server.vault_brief(atlas)
            self.assertIn('Obsidian vault "Knowledge"', brief)
            self.assertIn("owner approves it", brief)
            self.assertNotIn(str(self.root), brief)
            self.assertEqual(server.vault_brief(other), "")
            self.assertIn("Knowledge base:", server._with_library(atlas, "Speak briefly."))
            row["obsidian"]["access"] = "read_only"
            self.assertIn("read only for you", server.vault_brief(atlas))
            row["obsidian"]["paused"] = True
            self.assertEqual(server.vault_brief(atlas), "")

    def test_the_reply_is_the_last_box_not_the_plan_before_a_tool_call(self):
        raw = ("↻ Resumed session x\n╭─ ⚕ Hermes ─╮\n[Agent]: Step 1 of 1 - Searching\n╰────╯\n"
               "╭─ ⚕ Hermes ─╮\nFound 3 notes.\n╰────╯\nResume this session with:\n")
        self.assertEqual(server.strip_cli_framing(raw), "Found 3 notes.")

    def test_delete_moves_the_document_aside_with_a_timestamp(self):
        first = server.soft_delete_doc("you", self.write("you", "plan.md", "first"))
        second = server.soft_delete_doc("you", self.write("you", "plan.md", "second"))
        self.assertFalse((server.CONTENT_DIR / "you" / "plan.md").exists())
        self.assertEqual(first.parent, server.DELETED_DOCS_DIR / "you")
        self.assertNotEqual(first, second)
        self.assertTrue(first.name.endswith("_plan.md"))
        self.assertEqual({first.read_text(), second.read_text()}, {"first", "second"})
        self.assertEqual(server.content_shelves([])["total"], 0)


if __name__ == "__main__":
    unittest.main()
