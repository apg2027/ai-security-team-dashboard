"""A second Gmail and Calendar account: settings, combined readings, and per-account agent actions.

Run: python3 app/test_multi_account.py   (no network; nothing outside a temp folder is written)
"""
import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import connection_actions as actions
import connections as c
from test_isolation import isolate_backups

POLL_PATH = Path(__file__).resolve().parents[1] / "personal" / "comms-poll.py"
SPEC = importlib.util.spec_from_file_location("comms_poll_multi", POLL_PATH)
poller = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(poller)

CATALOG = {"gmail": [{"id": "ca_work", "status": "ACTIVE", "alias": "work"},
                     {"id": "ca_home", "status": "ACTIVE", "alias": "home"}],
           "googlecalendar": [{"id": "ca_work", "status": "ACTIVE"}, {"id": "ca_home", "status": "ACTIVE"}]}


def setUpModule():
    isolate_backups()


class Base(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.config = self.root / "connections.json"
        self.write({"gmail": {"account": "ca_work", "access": "approval", "agents": ["default"]}})
        patches = [mock.patch.object(c, "CONFIG", self.config), mock.patch.object(c, "accounts", return_value=CATALOG),
                   mock.patch.object(c.context, "audit"), mock.patch.object(actions, "DATABASE", self.root / "a.db"),
                   mock.patch.object(poller, "CONNECTIONS", self.config)]
        for patcher in patches:
            patcher.start()
            self.addCleanup(patcher.stop)
        server = mock.patch.dict("sys.modules", {"server": mock.Mock()})
        server.start()
        self.addCleanup(server.stop)

    def write(self, data):
        self.config.write_text(json.dumps(data))

    def add_personal(self, access="read_only"):
        with mock.patch.object(c, "snapshot", return_value={}):
            c.save_extra_account({"provider": "gmail", "account": "ca_home", "label": "personal",
                                  "main_label": "business", "access": access})


class SettingsTests(Base):
    def test_single_account_is_unchanged(self):
        row = c.load()["gmail"]
        self.assertIs(c.account_view("gmail", row), row)
        self.assertEqual([a["label"] for a in c.linked_accounts("gmail")], ["Main"])

    def test_adding_an_account_keeps_each_ones_label_and_access(self):
        self.add_personal()
        self.assertEqual([(a["label"], a["access"]) for a in c.linked_accounts("gmail")],
                         [("business", "approval"), ("personal", "read_only")])

    def test_labels_must_differ_and_the_main_account_cannot_be_added(self):
        with mock.patch.object(c, "snapshot", return_value={}):
            with self.assertRaises(c.ConnectionError):
                c.save_extra_account({"provider": "gmail", "account": "ca_home", "label": "Same", "main_label": "same"})
            with self.assertRaises(c.ConnectionError):
                c.save_extra_account({"provider": "gmail", "account": "ca_work", "label": "personal"})

    def test_only_mail_and_calendar_take_extra_accounts(self):
        with self.assertRaises(c.ConnectionError):
            c.save_extra_account({"provider": "github", "account": "x", "label": "y"})

    def test_removing_the_last_extra_restores_the_single_account_shape(self):
        self.add_personal()
        with mock.patch.object(c, "snapshot", return_value={}):
            c.save_extra_account({"provider": "gmail", "account": "ca_home", "remove": True})
        self.assertNotIn("extra_accounts", c.load()["gmail"])

    def test_an_unknown_label_is_refused(self):
        self.add_personal()
        with self.assertRaises(c.ConnectionError):
            c.account_view("gmail", c.load()["gmail"], "holiday")


class ActionTests(Base):
    def stage(self, **extra):
        body = {"provider": "gmail", "slug": "GMAIL_SEND_EMAIL", "arguments": {"to": "a"}, "summary": "Send", **extra}
        with mock.patch.object(actions, "schema", return_value={"inputSchema": {"required": []}}):
            return actions.stage(body, "default")

    def test_an_agent_must_name_the_account_for_a_change(self):
        self.add_personal("approval")
        with self.assertRaises(c.ConnectionError) as caught:
            self.stage()
        self.assertIn("business, personal", str(caught.exception))

    def test_each_account_keeps_its_own_access_level(self):
        self.add_personal("read_only")
        with self.assertRaises(c.ConnectionError):
            self.stage(account="personal")
        self.assertEqual(self.stage(account="business")["status"], "pending")

    def test_the_review_names_the_account_and_approval_uses_it(self):
        self.add_personal("approval")
        stored = self.stage(account="personal")
        self.assertEqual(actions.list_actions()[0]["summary"], "personal: Send")
        with mock.patch.object(c, "run", return_value={"successful": True}) as run:
            actions.decide({"id": stored["id"]}, "approve")
        self.assertIn("ca_home", run.call_args.args[0])

    def test_no_agent_access_blocks_reads_and_changes_for_agents(self):
        self.add_personal("home_only")
        with self.assertRaises(c.ConnectionError):
            actions.connection("gmail", "default", "personal")
        with self.assertRaises(c.ConnectionError):
            c.read({"provider": "gmail", "operation": "messages", "account": "personal"}, profile="default")
        with self.assertRaises(c.ConnectionError):
            self.stage(account="personal")

    def test_no_agent_access_also_stops_the_owner_preparing_changes_on_it(self):
        self.add_personal("home_only")
        with mock.patch.object(actions, "schema", return_value={"inputSchema": {"required": []}}), self.assertRaises(c.ConnectionError):
            actions.stage({"provider": "gmail", "account": "personal", "slug": "GMAIL_SEND_EMAIL", "arguments": {}})

    def test_the_owner_can_change_a_level_later_without_relabelling(self):
        self.add_personal("read_only")
        with mock.patch.object(c, "snapshot", return_value={}):
            c.save_extra_account({"provider": "gmail", "account": "ca_home", "access": "approval"})
        personal = c.linked_accounts("gmail")[1]
        self.assertEqual((personal["label"], personal["access"]), ("personal", "approval"))

    def test_no_agent_access_is_only_offered_for_mail_and_calendar(self):
        self.write({"github": {"account": "ca_g", "agents": []}})
        with mock.patch.object(c, "sync_profiles"), mock.patch.object(c, "snapshot", return_value={}), \
                mock.patch.object(c.context, "roster", return_value={"agents": []}), self.assertRaises(c.ConnectionError):
            c.configure({"provider": "github", "action": "save", "access": "home_only", "account": "ca_g", "agents": []})

    def test_single_account_changes_need_no_label(self):
        self.assertEqual(self.stage()["status"], "pending")
        self.assertEqual(actions.list_actions()[0]["summary"], "Send")


class PollerTests(Base):
    LINKED = [{"account": "ca_work", "label": "business"}, {"account": "ca_home", "label": "personal"}]

    def test_mail_is_combined_labelled_and_newest_first(self):
        def fake(account, provider="gmail"):
            row = {"ca_work": ("2026-11-09T09:00:00Z", 2), "ca_home": ("2026-11-09T10:00:00Z", 3)}[account]
            return {"connected": True, "unread": row[1], "items": [{"subject": account, "at": row[0]}], "partial": False}
        with mock.patch.object(poller, "poll_mail", side_effect=fake):
            result = poller.poll_all_mail(self.LINKED)
        self.assertEqual(result["unread"], 5)
        self.assertEqual([i["account_label"] for i in result["items"]], ["personal", "business"])

    def test_one_failed_inbox_keeps_its_last_reading_and_says_so(self):
        previous = {"by_account": {"personal": {"unread": 4, "items": [{"subject": "old", "at": "1"}]}}}
        def fake(account, provider="gmail"):
            if account == "ca_home":
                return {"connected": False, "error": "expired"}
            return {"connected": True, "unread": 1, "items": [], "partial": False}
        with mock.patch.object(poller, "poll_mail", side_effect=fake):
            result = poller.poll_all_mail(self.LINKED, previous)
        self.assertEqual(result["unread"], 5)
        self.assertTrue(result["partial"])
        self.assertIn("personal: expired", result["error"])

    def test_single_account_reading_is_not_wrapped(self):
        reading = {"connected": True, "unread": 1, "items": []}
        with mock.patch.object(poller, "poll_mail", return_value=reading):
            self.assertIs(poller.poll_all_mail(self.LINKED[:1]), reading)

    def test_calendars_combine_with_distinct_ids_in_time_order(self):
        soon = datetime.now(timezone.utc) + timedelta(hours=1)
        def provider(_slug, _args, account):
            start = soon if account == "ca_home" else soon + timedelta(hours=2)
            return {"timeZone": "UTC", "items": [{"id": "same", "summary": account,
                    "start": {"dateTime": start.isoformat()}, "end": {"dateTime": (start + timedelta(hours=1)).isoformat()}}]}, None
        with mock.patch.object(poller, "run_tool", side_effect=provider):
            result = poller.poll_all_calendars(self.LINKED, [{"id": "primary", "name": "Primary"}])
        self.assertEqual([e["account_label"] for e in result["items"]], ["personal", "business"])
        self.assertEqual(len({e["uid"] for e in result["items"]}), 2)
        self.assertTrue(result["items"][0]["calendar_name"].startswith("personal · "))
        self.assertEqual(result["week"], 2)

    def test_each_inbox_records_whether_its_count_is_a_floor(self):
        def fake(account, provider="gmail"):
            return {"connected": True, "unread": 500 if account == "ca_home" else 2, "items": [], "partial": account == "ca_home"}
        with mock.patch.object(poller, "poll_mail", side_effect=fake):
            result = poller.poll_all_mail(self.LINKED)
        self.assertFalse(result["by_account"]["business"]["partial"])
        self.assertTrue(result["by_account"]["personal"]["partial"])

    def test_settings_list_every_account(self):
        self.add_personal()
        self.assertEqual([a["label"] for a in poller.linked_accounts("gmail")], ["business", "personal"])
        self.assertEqual(poller.accounts_key(poller.linked_accounts("gmail")), "ca_work|ca_home")


class HomeDisplayTests(unittest.TestCase):
    def test_home_receives_one_count_per_account_in_order(self):
        import server
        payload = {"connected": True, "unread": 502, "by_account": {
            "business": {"unread": 2, "partial": False}, "personal": {"unread": 500, "partial": True}}}
        self.assertEqual(server._cap("mail", {}, payload, 1.0)["accounts"], [
            {"label": "business", "count": 2, "partial": False}, {"label": "personal", "count": 500, "partial": True}])

    def test_calendars_count_their_meetings_and_one_account_lists_nothing(self):
        import server
        payload = {"connected": True, "week": 3, "by_account": {"business": {"week": 2}, "personal": {"week": 1}}}
        self.assertEqual([a["count"] for a in server._cap("calendar", {}, payload, 1.0)["accounts"]], [2, 1])
        self.assertEqual(server._cap("mail", {}, {"connected": True, "unread": 4}, 1.0)["accounts"], [])


class AgentToolTests(Base):
    def tools_for(self, name):
        import connection_runtime as runtime
        with mock.patch.object(runtime, "profile", name):
            return runtime.permitted(), runtime.tools()

    def test_a_no_agent_account_is_hidden_from_the_agents_choices(self):
        self.add_personal("home_only")
        allowed, tools = self.tools_for("default")
        self.assertEqual(allowed, ["gmail"])
        read = next(t for t in tools if t["name"] == "scylax_connection_read")
        self.assertIn("business", read["inputSchema"]["properties"]["account"]["description"])
        self.assertNotIn("personal", read["inputSchema"]["properties"]["account"]["description"])

    def test_a_service_with_every_account_closed_disappears_for_agents(self):
        self.write({"gmail": {"account": "ca_work", "access": "home_only", "agents": ["default"]}})
        self.assertEqual(self.tools_for("default"), ([], []))


if __name__ == "__main__":
    unittest.main()
