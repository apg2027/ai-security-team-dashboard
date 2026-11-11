"""The Telegram setup script's edits to the app's Hermes settings, and the gateway status it unlocks.

Run: python3 app/test_telegram_setup.py   (no network, and nothing outside a temp folder is written)
"""
import importlib.util
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import server

PATH = Path(__file__).resolve().parents[1] / "macos" / "scripts" / "set-telegram-token.py"
SPEC = importlib.util.spec_from_file_location("set_telegram_token", PATH)
setup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(setup)

CONFIG = """model: x
platforms:
  telegram:
    enabled: false
  api_server:
    enabled: true
    host: 127.0.0.1
    port: 8642
gateway:
  multiplex_profiles: true
"""


class EnvTests(unittest.TestCase):
    def test_replaces_the_bot_and_turns_off_the_copied_api_server(self):
        before = "# note\nTELEGRAM_BOT_TOKEN=old\nTELEGRAM_HOME_CHANNEL=-100\nAPI_SERVER_ENABLED=true\nOTHER=kept\n"
        after = setup.update_env(before, "new-token", "123")
        self.assertEqual(setup.env_value(after, "TELEGRAM_BOT_TOKEN"), "new-token")
        self.assertEqual(setup.env_value(after, "TELEGRAM_ALLOWED_USERS"), "123")
        self.assertEqual(setup.env_value(after, "API_SERVER_ENABLED"), "false")
        self.assertEqual(setup.env_value(after, "TELEGRAM_HOME_CHANNEL"), "")
        self.assertEqual(setup.env_value(after, "OTHER"), "kept")
        self.assertIn("# note", after)
        self.assertNotIn("=old", after)

    def test_a_commented_line_is_not_read_as_a_value(self):
        self.assertEqual(setup.env_value("#TELEGRAM_BOT_TOKEN=x\n", "TELEGRAM_BOT_TOKEN"), "")


class ConfigTests(unittest.TestCase):
    def test_enables_telegram_and_disables_the_api_server_only(self):
        after = setup.update_config(CONFIG)
        self.assertIn("telegram:\n    enabled: true", after)
        self.assertIn("api_server:\n    enabled: false", after)
        self.assertIn("port: 8642\ngateway:\n  multiplex_profiles: true", after)

    def test_an_unexpected_config_is_refused(self):
        with self.assertRaises(setup.SetupError):
            setup.update_config("platforms:\n  discord:\n    enabled: true\n")


class TokenTests(unittest.TestCase):
    def test_shape(self):
        self.assertTrue(setup.TOKEN_RE.match("123456789:" + "A" * 35))
        self.assertFalse(setup.TOKEN_RE.match("not-a-token"))


class GatewayStatusTests(unittest.TestCase):
    def test_no_bot_yet_is_not_a_fault(self):
        problems = []
        with mock.patch.dict(os.environ, {"MPA_RUNTIME": "packaged", "MPA_GATEWAY": "0"}):
            gateway = server.read_gateway(problems)
            self.assertEqual(server.telegram_live()[0], "disabled")
        self.assertTrue(gateway["packaged"])
        self.assertEqual(problems, [])

    def test_local_copy_that_never_had_a_gateway_is_not_a_fault(self):
        problems = []
        with mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "1"}), \
                mock.patch.object(server, "GATEWAY_STATE_FILE", Path("/nonexistent/gateway_state.json")):
            os.environ.pop("MPA_RUNTIME", None)
            gateway = server.read_gateway(problems)
        self.assertTrue(gateway["local_only"])
        self.assertEqual(problems, [])

    def test_local_copy_whose_gateway_stopped_is_still_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / "gateway_state.json"
            state.write_text('{"gateway_state": "running", "pid": null}', encoding="utf-8")
            with mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "1"}), \
                    mock.patch.object(server, "GATEWAY_STATE_FILE", state):
                os.environ.pop("MPA_RUNTIME", None)
                gateway = server.read_gateway([])
        self.assertNotIn("local_only", gateway)
        self.assertEqual(gateway["state"], "stopped")

    def test_with_a_bot_the_real_gateway_state_is_reported(self):
        with mock.patch.dict(os.environ, {"MPA_RUNTIME": "packaged", "MPA_GATEWAY": "1"}), \
                mock.patch.object(server, "GATEWAY_STATE_FILE", Path("/nonexistent/gateway_state.json")):
            gateway = server.read_gateway([])
        self.assertNotIn("packaged", gateway)
        self.assertNotEqual(gateway["state"], "running")


if __name__ == "__main__":
    unittest.main()
