"""Local Telegram isolation must hold even when a bot credential is available."""

import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server


class LocalNoTelegramTests(unittest.TestCase):
    def test_disabled_paths_do_not_read_credentials_or_perform_side_effects(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            (home / ".env").write_text("TELEGRAM_BOT_TOKEN=dummy-local-test-token\n")
            with (mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "1",
                                               "TELEGRAM_BOT_TOKEN": "dummy-local-test-token"}),
                  mock.patch.object(server, "HERMES_HOME", home),
                  mock.patch.object(Path, "read_text", side_effect=AssertionError("credential/config read")) as read,
                  mock.patch.object(server.urllib.request, "urlopen", side_effect=AssertionError("network")) as network,
                  mock.patch.object(server.subprocess, "run", side_effect=AssertionError("subprocess")) as run,
                  mock.patch.object(server.threading, "Thread", side_effect=AssertionError("thread")) as thread):
                self.assertIsNone(server._telegram_token())
                self.assertEqual(server.telegram_profile_routes(), [])
                self.assertIsNone(server.telegram_group_id())
                self.assertEqual(server._telegram_profile_topics("default"), {})
                self.assertIsNone(server.telegram_topic_for("default"))
                self.assertIsNone(server._telegram_target({"key": "default"}))
                self.assertEqual(server.telegram_live()[0], "disabled")
                self.assertFalse(server.telegram_create_info()["available"])
                self.assertIsNone(server.topic_alive("123", "dummy-group"))
                server.check_topic_health(force=True)
                server.mirror_to_telegram({"key": "default"}, "question", "reply")
                result, error = server._bot_api("getMe", {})
                self.assertIsNone(result)
                self.assertIn("disabled", error)
                result, error = server.create_telegram_topic("default", "Test")
                self.assertIsNone(result)
                self.assertIn("disabled", error)
                for operation in (read, network, run, thread):
                    operation.assert_not_called()

    def test_bot_api_guard_runs_before_token_lookup(self):
        with (mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "1"}),
              mock.patch.object(server, "_telegram_token", return_value="dummy-local-test-token") as token,
              mock.patch.object(server.urllib.request, "urlopen") as network):
            result, error = server._bot_api("getMe", {})
            self.assertIsNone(result)
            self.assertIn("disabled", error)
            token.assert_not_called()
            network.assert_not_called()

    def test_mirror_guard_runs_before_target_lookup(self):
        with (mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "1"}),
              mock.patch.object(server, "_telegram_target", return_value="telegram:dummy") as target,
              mock.patch.object(server.subprocess, "run") as run):
            server.mirror_to_telegram({"key": "default"}, "question", "reply")
            target.assert_not_called()
            run.assert_not_called()

    def test_disabled_state_overrides_cached_live_telegram_state(self):
        with (mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "true"}),
              mock.patch.dict(server._TG_LIVE_CACHE, {"at": server.time.time(), "value": ("up", "connected")}),
              mock.patch.dict(server._TG_GROUP_CACHE, {"at": server.time.time(), "value": {"available": True}})):
            self.assertEqual(server.telegram_live()[0], "disabled")
            self.assertFalse(server.telegram_create_info()["available"])

    def test_unset_guard_preserves_token_and_bot_api_behavior(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            (home / ".env").write_text("TELEGRAM_BOT_TOKEN=dummy-local-test-token\n")
            response = json.dumps({"ok": True, "result": {"test": True}}).encode()
            with (mock.patch.dict(os.environ, {}, clear=True),
                  mock.patch.object(server, "HERMES_HOME", home),
                  mock.patch.object(server.urllib.request, "urlopen", return_value=io.BytesIO(response)) as network):
                self.assertEqual(server._telegram_token(), "dummy-local-test-token")
                self.assertEqual(server._bot_api("getMe", {}), ({"test": True}, None))
                network.assert_called_once()

    def test_unset_guard_preserves_mirroring(self):
        completed = subprocess.CompletedProcess([], 0, json.dumps({"success": True, "message_id": 1}), "")
        with (mock.patch.dict(os.environ, {}, clear=True),
              mock.patch.object(server, "_telegram_target", return_value="telegram:dummy"),
              mock.patch.object(server.subprocess, "run", return_value=completed) as run):
            server.mirror_to_telegram({"key": "default"}, "question", "reply")
            self.assertEqual(run.call_count, 2)


if __name__ == "__main__":
    unittest.main()
