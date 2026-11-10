"""A service paused or removed in Connections stops being fetched and leaves Home at once.

Run: python3 app/test_service_off.py   (no network; nothing outside a temp folder is written)
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import server

POLL_PATH = Path(__file__).resolve().parents[1] / "personal" / "comms-poll.py"
SPEC = importlib.util.spec_from_file_location("comms_poll_off", POLL_PATH)
poller = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(poller)

READING = {"connected": True, "unread": 5, "week": 2, "items": [{"subject": "private"}], "partial": False, "calls_made": 1}


class PollerTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.settings = self.root / "connections.json"
        for name, value in (("CONNECTIONS", self.settings), ("CACHE", self.root / "cache.json"),
                            ("REFRESH", self.root / "refresh.json"), ("LOCKFILE", self.root / "lock")):
            patcher = mock.patch.object(poller, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_poller(self, settings):
        self.settings.write_text(json.dumps(settings))
        (self.root / "cache.json").write_text(json.dumps({"mail": dict(READING), "calendar": dict(READING)}))
        with mock.patch.object(sys, "argv", ["poll", "--force"]), \
                mock.patch.object(poller, "poll_all_mail", return_value=dict(READING)) as mail, \
                mock.patch.object(poller, "poll_all_calendars", return_value=dict(READING)) as calendar:
            poller.main()
        return mail, calendar, json.loads((self.root / "cache.json").read_text())

    def test_a_removed_service_is_not_fetched_and_its_details_are_cleared(self):
        mail, calendar, cache = self.run_poller({"gmail": {"account": "a", "removed": True},
                                                 "googlecalendar": {"account": "b"}})
        mail.assert_not_called()
        calendar.assert_called_once()
        self.assertFalse(cache["mail"]["connected"])
        self.assertNotIn("items", cache["mail"])
        self.assertNotIn("unread", cache["mail"])
        self.assertTrue(cache["calendar"]["connected"])

    def test_a_paused_service_is_treated_the_same(self):
        mail, calendar, cache = self.run_poller({"gmail": {"account": "a"}, "googlecalendar": {"account": "b", "paused": True}})
        calendar.assert_not_called()
        mail.assert_called_once()
        self.assertEqual(cache["calendar"]["refresh_state"], "off")

    def test_a_finished_refresh_is_not_reported_as_partial(self):
        self.run_poller({"gmail": {"account": "a", "removed": True}, "googlecalendar": {"account": "b", "removed": True}})
        self.assertEqual(json.loads((self.root / "refresh.json").read_text())["state"], "completed")


class HomeTests(unittest.TestCase):
    def read(self, settings):
        with tempfile.TemporaryDirectory() as folder:
            cache = Path(folder) / "cache.json"
            cache.write_text(json.dumps({"checked_at": "2026-11-10T07:00:00+00:00",
                                         "mail": dict(READING), "calendar": dict(READING)}))
            with mock.patch.object(server, "COMMS_CACHE", cache), mock.patch("connections.load", return_value=settings), \
                    mock.patch("connections.calendar_selection", return_value={"revision": 0, "account": "", "calendars": []}):
                return server.read_capabilities()

    def test_home_hides_a_removed_service_before_the_next_fetch(self):
        caps = self.read({"gmail": {"removed": True}})
        self.assertFalse(caps["mail"]["connected"])
        self.assertIsNone(caps["mail"]["count"])
        self.assertEqual(caps["mail"]["items"], [])
        self.assertIn("Gmail", caps["mail"]["reason"])
        self.assertTrue(caps["calendar"]["connected"])

    def test_active_services_are_unchanged(self):
        self.assertEqual(self.read({"gmail": {"account": "a"}})["mail"]["count"], 5)


if __name__ == "__main__":
    unittest.main()
