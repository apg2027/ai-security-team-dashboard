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

    def test_packaged_app_never_uses_another_installs_gateway(self):
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / ".env").write_text("API_SERVER_KEY=copied-key\n", encoding="utf-8")
            member = {"key": "default", "name": "Default", "home": Path(directory)}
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


if __name__ == "__main__":
    unittest.main()
