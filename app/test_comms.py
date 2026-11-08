import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

import server


POLL_PATH = Path(__file__).resolve().parents[1] / "personal" / "comms-poll.py"
SPEC = importlib.util.spec_from_file_location("comms_poll", POLL_PATH)
poller = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(poller)


class EventNormalisationTests(unittest.TestCase):
    def test_missing_end_does_not_create_an_instant_meeting(self):
        self.assertIsNone(poller.normalise_event(
            {"id": "bad", "start": {"dateTime": "2026-11-06T10:00:00+00:00"}},
            {"id": "primary"}, "Europe/London"))

    def test_timed_event_keeps_identity_interval_and_safe_details(self):
        event = poller.normalise_event({
            "id": "evt-1",
            "status": "confirmed",
            "summary": "Review",
            "start": {"dateTime": "2026-11-06T23:30:00+00:00"},
            "end": {"dateTime": "2026-11-07T00:30:00+00:00"},
            "location": "Room 4",
            "htmlLink": "https://calendar.google.com/event?eid=1",
            "hangoutLink": "https://meet.google.com/abc-defg-hij",
        }, {"id": "primary", "name": "Work"}, "Europe/London")
        self.assertEqual(event["uid"], "primary:evt-1")
        self.assertEqual(event["start"], "2026-11-06T23:30:00+00:00")
        self.assertEqual(event["end"], "2026-11-07T00:30:00+00:00")
        self.assertEqual(event["calendar_name"], "Work")
        self.assertEqual(event["location"], "Room 4")
        self.assertEqual(event["event_url"], "https://calendar.google.com/event?eid=1")
        self.assertEqual(event["join_url"], "https://meet.google.com/abc-defg-hij")

    def test_all_day_event_uses_exclusive_calendar_dates(self):
        event = poller.normalise_event({
            "id": "holiday",
            "start": {"date": "2026-11-06"},
            "end": {"date": "2026-11-08"},
            "summary": "Conference",
        }, {"id": "primary", "name": "Primary"}, "Europe/London")
        self.assertTrue(event["all_day"])
        self.assertEqual(event["start"], "2026-11-06")
        self.assertEqual(event["end"], "2026-11-08")

    def test_invalid_or_missing_start_is_rejected_without_hiding_valid_events(self):
        self.assertIsNone(poller.normalise_event(
            {"id": "bad", "start": {"date": "06/11/2026"}, "summary": "Bad"},
            {"id": "primary", "name": "Primary"}, "Europe/London"))
        good = poller.normalise_events([
            {"id": "bad", "start": {}, "summary": "Bad"},
            {"id": "good", "start": {"date": "2026-11-09"},
             "end": {"date": "2026-11-10"}, "summary": "Good"},
        ], {"id": "primary", "name": "Primary"}, "Europe/London")
        self.assertEqual([event["summary"] for event in good], ["Good"])


class CacheMergeTests(unittest.TestCase):
    def setUp(self):
        self.attempt = "2026-11-06T19:00:00+00:00"

    def test_temporary_failure_retains_last_success_and_records_error(self):
        previous = {
            "connected": True, "connection_status": "connected",
            "last_success_at": "2026-11-06T18:00:00+00:00",
            "account_id": "work", "unread": 7, "items": [{"subject": "Saved"}],
        }
        merged = poller.merge_source(
            previous, {"connected": False, "error": "request timed out"},
            self.attempt, "work")
        self.assertTrue(merged["connected"])
        self.assertEqual(merged["unread"], 7)
        self.assertEqual(merged["items"], [{"subject": "Saved"}])
        self.assertEqual(merged["last_success_at"], previous["last_success_at"])
        self.assertEqual(merged["last_attempt_at"], self.attempt)
        self.assertEqual(merged["last_error"], "request timed out")
        self.assertEqual(merged["refresh_state"], "error")

    def test_successful_empty_result_replaces_old_items(self):
        previous = {"connected": True, "account_id": "work",
                    "items": [{"subject": "Old"}], "unread": 1}
        merged = poller.merge_source(
            previous, {"connected": True, "items": [], "unread": 0},
            self.attempt, "work")
        self.assertEqual(merged["items"], [])
        self.assertEqual(merged["unread"], 0)
        self.assertEqual(merged["last_success_at"], self.attempt)
        self.assertIsNone(merged["last_error"])

    def test_partial_calendar_result_reports_failed_source(self):
        merged = poller.merge_source({}, {"connected": True, "items": [], "partial": True,
            "error": "Shared: permission denied"}, self.attempt, "work", 1)
        self.assertEqual(merged["refresh_state"], "partial")
        self.assertEqual(merged["last_error"], "Shared: permission denied")

    def test_account_change_never_retains_previous_account_data(self):
        previous = {
            "connected": True, "account_id": "old",
            "last_success_at": "2026-11-06T18:00:00+00:00",
            "items": [{"subject": "Old account"}], "unread": 1,
        }
        merged = poller.merge_source(
            previous, {"connected": False, "error": "request timed out"},
            self.attempt, "new")
        self.assertFalse(merged["connected"])
        self.assertEqual(merged.get("items"), [])
        self.assertNotIn("unread", merged)
        self.assertEqual(merged["account_id"], "new")

    def test_selection_revision_change_marks_old_calendar_data_superseded(self):
        previous = {
            "connected": True, "account_id": "work", "selection_revision": 2,
            "last_success_at": "2026-11-06T18:00:00+00:00",
            "items": [{"summary": "Old selection"}], "week": 1,
        }
        merged = poller.merge_source(
            previous, {"connected": False, "error": "superseded"},
            self.attempt, "work", selection_revision=3)
        self.assertFalse(merged["connected"])
        self.assertEqual(merged["items"], [])
        self.assertTrue(merged["superseded"])
        self.assertEqual(merged["selection_revision"], 3)


class CapabilityTests(unittest.TestCase):
    def test_each_source_age_uses_its_own_success_timestamp(self):
        cache = {
            "schema_version": 2,
            "mail": {
                "connected": True, "unread": 2, "items": [],
                "last_success_at": "2026-11-06T19:55:00+00:00",
                "last_attempt_at": "2026-11-06T19:56:00+00:00",
            },
            "calendar": {
                "connected": True, "week": 1, "items": [],
                "last_success_at": "2026-11-06T19:00:00+00:00",
                "last_attempt_at": "2026-11-06T19:57:00+00:00",
                "last_error": "temporary failure",
            },
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cache.json"
            path.write_text(json.dumps(cache))
            with mock.patch.object(server, "COMMS_CACHE", path), mock.patch(
                    "server.datetime.datetime") as dt:
                dt.now.return_value = datetime(2026, 11, 6, 20, 0, tzinfo=timezone.utc)
                dt.fromisoformat.side_effect = datetime.fromisoformat
                caps = server.read_capabilities()
        self.assertEqual(caps["mail"]["age_min"], 5)
        self.assertFalse(caps["mail"]["stale"])
        self.assertEqual(caps["calendar"]["age_min"], 60)
        self.assertTrue(caps["calendar"]["stale"])
        self.assertEqual(caps["calendar"]["reason"], "temporary failure")

    def test_corrupt_cache_returns_cold_start_without_raising(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cache.json"
            path.write_text("{broken")
            with mock.patch.object(server, "COMMS_CACHE", path):
                caps = server.read_capabilities()
        self.assertIsNone(caps["mail"]["count"])
        self.assertEqual(caps["calendar"]["refresh_state"], "waiting")


class SelectedCalendarTests(unittest.TestCase):
    def test_all_selected_calendar_failures_keep_old_success_timestamp(self):
        previous = {"connected": True, "account_id": "work", "selection_revision": 1,
                    "last_success_at": "2026-11-06T18:00:00+00:00", "week": 1,
                    "items": [{"uid": "primary:old"}]}
        with mock.patch.object(poller, "run_tool", return_value=(None, "timeout")):
            result = poller.poll_calendar("work", [{"id": "primary", "name": "Primary"}], previous)
        merged = poller.merge_source(previous, result, "2026-11-06T19:00:00+00:00", "work", 1)
        self.assertEqual(merged["last_success_at"], previous["last_success_at"])
        self.assertEqual(merged["refresh_state"], "error")

    def test_aggregates_distinct_calendars_and_retains_one_failed_source(self):
        selection = [{"id": "primary", "name": "Work"}, {"id": "shared", "name": "Shared"}]
        def provider(_slug, args, _account):
            if args["calendarId"] == "shared":
                return None, "permission denied"
            return {"timeZone": "Europe/London", "items": [{
                "id": "same", "summary": "Review", "start": {"dateTime": "2099-01-01T10:00:00+00:00"},
                "end": {"dateTime": "2099-01-01T11:00:00+00:00"}}]}, None
        saved = {"calendar_sources": {"shared": {"name": "Shared", "items": [{
            "uid": "shared:same", "summary": "Review", "start": "2099-01-01T09:00:00+00:00",
            "end": "2099-01-01T10:00:00+00:00", "all_day": False}]}}}
        with mock.patch.object(poller, "run_tool", side_effect=provider):
            result = poller.poll_calendar("work", selection, saved)
        self.assertEqual({e["uid"] for e in result["items"]}, {"primary:same", "shared:same"})
        self.assertTrue(result["partial"])
        self.assertEqual(result["calendar_sources"]["shared"]["refresh_state"], "error")


class DaylightSavingTests(unittest.TestCase):
    """UK clocks went back at 01:00 UTC on 25 October 2026 (BST -> GMT)."""
    LONDON = ZoneInfo("Europe/London")

    def poll_at(self, fixed_now, items):
        class FixedDateTime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed_now.astimezone(tz) if tz else fixed_now.replace(tzinfo=None)

        def provider(_slug, _args, _account):
            return {"timeZone": "Europe/London", "items": items}, None
        selection = [{"id": "primary", "name": "Primary", "timezone": "Europe/London"}]
        with (mock.patch.object(poller, "run_tool", side_effect=provider),
              mock.patch.object(poller, "datetime", FixedDateTime)):
            return poller.poll_calendar("work", selection, {})

    def test_fixture_dates_straddle_the_clock_change(self):
        self.assertEqual(datetime(2026, 10, 24, 12, tzinfo=self.LONDON).utcoffset(), timedelta(hours=1))
        self.assertEqual(datetime(2026, 10, 25, 12, tzinfo=self.LONDON).utcoffset(), timedelta(0))

    def test_all_day_sorts_at_local_midnight_and_counts_use_display_zone(self):
        items = [
            {"id": "late", "summary": "After change", "start": {"dateTime": "2026-10-25T01:30:00Z"},
             "end": {"dateTime": "2026-10-25T02:00:00Z"}},
            {"id": "day", "summary": "Change day", "start": {"date": "2026-10-25"},
             "end": {"date": "2026-10-26"}},
            # 23:30Z on the 24th is 00:30 BST on the 25th.
            {"id": "early", "summary": "Just after midnight", "start": {"dateTime": "2026-10-24T23:30:00Z"},
             "end": {"dateTime": "2026-10-25T00:15:00Z"}},
            {"id": "eve", "summary": "Evening before", "start": {"dateTime": "2026-10-24T21:00:00Z"},
             "end": {"dateTime": "2026-10-24T22:00:00Z"}},
        ]
        # 20:00Z on the 24th = 21:00 BST: "today" is the 24th, only "eve" falls on it.
        result = self.poll_at(datetime(2026, 10, 24, 20, tzinfo=timezone.utc), items)
        self.assertEqual([e["id"] for e in result["items"]], ["eve", "day", "early", "late"])
        self.assertEqual(result["today"], 1)
        # 23:45Z = 00:45 BST on the 25th: change day, early meeting in progress, eve ended.
        result = self.poll_at(datetime(2026, 10, 24, 23, 45, tzinfo=timezone.utc), items)
        self.assertEqual([e["id"] for e in result["items"]], ["day", "early", "late"])
        self.assertEqual(result["today"], 3)

    def test_spring_forward_meeting_stays_active_through_missing_hour(self):
        # 28 March 2027: 01:00 GMT jumps to 02:00 BST. Meeting 00:30 GMT -> 03:30 BST.
        items = [{"id": "spring", "summary": "Overnight", "start": {"dateTime": "2027-03-28T00:30:00+00:00"},
                  "end": {"dateTime": "2027-03-28T03:30:00+01:00"}}]
        result = self.poll_at(datetime(2027, 3, 28, 2, 15, tzinfo=timezone.utc), items)
        self.assertEqual([e["id"] for e in result["items"]], ["spring"])
        self.assertEqual(result["today"], 1)
        ended = self.poll_at(datetime(2027, 3, 28, 2, 30, tzinfo=timezone.utc), items)
        self.assertEqual(ended["items"], [])


class RefreshCoordinatorTests(unittest.TestCase):
    def setUp(self):
        server._comms_spawn_at = 0
        server._poller_proc = None

    def tearDown(self):
        server._comms_spawn_at = 0
        server._poller_proc = None

    def test_force_refresh_spawns_once_and_reports_cooldown_without_waiting(self):
        class Process:
            pid = 4321

            @staticmethod
            def poll():
                return None

        with tempfile.TemporaryDirectory() as tmp:
            poller_path = Path(tmp) / "poll.py"
            poller_path.write_text("pass")
            refresh_path = Path(tmp) / "refresh.json"
            with (mock.patch.object(server, "COMMS_POLLER", poller_path),
                  mock.patch.object(server, "COMMS_REFRESH", refresh_path),
                  mock.patch("subprocess.Popen", return_value=Process()) as popen):
                first = server.start_comms_refresh(force=True)
                second = server.start_comms_refresh(force=True)
        self.assertTrue(first["started"])
        self.assertEqual(first["state"], "running")
        self.assertEqual(second["state"], "cooldown")
        self.assertEqual(popen.call_count, 1)
        self.assertIn("--force", popen.call_args.args[0])

    def test_abandoned_refresh_is_reported_as_failed(self):
        state = {
            "state": "running", "id": "old", "pid": 987654321,
            "started_at": "2026-11-06T18:00:00+00:00",
            "sources": {"mail": "pending"},
        }
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "refresh.json"
            path.write_text(json.dumps(state))
            with mock.patch.object(server, "COMMS_REFRESH", path):
                result = server.read_comms_refresh()
        self.assertEqual(result["state"], "failed")
        self.assertIn("stopped", result["reason"])


if __name__ == "__main__":
    unittest.main()
