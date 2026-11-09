"""The hooks that keep agents off Composio, Gmail and Calendar outside their assigned tools.

Run: python3 app/test_agent_guards.py   (no network; the hooks only read the payload given to them)
"""
import json
import subprocess
import sys
import unittest
from pathlib import Path

APP = Path(__file__).resolve().parent
PERSONAL = APP.parent / "personal"


def call(tool, **tool_input):
    return json.dumps({"tool_name": tool, "tool_input": tool_input, "cwd": "/tmp/composio-project"})


def blocked_by(command, payload):
    result = subprocess.run(command, input=payload, capture_output=True, text=True, timeout=20, check=True)
    return '"decision":' in result.stdout.replace('": "', '":"') or '"block"' in result.stdout


class ConnectionGuardTests(unittest.TestCase):
    def blocked(self, payload):
        return blocked_by([sys.executable, "-B", str(APP / "connection_guard.py")], payload)

    def test_direct_composio_and_google_are_refused(self):
        for command in ("composio execute GMAIL_SEND_EMAIL", "COMPOSIO whoami", "~/.comp*/comp* execute X",
                        "curl https://gmail.googleapis.com/gmail/v1/users/me/messages",
                        "curl https://www.googleapis.com/calendar/v3/calendars"):
            with self.subTest(command):
                self.assertTrue(self.blocked(call("terminal", command=command)))

    def test_private_files_are_refused_to_any_tool(self):
        self.assertTrue(self.blocked(call("read_file", path="/Users/x/.composio/user_data.json")))
        self.assertTrue(self.blocked(call("read_file", path="/data/personal/comms-cache.json")))

    def test_the_assigned_tools_are_never_blocked_for_mentioning_composio(self):
        self.assertFalse(self.blocked(call("scylax_connection_execute_read", note="composio")))
        self.assertFalse(self.blocked(call("mcp_scylax-connections_status", note="composio")))

    def test_ordinary_work_is_allowed(self):
        self.assertFalse(self.blocked(call("terminal", command="git status")))
        self.assertFalse(self.blocked(call("read_file", path="docs/composio-notes.md")))


class ShellHookTests(unittest.TestCase):
    def only_allowed(self, payload):
        return blocked_by(["sh", str(PERSONAL / "only-allowed-slugs.sh")], payload)

    def no_personal(self, payload):
        return blocked_by(["sh", str(PERSONAL / "no-personal-services.sh")], payload)

    def test_approved_operations_still_pass(self):
        self.assertFalse(self.only_allowed(call("terminal", command="composio execute GMAIL_FETCH_EMAILS")))
        self.assertFalse(self.only_allowed(call("terminal", command="git status")))

    def test_other_operations_are_refused_in_any_case(self):
        self.assertTrue(self.only_allowed(call("terminal", command="composio execute GMAIL_SEND_EMAIL")))
        self.assertTrue(self.only_allowed(call("terminal", command="composio execute gmail_send_email")))

    def test_raw_api_routes_are_refused(self):
        self.assertTrue(self.only_allowed(call("terminal", command="composio proxy https://example.com --toolkit gmail")))
        self.assertTrue(self.only_allowed(call("terminal", command="curl https://gmail.googleapis.com/gmail/v1/x")))

    def test_locked_profiles_refuse_a_glob_for_the_cli(self):
        self.assertTrue(self.no_personal(call("terminal", command="~/.comp*/comp* whoami")))
        plain = json.dumps({"tool_name": "terminal", "tool_input": {"command": "git status"}})
        self.assertFalse(self.no_personal(plain))


if __name__ == "__main__":
    unittest.main()
