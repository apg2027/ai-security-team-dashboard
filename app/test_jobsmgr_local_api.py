"""Jobs Manager's route to Hermes: answers come back cleanly, and the model is never given tools.

Run: python3 app/test_jobsmgr_local_api.py   (no network; Hermes is stubbed)
"""
import json
import subprocess
import unittest
from unittest import mock

import jobsmgr_local_api as api


def finished(text="an answer", exit_code=0, returncode=0):
    lines = ["Warning: Unknown toolsets: none", "", json.dumps({"type": "text", "text": text}),
             json.dumps({"type": "result", "exit_code": exit_code, "text": text})]
    return subprocess.CompletedProcess([], returncode, stdout="\n".join(lines), stderr="")


class HermesRouteTests(unittest.TestCase):
    def run_with(self, *results):
        patcher = mock.patch.object(api.subprocess, "run", side_effect=list(results))
        self.addCleanup(patcher.stop)
        return patcher.start()

    def test_calls_never_offer_tools_or_load_personal_context(self):
        run = self.run_with(finished())
        api.hermes_generate_response("system", "user")
        command = run.call_args.args[0]
        self.assertEqual(command[command.index("--toolsets") + 1], "none")
        self.assertEqual(command[command.index("--max-turns") + 1], "1")
        self.assertIn("--ignore-rules", command)
        self.assertEqual(command[command.index("--source") + 1], "tool")

    def test_untrusted_text_goes_by_stdin_not_the_command_line(self):
        run = self.run_with(finished())
        api.hermes_generate_response("system", "$(touch /tmp/x)")
        self.assertNotIn("$(touch /tmp/x)", " ".join(run.call_args.args[0]))
        self.assertIn("$(touch /tmp/x)", run.call_args.kwargs["input"])

    def test_a_plain_answer_is_returned(self):
        self.run_with(finished("hello"))
        self.assertEqual(api.hermes_generate_response("s", "u")["text"], "hello")

    def test_structured_answers_are_parsed_with_or_without_fences(self):
        for text in ('{"a": 1}', '```json\n{"a": 1}\n```', 'Here you go: {"a": 1} done'):
            self.run_with(finished(text))
            self.assertEqual(api.hermes_generate_structured_response("s", "u", {"schema": {}})["parsed"], {"a": 1}, text)

    def test_the_schema_is_sent_to_the_model(self):
        run = self.run_with(finished('{"a": 1}'))
        api.hermes_generate_structured_response("s", "u", {"name": "x", "schema": {"title": "Profile"}})
        self.assertIn('"title": "Profile"', run.call_args.kwargs["input"])

    def test_bad_json_is_retried_once_then_fails(self):
        run = self.run_with(finished("not json"), finished('{"a": 1}'))
        self.assertEqual(api.hermes_generate_structured_response("s", "u", {})["parsed"], {"a": 1})
        self.assertEqual(run.call_count, 2)
        self.run_with(finished("no"), finished("still no"))
        with self.assertRaises(RuntimeError):
            api.hermes_generate_structured_response("s", "u", {})

    def test_failures_become_runtime_errors(self):
        for result in (finished(exit_code=1), finished(returncode=1), finished("")):
            self.run_with(result)
            with self.assertRaises(RuntimeError):
                api.hermes_generate_response("s", "u")
        self.run_with(OSError("missing"))
        with self.assertRaises(RuntimeError):
            api.hermes_generate_response("s", "u")

    def test_a_stalled_call_is_retried_once(self):
        stalled = subprocess.TimeoutExpired("hermes", 1)
        run = self.run_with(stalled, finished("recovered"))
        self.assertEqual(api.hermes_generate_response("s", "u")["text"], "recovered")
        self.assertEqual(run.call_count, 2)
        self.run_with(stalled, stalled)
        with self.assertRaisesRegex(RuntimeError, "too long"):
            api.hermes_generate_response("s", "u")

    def test_two_attempts_fit_inside_the_proxy_limit(self):
        self.assertLess(api.HERMES_ATTEMPT_SECONDS * 2, 180)

    def test_hermes_gives_up_on_a_stalled_stream_quickly(self):
        run = self.run_with(finished())
        api.hermes_generate_response("s", "u")
        self.assertEqual(run.call_args.kwargs["env"]["HERMES_STREAM_STALE_TIMEOUT"], "20")


if __name__ == "__main__":
    unittest.main()
