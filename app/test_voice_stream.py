"""The voice stream must deliver text before its final result and preserve the turn."""

import os
import json
import tempfile
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import server


class VoiceStreamTests(unittest.TestCase):
    def test_http_sends_first_delta_before_hermes_finishes(self):
        with tempfile.TemporaryDirectory() as directory:
            release = Path(directory) / "release"
            fake = Path(directory) / "fake-hermes"
            fake.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys, time\n"
                "from pathlib import Path\n"
                "print(json.dumps({'type':'text','text':'Ready. '}), flush=True)\n"
                f"release = Path({str(release)!r})\n"
                "for _ in range(100):\n"
                "    if release.exists(): break\n"
                "    time.sleep(0.05)\n"
                "print(json.dumps({'type':'result','text':'Ready. Finished.',"
                "'session_id':'existing','exit_code':0}), flush=True)\n"
                "print('session_id: existing', file=sys.stderr)\n",
                encoding="utf-8",
            )
            os.chmod(fake, 0o700)
            member = {"key": "dev", "name": "DEV", "home": Path(directory)}
            with (mock.patch.object(server, "GATE_ON", False),
                  mock.patch.object(server, "HERMES_BIN", str(fake)),
                  mock.patch.object(server, "member_by_key", return_value=member),
                  mock.patch.object(server, "newest_session", return_value=("existing", "cli")),
                  mock.patch.object(server, "session_uses_profile_model", return_value=True),
                  mock.patch.object(server, "_jev_route_for", return_value=None),
                  mock.patch.object(server, "_remember_dashboard_session"),
                  mock.patch.object(server, "_jev_record"),
                  mock.patch.object(server, "log_activity"),
                  mock.patch.object(server, "configured_model", return_value="chosen-model"),
                  mock.patch.object(server, "mirror_to_telegram")):
                http = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
                worker = threading.Thread(target=http.serve_forever, daemon=True)
                worker.start()
                try:
                    request = urllib.request.Request(
                        f"http://127.0.0.1:{http.server_port}/api/chat/stream",
                        data=json.dumps({"agent": "dev", "text": "question"}).encode(),
                        headers={"Content-Type": "application/json"}, method="POST",
                    )
                    with urllib.request.urlopen(request, timeout=3) as response:
                        self.assertEqual(response.headers.get_content_type(), "text/event-stream")

                        def next_event():
                            while True:
                                line = response.readline().decode()
                                if line.startswith("event: "):
                                    return line.strip().split(": ", 1)[1]

                        while (event := next_event()) == "keepalive":
                            pass
                        self.assertEqual(event, "delta")
                        self.assertFalse(release.exists(), "the final reply was still blocked")
                        release.touch()
                        while (event := next_event()) == "keepalive":
                            pass
                        self.assertEqual(event, "done")
                finally:
                    release.touch()
                    http.shutdown()
                    http.server_close()
                    worker.join(timeout=2)

    def test_cli_deltas_and_final_reply_use_the_existing_session(self):
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory) / "fake-hermes"
            fake.write_text(
                "#!/usr/bin/env python3\n"
                "import json, sys\n"
                "print(json.dumps({'type':'text','text':'Hello. '}), flush=True)\n"
                "print(json.dumps({'type':'result','text':'Hello. Goodbye.',"
                "'session_id':'existing','exit_code':0}), flush=True)\n"
                "print('session_id: existing', file=sys.stderr)\n",
                encoding="utf-8",
            )
            os.chmod(fake, 0o700)
            member = {"key": "dev", "name": "DEV", "home": Path(directory)}
            mirrored = threading.Event()
            with (mock.patch.object(server, "HERMES_BIN", str(fake)),
                  mock.patch.object(server, "newest_session", return_value=("existing", "cli")),
                  mock.patch.object(server, "session_uses_profile_model", return_value=True),
                  mock.patch.object(server, "_jev_route_for", return_value=None),
                  mock.patch.object(server, "_remember_dashboard_session") as remember,
                  mock.patch.object(server, "_jev_record"),
                  mock.patch.object(server, "log_activity") as log,
                  mock.patch.object(server, "configured_model", return_value="chosen-model"),
                  mock.patch.object(server, "mirror_to_telegram", side_effect=lambda *_: mirrored.set()) as mirror):
                events = list(server.stream_agent_turn(member, "question"))
                self.assertTrue(mirrored.wait(1))
            substantive = [event for event in events if event[0] != "keepalive"]
            self.assertEqual(substantive[0], ("delta", {"text": "Hello. "}))
            self.assertEqual(substantive[-1][0], 'done')
            self.assertEqual(substantive[-1][1]['reply'], 'Hello. Goodbye.')
            self.assertEqual(substantive[-1][1]['timing']['transport'], 'cli')
            self.assertIn("session_id: existing", remember.call_args.args[1])
            self.assertEqual(remember.call_args.kwargs["user_text"], "question")
            log.assert_called_once()
            mirror.assert_called_once_with(member, "question", "Hello. Goodbye.")

    def test_cli_turn_announces_tools_and_carries_the_voice_instruction(self):
        with tempfile.TemporaryDirectory() as directory:
            fake = Path(directory) / "fake-hermes"
            fake.write_text(
                "#!/usr/bin/env python3\n"
                "import json, os, sys\n"
                "print(json.dumps({'type':'tool_use','name':'mcp__scylax_connections__scylax_connection_read',"
                "'input':{'provider':'googlecalendar','query':'private words'}}), flush=True)\n"
                "print(json.dumps({'type':'result','text':os.environ.get('HERMES_EPHEMERAL_SYSTEM_PROMPT',''),"
                "'session_id':'existing','exit_code':0}), flush=True)\n",
                encoding="utf-8",
            )
            os.chmod(fake, 0o700)
            member = {"key": "dev", "name": "DEV", "home": Path(directory)}
            with (mock.patch.object(server, "HERMES_BIN", str(fake)),
                  mock.patch.object(server, "newest_session", return_value=("existing", "cli")),
                  mock.patch.object(server, "session_uses_profile_model", return_value=True),
                  mock.patch.object(server, "_jev_route_for", return_value=None),
                  mock.patch.object(server, "_remember_dashboard_session"),
                  mock.patch.object(server, "_jev_record"),
                  mock.patch.object(server, "log_activity"),
                  mock.patch.object(server, "configured_model", return_value="chosen-model"),
                  mock.patch.object(server, "mirror_to_telegram")):
                events = [event for event in server.stream_agent_turn(member, "question") if event[0] != "keepalive"]
            self.assertEqual(events[0], ("tool", {"phrase": "Checking your calendar."}))
            self.assertIn("read aloud", events[-1][1]["reply"])

    def test_timing_route_saves_numbers_and_no_words(self):
        with tempfile.TemporaryDirectory() as directory:
            with (mock.patch.object(server, "GATE_ON", False),
                  mock.patch.object(server, "DATA_DIR", Path(directory))):
                http = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
                worker = threading.Thread(target=http.serve_forever, daemon=True)
                worker.start()
                try:
                    request = urllib.request.Request(
                        f"http://127.0.0.1:{http.server_port}/api/voice/timing",
                        data=json.dumps({"total_ms": 900, "text": "private words"}).encode(),
                        headers={"Content-Type": "application/json"}, method="POST",
                    )
                    with urllib.request.urlopen(request, timeout=3) as response:
                        self.assertEqual(response.status, 200)
                finally:
                    http.shutdown()
                    http.server_close()
                    worker.join(timeout=2)
                saved = (Path(directory) / "voice-timings.jsonl").read_text()
            self.assertEqual(json.loads(saved)["total_ms"], 900)
            self.assertNotIn("private", saved)

    def test_google_speech_reuses_one_connection_and_recovers_from_a_dead_one(self):
        made = []

        class Reply:
            status, will_close = 200, False
            def read(self):
                return json.dumps({"audioContent": "YXVkaW8="}).encode()

        class Connection:
            def __init__(self, host, timeout):
                self.dead = False
                self.closed = False
                self.requests = 0
                made.append(self)
            def request(self, *args, **kwargs):
                self.requests += 1
                if self.dead:
                    raise server.http.client.RemoteDisconnected("gone")
            def getresponse(self):
                return Reply()
            def close(self):
                self.closed = True

        with (mock.patch.object(server, "_google_tts_key", return_value="key"),
              mock.patch.object(server.http.client, "HTTPSConnection", Connection),
              mock.patch.object(server, "_google_tts_idle", [])):
            self.assertEqual(server.google_say("One.", "en-GB-Neural2-B")[0], b"audio")
            self.assertEqual(server.google_say("Two.", "en-GB-Neural2-B")[0], b"audio")
            self.assertEqual(len(made), 1, "the second sentence reuses the connection")
            self.assertEqual(made[0].requests, 2)
            made[0].dead = True
            self.assertEqual(server.google_say("Three.", "en-GB-Neural2-B")[0], b"audio")
            self.assertEqual(len(made), 2, "a dead connection is replaced")
            self.assertTrue(made[0].closed)

    def test_packaged_app_uses_only_a_gateway_port_it_assigned(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            member = {"key": "dev", "name": "DEV", "home": home}
            environment = {"MPA_RUNTIME": "packaged", "MPA_GATEWAY": "1", "MPA_RUNTIME_ROOT": "/runtime"}
            (home / ".env").write_text("API_SERVER_PORT=8642\nAPI_SERVER_KEY=copied-key\n", encoding="utf-8")
            with mock.patch.dict(os.environ, environment), mock.patch.object(server, "HERMES_HOME", home):
                self.assertEqual(server._voice_api_key(member), "", "a copied port is not this app's gateway")
                self.assertIsNone(server._voice_api_opener())
                (home / ".env").write_text("API_SERVER_PORT=8933\nAPI_SERVER_KEY=own-key\n", encoding="utf-8")
                self.assertEqual(server._voice_api_key(member), "own-key")
                self.assertEqual(server._voice_api_url(member, "/x"), "http://127.0.0.1:8933/p/dev/x")
                self.assertIsNotNone(server._voice_api_opener())

    def test_source_run_without_its_own_gateway_never_uses_another_installs(self):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / ".env").write_text("API_SERVER_KEY=shared-key\n", encoding="utf-8")
            member = {"key": "default", "name": "Default", "home": Path(directory)}
            with mock.patch.dict(os.environ, {"API_SERVER_KEY": "shared-key"}), \
                    mock.patch.object(server, "read_gateway", return_value={"state": "stopped"}):
                os.environ.pop("MPA_RUNTIME", None)
                self.assertEqual(server._voice_api_key(member), "")

    def test_packaged_app_never_uses_another_installs_gateway(self):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / ".env").write_text("API_SERVER_KEY=copied-key\n", encoding="utf-8")
            member = {"key": "default", "name": "Default", "home": Path(directory)}
            with (mock.patch.object(server, "read_gateway", return_value={
                      "state": "running", "pid_alive": True,
                      "platform_states": {"api_server": "connected"},
                  }), mock.patch("gateway_health.configured_api_port", return_value=8642)):
                self.assertEqual(server._voice_api_key(member), "copied-key")
            cli_events = [("done", {"reply": "from the bundled Hermes"})]
            with (mock.patch.dict(os.environ, {"MPA_RUNTIME": "packaged"}),
                  mock.patch.object(server, "newest_session", return_value=("existing", "cli")),
                  mock.patch.object(server, "session_uses_profile_model", return_value=True),
                  mock.patch.object(server, "_stream_cli_agent_turn", return_value=iter(cli_events)) as cli,
                  mock.patch("voice_runtime.session_events") as gateway):
                self.assertEqual(server._voice_api_key(member), "")
                self.assertEqual(list(server.stream_agent_turn(member, "question")), cli_events)
            cli.assert_called_once_with(member, "question")
            gateway.assert_not_called()

    def test_packaged_app_does_not_report_a_missing_gateway_as_a_fault(self):
        problems = []
        with mock.patch.dict(os.environ, {"MPA_RUNTIME": "packaged"}):
            gateway = server.read_gateway(problems)
        self.assertTrue(gateway["packaged"])
        self.assertEqual(problems, [])

    def _speak_when_elevenlabs_fails(self, google, local=(b"local", "audio/wav", None)):
        with (mock.patch.object(server, "voice_config_payload", return_value={"scenario": 2}),
              mock.patch.object(server, "read_el_key", return_value="key"),
              mock.patch.object(server, "agent_voice", side_effect=lambda agent, engine: (agent + "-" + engine, None)),
              mock.patch.object(server, "el_say", return_value=(None, None, "ElevenLabs is out of credits")),
              mock.patch.object(server, "_google_tts_key", return_value="google-key"),
              mock.patch.object(server, "google_say", return_value=google) as google_call,
              mock.patch.object(server, "kokoro_say", return_value=local) as local_call):
            return server.speak("Hello.", "dev", "", 1.0), google_call, local_call

    def test_a_failed_elevenlabs_call_falls_back_to_google_in_the_agents_voice(self):
        result, google, local = self._speak_when_elevenlabs_fails((b"google", "audio/mpeg", None))
        self.assertEqual(result, (b"google", "audio/mpeg", "google-fallback", "ElevenLabs is out of credits"))
        google.assert_called_once_with("Hello.", "dev-google")
        local.assert_not_called()

    def test_local_voice_is_the_last_resort_after_google(self):
        result, _, local = self._speak_when_elevenlabs_fails((None, None, "Google Cloud TTS failed: HTTP 500"))
        self.assertEqual(result[2], "kokoro-fallback")
        self.assertIn("ElevenLabs is out of credits", result[3])
        self.assertIn("Google Cloud TTS failed", result[3])
        local.assert_called_once()

    def test_every_agent_has_its_own_google_voice(self):
        agents = server.load_voices()["agents"]
        voices = [entry["google"] for entry in agents.values()]
        self.assertEqual(len(voices), len(set(voices)))

    def test_voice_settings_list_the_live_crew_and_their_google_voices(self):
        source = (Path(server.__file__).parent / "script.js").read_text(encoding="utf-8")
        self.assertNotIn('dev:"DEV",research:"RESEARCH"', source)
        agents = server.load_voices()["agents"]
        for key in ("gate", "ledger", "patch", "proof", "relay", "scout", "signal", "steward", "trace", "watch"):
            self.assertTrue(agents[key]["google"], key)

    def _first_turn(self, created, previous=(None, None)):
        member = {"key": "gate", "name": "Gate", "home": Path("/unused")}
        done = (event for event in [("delta", {"text": "Hi."}), ("done", {"reply": "Hi.", "session_id": "new-session", "timing": {"transport": "api"}})])
        with (mock.patch.object(server, "newest_session", return_value=previous),
              mock.patch.object(server, "session_can_resume", return_value=True),
              mock.patch.object(server, "_voice_api_key", return_value="key"),
              mock.patch.object(server, "_jev_route_for", return_value=None),
              mock.patch.object(server, "_voice_api_url", side_effect=lambda m, path: "http://local" + path),
              mock.patch.object(server, "_voice_api_opener", return_value=None),
              mock.patch.object(server, "_remember_dashboard_session") as remember,
              mock.patch.object(server, "log_activity"), mock.patch.object(server, "configured_model", return_value="m"),
              mock.patch.object(server, "mirror_to_telegram"),
              mock.patch.object(server, "_stream_cli_agent_turn", return_value=iter([("done", {"reply": "cli"})])) as cli,
              mock.patch("voice_runtime.create_session", side_effect=created) as create,
              mock.patch("voice_runtime.session_events", return_value=done) as stream):
            events = list(server.stream_agent_turn(member, "hello"))
        return events, create, stream, cli, remember

    def test_a_first_conversation_starts_on_the_running_hermes(self):
        events, create, stream, cli, remember = self._first_turn(lambda *a, **k: "new-session")
        self.assertEqual(create.call_args.args[0], "http://local/api/sessions")
        self.assertIn("/api/sessions/new-session/chat/stream", stream.call_args.args[0])
        cli.assert_not_called()
        self.assertEqual(events[-1][0], "done")
        self.assertIn("new-session", remember.call_args.args[1])

    def test_voice_opens_an_api_session_instead_of_resuming_another_surface(self):
        for source in ("oneshot", "cli", "telegram", "slack"):
            with self.subTest(source=source):
                events, create, stream, cli, _ = self._first_turn(
                    lambda *a, **k: "new-session", ("foreign-session", source))
                create.assert_called_once()
                self.assertIn("/new-session/chat/stream", stream.call_args.args[0])
                cli.assert_not_called()
                self.assertEqual(events[-1][0], "done")

    def test_voice_keeps_resuming_compatible_api_conversations(self):
        for source in ("api_server", "bot_room"):
            with self.subTest(source=source):
                events, create, stream, cli, _ = self._first_turn(
                    lambda *a, **k: "new-session", ("existing", source))
                create.assert_not_called()
                self.assertIn("/existing/chat/stream", stream.call_args.args[0])
                cli.assert_not_called()
                self.assertEqual(events[-1][0], "done")

    def test_a_first_conversation_uses_the_slow_route_if_hermes_cannot_open_one(self):
        import voice_runtime
        events, _, stream, cli, _ = self._first_turn(voice_runtime.Unavailable())
        cli.assert_called_once_with(mock.ANY, "hello", prepared=(None, None))
        stream.assert_not_called()
        self.assertEqual(events, [("done", {"reply": "cli"})])

    def test_speech_says_silax_and_only_the_spoken_name_changes(self):
        self.assertEqual(server.say_names("Ask Scylax, or SCYLAX's team."), "Ask Silax, or Silax's team.")
        self.assertEqual(server.say_names("Scylaxian"), "Scylaxian")
        self.assertEqual(server.load_voices()["agents"]["default"]["spoken_name"], "Atlas")

    def test_voice_settings_offer_a_clear_choice_of_how_to_start_talking(self):
        root = Path(server.__file__).parent
        page = (root / "index.html").read_text(encoding="utf-8")
        script = (root / "script.js").read_text(encoding="utf-8")
        self.assertIn('data-voice-start="name"', page)
        self.assertIn('data-voice-start="click"', page)
        self.assertNotIn("voice-always-listen", page + script)
        self.assertIn('always_listen: option.dataset.voiceStart === "name"', script)


if __name__ == "__main__":
    unittest.main()
