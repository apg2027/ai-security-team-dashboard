"""The agents' route into Jobs Manager: free reads, owner-approved changes, and setting the agents up.

Run: python3 app/test_jobs_tools.py   (no network; the Jobs Manager API is mocked)
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import yaml

import connection_actions as actions
import connections as c
import job_agents
import jobs_tools as tools

JOB = "11111111-2222-3333-4444-555555555555"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.calls = []
        self.answers = {}
        for patcher in (mock.patch.object(actions, "DATABASE", self.root / "queue.db"),
                        mock.patch.object(tools, "_call", side_effect=self.api),
                        mock.patch.object(c.context, "audit")):
            patcher.start()
            self.addCleanup(patcher.stop)

    def api(self, method, path, query=None, body=None, timeout=30):
        self.calls.append((method, path, query, body))
        answer = self.answers.get((method, path), {"ok": True})
        if isinstance(answer, Exception):
            raise answer
        return answer

    def request(self, profile="default", operation="set_job_status", arguments=None):
        return tools.request_change({"operation": operation, "summary": "Mark it",
                                     "arguments": {"job_id": JOB, "status": "interested"} if arguments is None else arguments},
                                    profile)


class ReadTests(Base):
    def test_jobs_are_summarised(self):
        self.answers[("GET", "jobs/")] = {"total": 1, "limit": 25, "offset": 0, "data": [{"id": JOB, "title": "A", "score_breakdown": {}}]}
        result = tools.read("jobs_manager_find_jobs", {"min_score": 50})
        self.assertEqual(result["jobs"], [{"id": JOB, "title": "A"}])
        self.assertEqual(self.calls[0][2], {"limit": 25, "min_score": 50})

    def test_private_profile_fields_stay_out(self):
        self.answers[("GET", "profile/")] = {"full_name": "A", "ethnicity": "x", "gender": "x", "disability_status": "x",
                                             "veteran_status": "x", "inbound_parse_token": "secret", "address_line": "x"}
        self.assertEqual(tools.read("jobs_manager_get_candidate", {}), {"full_name": "A"})

    def test_a_job_is_labelled_untrusted(self):
        self.assertIn("untrusted", tools.read("jobs_manager_get_job", {"job_id": JOB})["note"])

    def test_bad_input_never_reaches_the_api(self):
        for name, arguments in (("jobs_manager_get_job", {"job_id": "../admin/users"}),
                                ("jobs_manager_get_job", {}),
                                ("jobs_manager_find_jobs", {"limit": 5000}),
                                ("jobs_manager_find_jobs", {"limit": True}),
                                ("jobs_manager_find_jobs", {"secret": "x"}),
                                ("jobs_manager_delete_everything", {})):
            with self.assertRaises(tools.JobsError, msg=name):
                tools.read(name, arguments)
        self.assertEqual(self.calls, [])


class ChangeTests(Base):
    """The approval path, for an operation the owner keeps behind approval."""
    def setUp(self):
        super().setUp()
        patcher = mock.patch.object(tools, "APPROVAL_REQUIRED", frozenset(tools.OPERATIONS))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_request_runs_nothing_until_approved(self):
        requested = self.request()
        self.assertEqual(requested["status"], "pending")
        self.assertEqual(self.calls, [])
        self.assertEqual(actions.decide({"id": requested["id"]}, "approve")["status"], "succeeded")
        self.assertEqual(self.calls, [("PATCH", "jobs/" + JOB, None, {"status": "interested"})])

    def test_it_appears_in_the_approval_list(self):
        self.request()
        row = actions.list_actions()[0]
        self.assertEqual((row["provider"], row["status"], row["summary"]), ("jobsmgr", "pending", "Mark it"))

    def test_an_agent_cannot_approve_its_own_request(self):
        requested = self.request()
        with self.assertRaises(c.ConnectionError):
            actions.decide({"id": requested["id"]}, "approve", profile="default")
        self.assertEqual(self.calls, [])

    def test_a_change_runs_only_once(self):
        requested = self.request()
        actions.decide({"id": requested["id"]}, "approve")
        with self.assertRaises(c.ConnectionError):
            actions.decide({"id": requested["id"]}, "approve")
        self.assertEqual(len(self.calls), 1)

    def test_rejected_changes_do_not_run(self):
        requested = self.request()
        self.assertEqual(actions.decide({"id": requested["id"]}, "reject")["status"], "rejected")
        self.assertEqual(self.calls, [])

    def test_a_repeat_request_is_not_queued_twice(self):
        first = self.request()
        self.assertEqual(self.request()["id"], first["id"])

    def test_each_agent_is_limited_to_its_job(self):
        with self.assertRaises(tools.JobsError):
            self.request("job-reader")
        with self.assertRaises(tools.JobsError):
            self.request("cv-adapter")
        with self.assertRaises(tools.JobsError):
            self.request("research")
        self.assertEqual(self.request("headhunter")["status"], "pending")

    def test_tool_lists_follow_the_role(self):
        names = lambda profile: {tool["name"] for tool in tools.tools(profile)}
        self.assertNotIn("jobs_manager_request_change", names("job-reader"))
        self.assertIn("jobs_manager_find_jobs", names("job-reader"))
        self.assertIn("jobs_manager_request_change", names("headhunter"))

    def test_invalid_change_is_refused(self):
        for arguments in ({"job_id": JOB, "status": "deleted"}, {"job_id": "x", "status": "viewed"}, {"status": "viewed"}):
            with self.assertRaises(tools.JobsError):
                self.request(arguments=arguments)

    def test_status_is_private_to_the_requesting_agent(self):
        requested = self.request()
        self.assertEqual(tools.change_status({"id": requested["id"]}, "default")["status"], "pending")
        with self.assertRaises(tools.JobsError):
            tools.change_status({"id": requested["id"]}, "headhunter")

    def test_a_refusal_is_reported_as_failed(self):
        self.answers[("PATCH", "jobs/" + JOB)] = tools.JobsError("no")
        requested = self.request()
        self.assertEqual(actions.decide({"id": requested["id"]}, "approve")["status"], "failed")

    def test_an_unknown_outcome_is_never_retried(self):
        self.answers[("PATCH", "jobs/" + JOB)] = TimeoutError()
        requested = self.request()
        self.assertEqual(actions.decide({"id": requested["id"]}, "approve")["status"], "uncertain")
        with self.assertRaises(c.ConnectionError):
            actions.decide({"id": requested["id"]}, "approve")

    def test_a_slow_change_finishes_after_the_popup_returns(self):
        requested = self.request()
        with mock.patch.object(tools, "FOREGROUND_SECONDS", 0), mock.patch.object(tools, "execute", side_effect=lambda *a: __import__("time").sleep(0.2) or {"ok": 1}):
            self.assertEqual(actions.decide({"id": requested["id"]}, "approve")["status"], "executing")
            __import__("time").sleep(0.5)
        self.assertEqual(tools.change_status({"id": requested["id"]}, "default")["status"], "succeeded")

class DirectChangeTests(Base):
    """Jobs Manager changes the owner lets agents make without approval."""
    def setUp(self):
        super().setUp()
        self.started = []

        def start(key):  # stands in for the separate process
            worker = __import__("threading").Thread(target=tools.run_recorded, args=(key,))
            self.started.append(worker)
            worker.start()

        patcher = mock.patch.object(tools, "_start", side_effect=start)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_nothing_needs_approval_today(self):
        self.assertEqual(tools.APPROVAL_REQUIRED, frozenset())

    def test_a_change_runs_straight_away(self):
        result = self.request()
        self.assertEqual(result["status"], "succeeded")
        self.assertEqual(self.calls, [("PATCH", "jobs/" + JOB, None, {"status": "interested"})])

    def test_it_shows_as_handled_never_as_waiting(self):
        self.request()
        self.assertEqual([row["status"] for row in actions.list_actions()], ["succeeded"])

    def test_it_cannot_be_approved_into_running_twice(self):
        requested = self.request()
        with self.assertRaises(c.ConnectionError):
            actions.decide({"id": requested["id"]}, "approve")
        self.assertEqual(len(self.calls), 1)

    def test_running_it_again_does_nothing(self):
        requested = self.request()
        tools.run_recorded(requested["id"])
        self.assertEqual(len(self.calls), 1)

    def test_roles_still_limit_what_each_agent_may_change(self):
        for profile in ("job-reader", "cv-adapter", "research"):
            with self.assertRaises(tools.JobsError, msg=profile):
                self.request(profile)
        self.assertEqual(self.calls, [])

    def test_a_refusal_is_reported_and_may_be_tried_again(self):
        self.answers[("PATCH", "jobs/" + JOB)] = tools.JobsError("no")
        first = self.request()
        self.assertEqual(first["status"], "failed")
        self.assertNotEqual(self.request()["id"], first["id"])

    def test_an_unknown_outcome_is_reported_as_uncertain(self):
        self.answers[("PATCH", "jobs/" + JOB)] = TimeoutError()
        self.assertEqual(self.request()["status"], "uncertain")

    def test_a_long_change_keeps_running_after_the_agent_returns(self):
        with mock.patch.object(tools, "FOREGROUND_SECONDS", 0), \
                mock.patch.object(tools, "execute", side_effect=lambda *a: __import__("time").sleep(0.3) or {"ok": 1}):
            requested = self.request()
            self.assertEqual(requested["status"], "executing")
            self.assertEqual(self.request()["id"], requested["id"])  # not started twice while it runs
            for worker in self.started:
                worker.join()
        self.assertEqual(tools.change_status({"id": requested["id"]}, "default")["status"], "succeeded")


class ScanAndTailorTests(Base):
    def test_a_scan_runs_every_step(self):
        self.answers[("POST", "scan/begin")] = {"enabled_boards": ["linkedin"]}
        self.answers[("POST", "scan/discover/linkedin")] = {"scan_id": "s1"}
        self.answers[("GET", "scan/status/s1")] = {"status": "completed", "found": 3, "new": 2, "bd_requests": 1}
        with mock.patch.object(tools, "SCAN_POLL_SECONDS", 0):
            result = tools.execute("JOBSMGR_START_SCAN", {})
        self.assertEqual((result["found"], result["new"]), (3, 2))
        self.assertEqual([call[1] for call in self.calls][-2:], ["scan/commit", "scan/score"])

    def test_tailoring_needs_a_base_cv(self):
        self.answers[("GET", "profile/")] = {"base_cv_markdown": " "}
        self.assertIn("error", tools.execute("JOBSMGR_TAILOR_CV", {"job_id": JOB}))
        self.assertEqual(len(self.calls), 1)

    def test_tailoring_runs_both_passes(self):
        self.answers[("GET", "profile/")] = {"base_cv_markdown": "CV"}
        self.answers[("POST", "tailor/analyze")] = {"material_id": "m1"}
        self.assertEqual(tools.execute("JOBSMGR_TAILOR_CV", {"job_id": JOB})["material_id"], "m1")
        self.assertEqual(self.calls[-1][3], {"material_id": "m1", "user_metrics": {}})


class GuardTests(unittest.TestCase):
    def verdict(self, tool, arguments):
        script = Path(__file__).with_name("connection_guard.py")
        return subprocess.run([sys.executable, str(script)], input=json.dumps({"tool_name": tool, "arguments": arguments}),
                              capture_output=True, text=True, check=True).stdout

    def test_direct_routes_are_blocked_in_a_shell(self):
        for command in ("curl http://127.0.0.1:8979/api/v1/jobs/", "curl -X PATCH localhost:8979/x",
                        "curl http://127.0.0.1:8911/api/jobsmgr/v1/jobs/", "psql jobsmgr_local -c 'select 1'"):
            self.assertEqual(json.loads(self.verdict("terminal", {"command": command}))["decision"], "block", command)

    def test_working_on_the_code_is_not_blocked(self):
        for command in ("cat app/jobsmgr_local_api.py", "grep -n '/api/jobsmgr/' app/server.py"):
            self.assertEqual(self.verdict("terminal", {"command": command}), "", command)

    def test_the_tools_themselves_are_allowed(self):
        self.assertEqual(self.verdict("mcp__scylax_jobs__jobs_manager_find_jobs", {"search": "127.0.0.1:8979"}), "")


class SetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home, self.data = Path(self.tmp.name) / "hermes", Path(self.tmp.name) / "data"
        self.data.mkdir()
        (self.home / "profiles").mkdir(parents=True)
        self.write(self.home, {"model": {"default": "m"}, "mcp_servers": {"scylax-connections": {"command": "x", "args": ["y", "default"]}}})
        self.made = []

    def write(self, home, config):
        home.mkdir(parents=True, exist_ok=True)
        (home / "config.yaml").write_text(yaml.safe_dump(config))

    def create(self, key, description, soul):
        """Like Hermes' clone of the default profile."""
        self.made.append(key)
        home = self.home / "profiles" / key
        self.write(home, yaml.safe_load((self.home / "config.yaml").read_text()))
        (home / "SOUL.md").write_text(soul)

    def run_setup(self):
        return job_agents.ensure(self.home, self.data, self.create)

    def servers(self, home):
        return yaml.safe_load((home / "config.yaml").read_text())["mcp_servers"]

    def test_the_three_agents_are_created_with_their_skills_and_tools(self):
        self.assertEqual(sorted(self.run_setup()), ["cv-adapter", "headhunter", "job-reader"])
        home = self.home / "profiles" / "headhunter"
        self.assertTrue((home / "SOUL.md").read_text().startswith("Your name is Headhunter."))
        self.assertTrue((home / "skills/jobs/job-scout-headhunter/SKILL.md").is_file())
        self.assertEqual(self.servers(home)["scylax-jobs"]["args"][1:], ["headhunter"])

    def test_new_agents_do_not_inherit_the_default_agents_connections(self):
        self.run_setup()
        self.assertNotIn("scylax-connections", self.servers(self.home / "profiles" / "cv-adapter"))

    def test_the_default_agent_keeps_its_connections_and_gains_the_tools(self):
        self.run_setup()
        servers = self.servers(self.home)
        self.assertIn("scylax-connections", servers)
        self.assertEqual(servers["scylax-jobs"]["args"][1:], ["default"])
        self.assertTrue((self.home / "skills/jobs/jobs-manager/SKILL.md").is_file())

    def test_running_again_changes_nothing(self):
        self.run_setup()
        before = (self.home / "config.yaml").stat().st_mtime_ns
        self.made.clear()
        self.assertEqual(self.run_setup(), [])
        self.assertEqual(self.made, [])
        self.assertEqual((self.home / "config.yaml").stat().st_mtime_ns, before)

    def test_an_existing_profile_is_not_overwritten(self):
        home = self.home / "profiles" / "headhunter"
        self.write(home, {"model": {"default": "mine"}})
        (home / "SOUL.md").write_text("Mine")
        self.run_setup()
        self.assertNotIn("headhunter", self.made)
        self.assertEqual((home / "SOUL.md").read_text(), "Mine")

    def test_a_deleted_agent_stays_deleted(self):
        self.run_setup()
        import shutil
        shutil.rmtree(self.home / "profiles" / "job-reader")
        self.made.clear()
        self.run_setup()
        self.assertEqual(self.made, [])
        self.assertFalse((self.home / "profiles" / "job-reader").exists())

    def test_the_tool_path_is_refreshed_when_the_app_moves(self):
        self.run_setup()
        config = yaml.safe_load((self.home / "config.yaml").read_text())
        config["mcp_servers"]["scylax-jobs"]["command"] = "/old/python"
        (self.home / "config.yaml").write_text(yaml.safe_dump(config))
        self.run_setup()
        self.assertEqual(self.servers(self.home)["scylax-jobs"]["command"], sys.executable)


if __name__ == "__main__":
    unittest.main()
