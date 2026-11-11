"""Job Reader's posting fetch: the page is parsed safely, credit is only spent when needed, and only it gets the tool.

Run: python3 app/test_job_postings.py   (no network; Bright Data and the database are stubbed)
"""
import hashlib
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

sys.dont_write_bytecode = True

import job_agents
import job_postings as postings
import jobs_tools as tools

JOB = "11111111-2222-3333-4444-555555555555"
URL = "https://uk.linkedin.com/jobs/view/engineer-at-ohme-4242"
ADVERT = "We are hiring an engineer to build charging software for electric cars."
PAGE = f"""<html><body><p>Sign in to see more</p>
<div class="description__text"><section><div class="show-more-less-html__markup relative
  overflow-hidden"><strong>About us</strong><br>{ADVERT}<p>Open paragraph<ul><li>Python &amp; SQL</li>
  <li>Teamwork</li></ul><div>Nested block</div></div></section></div>
<div>Similar jobs you may like</div></body></html>"""


class ParsingTests(unittest.TestCase):
    def test_the_advert_is_returned_as_readable_text(self):
        text = postings.extract_description(PAGE)
        self.assertIn(ADVERT, text)
        self.assertIn("- Python & SQL\n", text)
        self.assertIn("About us\n", text)

    def test_nested_blocks_are_kept_and_the_rest_of_the_page_is_not(self):
        text = postings.extract_description(PAGE)
        self.assertIn("Nested block", text)
        self.assertNotIn("Similar jobs", text)
        self.assertNotIn("Sign in", text)

    def test_a_page_without_the_block_gives_nothing(self):
        self.assertEqual(postings.extract_description("<div>Page not found</div>"), "")

    def test_very_long_adverts_are_cut(self):
        page = f'<div class="{postings.DESCRIPTION_CLASS}">{"word " * 20000}</div>'
        self.assertLessEqual(len(postings.extract_description(page)), postings.MAX_CHARS)

    def test_only_linkedin_job_pages_can_be_fetched(self):
        self.assertTrue(postings.is_linkedin_posting(URL))
        for url in ("http://uk.linkedin.com/jobs/view/1", "https://linkedin.com.example.com/jobs/view/1",
                    "https://example.com/jobs/view/1", "https://uk.linkedin.com/company/1", "", None):
            self.assertFalse(postings.is_linkedin_posting(url), url)


class RetrieveTests(unittest.TestCase):
    def setUp(self):
        self.job = {"source_url": URL, "description": ""}
        self.backend = SimpleNamespace(
            fetch_one=mock.Mock(side_effect=lambda *args: self.job),
            execute_query=mock.Mock(), check_rate_limit=mock.Mock(),
            settings=SimpleNamespace(brightdata_api_token="token", brightdata_unlocker_zone="zone"))
        self.download = mock.Mock(return_value=PAGE)
        for patcher in (mock.patch.object(postings, "_backend", return_value=self.backend),
                        mock.patch.object(postings, "_download", self.download)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def nothing_was_spent(self):
        self.download.assert_not_called()
        self.backend.check_rate_limit.assert_not_called()
        self.backend.execute_query.assert_not_called()

    def test_a_missing_description_is_fetched_and_saved(self):
        result = postings.retrieve(JOB, "owner")
        self.assertEqual(result["status"], "fetched")
        self.assertIn(ADVERT, result["description"])
        self.download.assert_called_once_with(URL, self.backend.settings)
        sql, parameters = self.backend.execute_query.call_args.args
        self.assertIn("COALESCE(description, '') = ''", sql)
        self.assertEqual(parameters, (result["description"], JOB))

    def test_a_saved_description_spends_nothing(self):
        self.job["description"] = ADVERT
        result = postings.retrieve(JOB, "owner")
        self.assertEqual((result["status"], result["description"]), ("already_saved", ADVERT))
        self.nothing_was_spent()

    def test_an_unknown_job_spends_nothing(self):
        self.job = None
        self.assertEqual(postings.retrieve(JOB, "owner")["status"], "unavailable")
        self.nothing_was_spent()

    def test_another_site_spends_nothing(self):
        self.job["source_url"] = "https://example.com/jobs/1"
        self.assertEqual(postings.retrieve(JOB, "owner")["status"], "unavailable")
        self.nothing_was_spent()

    def test_no_bright_data_key_spends_nothing(self):
        self.backend.settings.brightdata_api_token = ""
        self.assertEqual(postings.retrieve(JOB, "owner")["status"], "unavailable")
        self.nothing_was_spent()

    def test_the_daily_limit_stops_the_download(self):
        self.backend.check_rate_limit.side_effect = RuntimeError("limit")
        with self.assertRaises(RuntimeError):
            postings.retrieve(JOB, "owner")
        self.backend.check_rate_limit.assert_called_once_with("owner", postings.RATE_ACTION, postings.DAILY_LIMIT)
        self.download.assert_not_called()

    def test_a_failed_download_saves_nothing_and_gives_no_request_detail(self):
        self.download.side_effect = OSError("Bearer secret-token")
        result = postings.retrieve(JOB, "owner")
        self.assertEqual(result["status"], "unavailable")
        self.assertNotIn("secret-token", result["reason"])
        self.backend.execute_query.assert_not_called()

    def test_an_expired_posting_saves_nothing(self):
        self.download.return_value = "<div>This job is no longer available</div>"
        self.assertEqual(postings.retrieve(JOB, "owner")["status"], "unavailable")
        self.backend.execute_query.assert_not_called()


class ToolTests(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.object(tools, "_call", return_value={"status": "fetched", "description": ADVERT})
        self.call = patcher.start()
        self.addCleanup(patcher.stop)

    def test_only_job_reader_is_offered_the_tool(self):
        def offered(profile):
            return tools.POSTING_TOOL in [tool["name"] for tool in tools.tools(profile)]
        self.assertTrue(offered("job-reader"))
        for profile in ("default", "headhunter", "cv-adapter", "assistant", ""):
            self.assertFalse(offered(profile), profile)

    def test_other_agents_are_refused_before_anything_is_called(self):
        with self.assertRaises(tools.JobsError):
            tools.fetch_posting({"job_id": JOB}, "headhunter")
        self.call.assert_not_called()

    def test_an_agent_can_only_name_a_job(self):
        for arguments in ({"job_id": "../../admin"}, {"job_id": JOB, "url": "https://example.com"}, {}):
            with self.assertRaises(tools.JobsError):
                tools.fetch_posting(arguments, "job-reader")
        self.call.assert_not_called()

    def test_the_result_carries_the_untrusted_warning(self):
        result = tools.fetch_posting({"job_id": JOB}, "job-reader")
        self.assertEqual(self.call.call_args.args[:2], ("POST", f"jobs/{JOB}/posting"))
        self.assertIn("untrusted", result["note"])


class SkillRefreshTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        self.skill = self.home / "skills/jobs/job-scout-job-reader/SKILL.md"
        self.skill.parent.mkdir(parents=True)
        current = job_agents.ASSETS / "skills/job-scout-job-reader/SKILL.md"
        self.current = current.read_text(encoding="utf-8")
        retired = {"job-scout-job-reader": (hashlib.sha256(b"old text").hexdigest(),)}
        patcher = mock.patch.object(job_agents, "RETIRED_SKILLS", retired)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_copy_of_an_earlier_version_is_updated(self):
        self.skill.write_bytes(b"old text")
        job_agents._refresh_skill(self.home, "job-scout-job-reader")
        self.assertEqual(self.skill.read_text(encoding="utf-8"), self.current)

    def test_a_copy_the_owner_edited_is_left_alone(self):
        self.skill.write_bytes(b"my own edits")
        job_agents._refresh_skill(self.home, "job-scout-job-reader")
        self.assertEqual(self.skill.read_bytes(), b"my own edits")

    def test_the_shipped_skill_names_the_tool_and_not_browser_tools(self):
        self.assertIn(tools.POSTING_TOOL, self.current)
        self.assertNotIn("browser tools", self.current)


if __name__ == "__main__":
    unittest.main()
