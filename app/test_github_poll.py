"""GitHub poller + Home reader: normalising, agent PRs, failures, repo picker validation.

Run: python3 app/test_github_poll.py   (no network: every GitHub payload is a fixture)
"""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import connections
import server
from test_isolation import isolate_backups


def setUpModule():
    isolate_backups()


POLL_PATH = Path(__file__).resolve().parents[1] / "personal" / "github-poll.py"
SPEC = importlib.util.spec_from_file_location("github_poll", POLL_PATH)
poller = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(poller)


def pr(number, title, branch="feature/x", login="owner", typename="User", body="", rollup=None,
       repo="AISWFACTORY/jarvis-source", review=None, mergeable="MERGEABLE", updated="2026-11-06T10:00:00Z"):
    return {"number": number, "title": title, "url": f"https://github.com/{repo}/pull/{number}",
            "isDraft": False, "createdAt": updated, "updatedAt": updated, "headRefName": branch,
            "reviewDecision": review, "mergeable": mergeable, "body": body,
            "author": {"__typename": typename, "login": login}, "repository": {"nameWithOwner": repo},
            "commits": {"nodes": [{"commit": {"statusCheckRollup": {"state": rollup} if rollup else None}}]}}


def repo(name, rollup=None, suites=(), prs=()):
    return {"nameWithOwner": name, "url": f"https://github.com/{name}", "pushedAt": "2026-11-06T09:00:00Z",
            "defaultBranchRef": {"name": "main", "target": {
                "committedDate": "2026-11-06T09:00:00Z",
                "statusCheckRollup": {"state": rollup} if rollup else None,
                "checkSuites": {"nodes": list(suites)}}},
            "pullRequests": {"nodes": list(prs)}}


def suite(workflow, conclusion, run_id=1, status="COMPLETED"):
    return {"status": status, "conclusion": conclusion, "updatedAt": "2026-11-06T09:05:00Z", "app": {"slug": "github-actions"},
            "workflowRun": {"url": f"https://github.com/x/y/actions/runs/{run_id}", "runNumber": run_id, "event": "push",
                            "workflow": {"name": workflow}}}


class QueryTests(unittest.TestCase):
    def test_query_is_read_only_and_binds_repo_names_as_variables(self):
        text, variables = poller.build_query(["AISWFACTORY/jarvis-source", "owner/site"])
        self.assertNotIn("mutation", text.lower())
        self.assertIn("r0: repository(owner: $o0, name: $n0)", text)
        self.assertNotIn("AISWFACTORY", text)               # names never spliced into the text
        self.assertEqual(variables, {"o0": "AISWFACTORY", "n0": "jarvis-source", "o1": "owner", "n1": "site"})

    def test_settings_drop_invalid_repo_names(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "connections.json"
            path.write_text(json.dumps({"github": {"account": "ca_1", "home_repos": [
                "AISWFACTORY/jarvis-source", "bad name/x", "a/b\"){ viewer", "AISWFACTORY/jarvis-source"]}}))
            with mock.patch.object(poller, "CONNECTIONS", path):
                account, picked, off = poller.settings()
        self.assertEqual((account, picked, off), ("ca_1", ["AISWFACTORY/jarvis-source"], False))


class AgentTests(unittest.TestCase):
    def test_agent_detected_by_branch_bot_or_description(self):
        self.assertEqual(poller.agent_of(pr(1, "x", branch="dev/splash")), "Dev")
        self.assertEqual(poller.agent_of(pr(1, "x", branch="research-notes")), "Research")
        self.assertEqual(poller.agent_of(pr(1, "x", login="dependabot[bot]", typename="Bot")), "dependabot")
        self.assertEqual(poller.agent_of(pr(1, "x", body="Fixes\n\n🤖 Generated with [Claude Code](https://claude.com)")), "Agent")
        self.assertEqual(poller.agent_of(pr(1, "x", branch="feature/login")), "")


class SummaryTests(unittest.TestCase):
    def summary(self, picked=("AISWFACTORY/jarvis-source", "AISWFACTORY/hidden")):
        graph = {"data": {
            "viewer": {"login": "owner", "repositories": {"nodes": [
                repo("owner/site", "SUCCESS", [suite("Deploy", "SUCCESS", 2)]),
                repo("owner/quiet"),
            ]}},
            "r0": repo("AISWFACTORY/jarvis-source", "FAILURE", [suite("CI", "FAILURE", 7), suite("Lint", "SUCCESS", 8)], prs=[
                pr(18, "Splash redesign", branch="dev/splash", login="owner", rollup="FAILURE"),
                pr(19, "Someone else's", login="teammate"),
                pr(20, "Bot bump", login="renovate[bot]", typename="Bot", rollup="SUCCESS"),
            ]),
            "r1": None,
            "reviews": {"issueCount": 1, "nodes": [pr(21, "Tidy the voice loop", login="teammate")]},
            "mine": {"issueCount": 1, "nodes": [pr(18, "Splash redesign", branch="dev/splash", rollup="FAILURE"),
                                                 pr(22, "Docs", rollup="SUCCESS", updated="2026-11-06T12:00:00Z")]},
            "issues": {"issueCount": 3, "nodes": [{"number": 4, "title": "Bug", "url": "https://github.com/o/r/issues/4",
                                                   "updatedAt": "2026-11-06T08:00:00Z", "repository": {"nameWithOwner": "o/r"}}]},
        }}
        notes = [
            {"unread": True, "reason": "mention", "updated_at": "2026-11-06T11:00:00Z",
             "subject": {"title": "Ping", "type": "Issue", "url": "https://api.github.com/repos/o/r/issues/9"},
             "repository": {"full_name": "o/r"}},
            {"unread": True, "reason": "ci_activity", "updated_at": "2026-11-06T09:10:00Z",
             "subject": {"title": "CI workflow run failed for main branch", "type": "CheckSuite", "url": None},
             "repository": {"full_name": "AISWFACTORY/jarvis-source"}},
            {"unread": False, "reason": "comment", "updated_at": "2026-11-06T12:00:00Z",
             "subject": {"title": "Read already", "type": "PullRequest", "url": "https://api.github.com/repos/o/r/pulls/3"},
             "repository": {"full_name": "o/r"}},
        ]
        return poller.summarise(graph, notes, list(picked))

    def test_picked_repos_only_and_missing_reported(self):
        s = self.summary()
        self.assertEqual([r["repo"] for r in s["repos"]], ["AISWFACTORY/jarvis-source"])
        self.assertEqual(s["recent"], ["owner/site", "owner/quiet"])   # suggestions only
        self.assertEqual(s["missing"], ["AISWFACTORY/hidden"])
        self.assertTrue(s["repos"][0]["picked"])
        self.assertEqual(s["repos"][0]["state"], "failing")
        self.assertEqual(s["repos"][0]["link"], "https://github.com/x/y/actions/runs/7")

    def test_nothing_picked_falls_back_to_recent_and_account_wide(self):
        s = self.summary(picked=[])
        self.assertEqual([r["repo"] for r in s["repos"]], ["owner/site", "owner/quiet"])
        self.assertIsNone(s["repos"][1]["state"])
        self.assertEqual(s["notification_count"], 2)
        self.assertEqual(s["issue_count"], 3)

    def test_prs_include_agent_and_own_not_strangers_and_skip_reviews(self):
        s = self.summary()
        numbers = [p["number"] for p in s["prs"]]
        self.assertEqual(numbers[0], 18)                     # failing checks sort to the top
        self.assertEqual(sorted(numbers), [18, 20, 22])       # 19 (a person's PR) is not "yours"
        self.assertEqual(next(p for p in s["prs"] if p["number"] == 18)["agent"], "Dev")
        self.assertNotIn("body", s["prs"][0])                 # descriptions are never cached
        self.assertEqual([p["number"] for p in s["reviews"]], [21])

    def test_failures_and_notifications(self):
        s = self.summary()
        self.assertEqual(s["failures"], 2)                    # jarvis-source main + PR 18
        self.assertEqual(s["failing_repos"], ["AISWFACTORY/jarvis-source"])
        # Only the picked repo's notifications and issues; o/r is not picked.
        self.assertEqual(s["notification_count"], 1)
        self.assertTrue(s["notifications"][0]["failed"])
        self.assertEqual(s["notifications"][0]["url"], "https://github.com/AISWFACTORY/jarvis-source/actions")
        self.assertEqual(s["issue_count"], 0)
        everything = self.summary(picked=[])
        self.assertEqual(everything["notification_count"], 2)  # read notification dropped
        self.assertEqual(everything["notifications"][1]["url"], "https://github.com/o/r/issues/9")


class FixedFailureTests(unittest.TestCase):
    def test_fixed_build_failures_dropped_and_duplicates_merged(self):
        name = "AISWFACTORY/jarvis-source"
        graph = {"data": {"viewer": {"login": "owner", "repositories": {"nodes": []}},
                          "r0": repo(name, prs=[pr(1, "Fixed", branch="jarvis/fixed", login="jarvis-bot", rollup="SUCCESS"),
                                                pr(2, "Broken", branch="jarvis/broken", login="jarvis-bot", rollup="FAILURE")])}}
        def note(branch, at):
            return {"unread": True, "reason": "ci_activity", "updated_at": at,
                    "subject": {"title": f"Development checks workflow run failed for {branch} branch", "type": "CheckSuite"},
                    "repository": {"full_name": name}}
        notes = [note("jarvis/fixed", "2026-11-06T09:00:00Z"), note("jarvis/fixed", "2026-11-06T09:05:00Z"),
                 note("jarvis/broken", "2026-11-06T09:00:00Z"), note("jarvis/broken", "2026-11-06T09:10:00Z"),
                 note("jarvis/unknown", "2026-11-06T09:00:00Z")]
        s = poller.summarise(graph, notes, [name])
        titles = [n["title"] for n in s["notifications"]]
        self.assertEqual(len(titles), 2)                       # fixed branch gone; duplicates merged
        self.assertTrue(any("jarvis/broken" in t for t in titles))
        self.assertTrue(any("jarvis/unknown" in t for t in titles))   # no newer reading: keep it
        self.assertEqual(next(n for n in s["notifications"] if "broken" in n["title"])["at"], "2026-11-06T09:10:00Z")
        self.assertEqual(poller.failed_branch("CI workflow run failed for feature/x branch"), "feature/x")
        self.assertEqual(poller.failed_branch("Something else"), "")


class ReaderTests(unittest.TestCase):
    def test_corrupt_or_missing_cache_never_raises(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "github-cache.json"
            with mock.patch.object(server, "GITHUB_CACHE", path), mock.patch.object(server, "_github_configured", return_value=True):
                self.assertFalse(server.read_github()["connected"])
                for bad in ("null", "[]", "not json", '{"repos": "nope", "failures": "x"}'):
                    path.write_text(bad)
                    out = server.read_github()
                    self.assertFalse(out["connected"])
                    self.assertEqual(out["repos"], [])

    def test_unconfigured_github_hides_an_old_reading(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "github-cache.json"
            path.write_text(json.dumps({"connected": True, "last_success_at": "2026-11-06T10:00:00+00:00", "failures": 3}))
            with mock.patch.object(server, "GITHUB_CACHE", path), mock.patch.object(server, "_github_configured", return_value=False):
                out = server.read_github()
        self.assertFalse(out["connected"])
        self.assertIn("not connected", out["reason"])


class PickerTests(unittest.TestCase):
    def test_save_validates_normalises_and_limits(self):
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / "connections.json"
            config.write_text(json.dumps({"github": {"account": "ca_1"}}))
            with mock.patch.object(connections, "CONFIG", config), \
                 mock.patch.object(server, "start_github_refresh") as refresh, \
                 mock.patch.object(server, "read_github", return_value={}):
                saved = connections.save_github_repos({"repos": [
                    "https://github.com/AISWFACTORY/jarvis-source.git", "aiswfactory/JARVIS-source", "owner/site"]})
                self.assertEqual(saved["picked"], ["AISWFACTORY/jarvis-source", "owner/site"])
                refresh.assert_called_once_with(force=True)
                self.assertEqual(json.loads(config.read_text())["github"]["account"], "ca_1")
                for bad in ({"repos": "owner/site"}, {"repos": ["no-slash"]}, {"repos": ["a/b; rm -rf"]},
                            {"repos": [f"o/r{i}" for i in range(9)]}):
                    with self.assertRaises(connections.ConnectionError):
                        connections.save_github_repos(bad)


if __name__ == "__main__":
    unittest.main(verbosity=1)
