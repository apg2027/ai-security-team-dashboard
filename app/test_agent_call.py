"""Calling an agent by name switches to them; their name inside a sentence does not."""
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import server

ROOT = Path(__file__).parent
CREW = [{"key": "default", "name": "Scylax"}, {"key": "gate", "name": "Gate"}, {"key": "signal", "name": "Signal"},
        {"key": "watch", "name": "Watch"}, {"key": "patch", "name": "Patch"}, {"key": "job-reader", "name": "Job Reader"}]


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class AgentCallTests(unittest.TestCase):
    def calls(self, *texts, current="default", wake=False):
        script = ("const call = require(process.argv[1]);"
                  "const [texts, crew, current, wake] = JSON.parse(process.argv[2]);"
                  "console.log(JSON.stringify(texts.map((t) => call(t, crew, current, {wake}))));")
        done = subprocess.run(["node", "-e", script, str(ROOT / "agent-call.js"), json.dumps([texts, CREW, current, wake])],
                              capture_output=True, text=True, timeout=30, check=True)
        return json.loads(done.stdout)

    def test_a_call_with_nothing_after_it_has_no_message(self):
        for text in ("Hey Gate", "hey gate.", "Hi, Gate!", "Talk to Gate", "Can I speak to Gate?", "Switch to Gate",
                     "please switch to gate.", "Gate", "Gate?"):
            self.assertEqual(self.calls(text), [{"key": "gate", "rest": ""}], text)

    def test_what_follows_the_name_goes_to_that_agent(self):
        self.assertEqual(self.calls("Hey Gate, who has Owner on prod?", "Talk to Signal about the new advisory",
                                    "Gate: check this", "Hey Job Reader read this"),
                         [{"key": "gate", "rest": "who has Owner on prod?"},
                          {"key": "signal", "rest": "about the new advisory"},
                          {"key": "gate", "rest": "check this"},
                          {"key": "job-reader", "rest": "read this"}])

    def test_everyday_words_in_a_sentence_do_not_switch(self):
        self.assertEqual(self.calls("watch the logs for me", "patch that server", "ok patch the server",
                                    "switch to watch mode", "the signal is weak", "gateway is down", "hey gateway",
                                    "I need proof of that"), [None] * 8)

    def test_calling_the_current_agent_keeps_the_whole_message(self):
        self.assertEqual(self.calls("Hey Gate, status?", current="gate"), [None])

    def test_scylax_can_be_called_back_even_when_misheard(self):
        self.assertEqual(self.calls("Hey Scylax", "hey sky lax", current="gate"),
                         [{"key": "default", "rest": ""}, {"key": "default", "rest": ""}])

    def test_always_listening_answers_a_name_said_on_its_own(self):
        self.assertEqual(self.calls("Gate", "Signal.", "Hey Gate", "Talk to Signal about the advisory", wake=True),
                         [{"key": "gate", "rest": ""}, {"key": "signal", "rest": ""}, {"key": "gate", "rest": ""},
                          {"key": "signal", "rest": "about the advisory"}])

    def test_always_listening_ignores_a_name_inside_other_words(self):
        self.assertEqual(self.calls("Watch, look at this", "watch the logs", "we need to watch that", "hello there",
                                    "gate keeper", wake=True), [None] * 5)

    def test_always_listening_takes_a_request_straight_after_scylax(self):
        for heard in ("Scylax", "skylax", "sky lax", "sky lacks"):
            self.assertEqual(self.calls(heard + " what is on today", current="gate", wake=True),
                             [{"key": "default", "rest": "what is on today"}], heard)

    def test_more_mishearings_of_scylax_count_when_said_alone(self):
        for heard in ("Skylar", "Skyler", "skylark", "Silas", "sky lark", "sigh lax"):
            self.assertEqual(self.calls(heard, current="gate", wake=True), [{"key": "default", "rest": ""}], heard)
        self.assertEqual(self.calls("Silas called me", "skylark song", current="gate", wake=True), [None, None])

    def test_si_lax_spellings_count(self):
        for heard in ("Silax", "si lax", "sill axe", "Celex", "silacks"):
            self.assertEqual(self.calls(heard, current="gate", wake=True), [{"key": "default", "rest": ""}], heard)
        for heard in ("Silax", "si lax", "Silex"):
            self.assertEqual(self.calls(heard + " what is on today", current="gate", wake=True),
                             [{"key": "default", "rest": "what is on today"}], heard)
        self.assertEqual(self.calls("Celex report is ready", "sill axe handle", current="gate", wake=True), [None, None])

    def test_always_listening_wakes_the_agent_already_selected(self):
        self.assertEqual(self.calls("Hey Gate", current="gate", wake=True), [{"key": "gate", "rest": ""}])

    def test_an_archived_agent_cannot_be_called(self):
        self.assertEqual(self.calls("Hey Dev", "Talk to Research"), [None, None])


class OwnerNameTests(unittest.TestCase):
    def test_name_is_read_from_a_confirmed_name_line(self):
        with tempfile.TemporaryDirectory() as tmp:
            profile = Path(tmp) / "USER.md"
            profile.write_text("User name confirmed: Mubarak. Personal email: someone@example.com.", encoding="utf-8")
            with mock.patch.object(server, "OWNER_FILE", profile):
                self.assertEqual(server.owner_first_name(), "Mubarak")


class WakeDiagnosticsTests(unittest.TestCase):
    def test_only_event_names_are_saved_never_words(self):
        import voice_runtime
        self.assertEqual(voice_runtime.clean_timing({"wake": "matched"}).get("wake"), "matched")
        self.assertNotIn("wake", voice_runtime.clean_timing({"wake": "hey scout my password is"}))


class WiringTests(unittest.TestCase):
    def test_every_specialist_can_greet_when_called(self):
        agents = json.loads((ROOT / "voices.json").read_text(encoding="utf-8"))["agents"]
        for key in "gate ledger patch proof relay scout signal steward trace watch".split():
            self.assertIn(key.capitalize() + " here", agents[key]["greeting"])
            self.assertEqual(agents[key]["spoken_name"], key.capitalize())

    def test_the_parser_loads_before_the_page_script(self):
        page = (ROOT / "index.html").read_text(encoding="utf-8")
        self.assertLess(page.index('src="agent-call.js"'), page.index('src="script.js"'))
        self.assertIn('"/agent-call.js"', (ROOT / "server.py").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
