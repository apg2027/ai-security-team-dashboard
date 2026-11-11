"""The one-call tools: compact reads, and changes that still go through owner review."""
import json
import unittest
from unittest import mock

import connection_actions as actions
import connection_tasks as tasks
import connections as c
import voice_runtime


def account(label):
    return {"account": "ca_" + str(label), "access": "approval"}


class ReadTests(unittest.TestCase):
    def setUp(self):
        patches = (mock.patch.object(actions, "read_connection", side_effect=lambda p, profile, label: account(label)),
                   mock.patch.object(c, "linked_accounts", return_value=[
                       {"label": "work", "access": "approval"}, {"label": "home", "access": "read_only"},
                       {"label": "private", "access": "home_only"}]))
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def test_agenda_merges_accounts_in_time_order_and_drops_noise(self):
        days = {"ca_work": [{"summary": "Late", "start": {"dateTime": "2026-11-09T15:00:00Z"}, "end": {"dateTime": "2026-11-09T16:00:00Z"},
                             "description": "long private notes"},
                            {"summary": "Gone", "status": "cancelled", "start": {"date": "2026-11-09"}, "end": {"date": "2026-11-10"}}],
                "ca_home": [{"summary": "Early", "start": {"dateTime": "2026-11-09T09:00:00Z"}, "end": {"dateTime": "2026-11-09T10:00:00Z"},
                             "location": "Cafe"}]}
        with mock.patch.object(c, "proxy", side_effect=lambda provider, acct, url: {"items": days[acct]}) as proxy:
            result = tasks.calendar_agenda({"date": "2026-11-09"}, "default")
        self.assertEqual([e["title"] for e in result["events"]], ["Early", "Late"])
        self.assertEqual(result["events"][0]["account"], "home")
        self.assertEqual(result["events"][0]["location"], "Cafe")
        self.assertNotIn("long private notes", json.dumps(result))
        self.assertEqual(proxy.call_count, 2, "the home-only account is never read")
        self.assertIn("timeMin=2026-11-09", proxy.call_args.args[2])
        self.assertIn("timeMax=2026-11-10", proxy.call_args.args[2])

    def test_one_failing_account_does_not_lose_the_other(self):
        def proxy(provider, acct, url):
            if acct == "ca_home":
                raise c.ConnectionError("That account is unavailable.")
            return {"items": [{"summary": "Kept", "start": {"date": "2026-11-09"}, "end": {"date": "2026-11-10"}}]}
        with mock.patch.object(c, "proxy", side_effect=proxy):
            result = tasks.calendar_agenda({}, "default")
        self.assertEqual([e["title"] for e in result["events"]], ["Kept"])
        self.assertEqual(result["errors"], [{"account": "home", "error": "That account is unavailable."}])
        self.assertTrue(result["events"][0]["all_day"])

    def test_every_account_failing_is_an_error(self):
        with mock.patch.object(c, "proxy", side_effect=c.ConnectionError("No access.")):
            with self.assertRaisesRegex(c.ConnectionError, "No access."):
                tasks.calendar_agenda({}, "default")

    def test_inbox_returns_sender_subject_and_short_preview_in_one_call_per_account(self):
        def run(args, **_):
            self.assertEqual(json.loads(args[args.index("-d") + 1])["max_results"], 3)
            return {"successful": True, "data": {"messages": [{"sender": "Sam", "subject": "Hi " + args[3], "threadId": "t1",
                "messageTimestamp": "2026-11-09T08:00:00Z" if args[3] == "ca_home" else "2026-11-09T07:00:00Z",
                "preview": {"body": "x" * 500}, "messageText": "whole message"}]}}
        with mock.patch.object(c, "run", side_effect=run) as launched:
            result = tasks.mail_inbox({"limit": 3}, "default")
        self.assertEqual(launched.call_count, 2)
        self.assertEqual(result["query"], "is:unread in:inbox")
        self.assertEqual([m["account"] for m in result["messages"]], ["home", "work"], "newest first")
        self.assertEqual(len(result["messages"][0]["preview"]), 160)
        self.assertNotIn("whole message", json.dumps(result))

    def test_an_asked_for_account_is_the_only_one_read(self):
        with mock.patch.object(c, "run", return_value={"successful": True, "data": {"messages": []}}) as launched:
            tasks.mail_inbox({"account": "work"}, "default")
        self.assertEqual(launched.call_count, 1)
        self.assertEqual(launched.call_args.args[0][3], "ca_work")

    def test_bad_input_is_refused(self):
        for bad in ({"date": "tomorrow"}, {"days": 0}, {"days": True}, {"date": 5}):
            with self.assertRaises(c.ConnectionError):
                tasks.calendar_agenda(bad, "default")
        for bad in ({"limit": 11}, {"query": 5}):
            with self.assertRaises(c.ConnectionError):
                tasks.mail_inbox(bad, "default")


class ChangeTests(unittest.TestCase):
    def setUp(self):
        patch = mock.patch.object(actions, "stage", return_value={"id": "r1", "status": "pending"})
        self.stage = patch.start()
        self.addCleanup(patch.stop)

    def staged(self):
        return self.stage.call_args.args[0]

    def test_scheduling_goes_through_review_with_a_readable_summary(self):
        result = tasks.calendar_schedule({"title": "Dentist", "start": "2026-11-10T14:30:00", "duration_minutes": 90,
                                          "attendees": ["sam@example.com"]}, "default")
        self.assertEqual(result["status"], "pending")
        self.assertEqual(self.stage.call_args.args[1], "default")
        body = self.staged()
        self.assertEqual(body["slug"], "GOOGLECALENDAR_CREATE_EVENT")
        self.assertEqual((body["arguments"]["event_duration_hour"], body["arguments"]["event_duration_minutes"]), (1, 30))
        self.assertIs(body["arguments"]["create_meeting_room"], False, "no video link unless asked")
        self.assertIn("Dentist", body["summary"])
        self.assertIn("sam@example.com", body["summary"])

    def test_sending_and_replying_use_the_right_action(self):
        tasks.mail_send({"to": "sam@example.com", "subject": "Hello", "body": "Hi Sam", "account": "work"}, "default")
        self.assertEqual(self.staged()["slug"], "GMAIL_SEND_EMAIL")
        self.assertEqual(self.staged()["account"], "work")
        self.assertIn("Hi Sam", self.staged()["summary"])
        tasks.mail_send({"thread_id": "abc", "body": "Thanks"}, "default")
        self.assertEqual(self.staged()["slug"], "GMAIL_REPLY_TO_THREAD")
        self.assertEqual(self.staged()["arguments"], {"thread_id": "abc", "message_body": "Thanks"})

    def test_incomplete_changes_are_refused_before_review(self):
        for bad in ({"start": "2026-11-10T14:30:00"}, {"title": "x", "start": "soon"},
                    {"title": "x", "start": "2026-11-10T14:30:00", "duration_minutes": 0},
                    {"title": "x", "start": "2026-11-10T14:30:00", "attendees": ["not an address"]}):
            with self.assertRaises(c.ConnectionError):
                tasks.calendar_schedule(bad, "default")
        for bad in ({"to": "sam@example.com", "subject": "s"}, {"body": "b", "subject": "s"},
                    {"to": "nope", "subject": "s", "body": "b"}, {"to": "sam@example.com", "body": "b"}):
            with self.assertRaises(c.ConnectionError):
                tasks.mail_send(bad, "default")
        self.stage.assert_not_called()


class DefinitionTests(unittest.TestCase):
    def test_voice_turns_are_told_about_every_one_call_tool(self):
        # Without this line the model kept using the older search-then-run route, four calls instead of one.
        for name in tasks.HANDLERS:
            self.assertIn(name, voice_runtime.VOICE_INSTRUCTION)

    def test_only_tools_for_allowed_connections_are_offered(self):
        names = lambda providers: {tool["name"] for tool in tasks.tools(providers)}
        self.assertEqual(names(["github"]), set())
        self.assertEqual(names(["gmail"]), {"scylax_connection_mail_inbox", "scylax_connection_mail_send"})
        self.assertEqual(names(["gmail", "googlecalendar"]), set(tasks.HANDLERS))


if __name__ == "__main__":
    unittest.main()
