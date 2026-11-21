"""A profile model change must not resume a session pinned to an old provider."""

import os
import sqlite3
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import server


class CandidateModelTests(unittest.TestCase):
    def test_model_change_starts_new_conversation_and_preserves_old_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            (home / "config.yaml").write_text(
                "model:\n  provider: vertex\n  default: google/gemini-3.1-pro-preview\n",
                encoding="utf-8",
            )
            with sqlite3.connect(home / "state.db") as conn:
                conn.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, model_config TEXT)")
                conn.execute("INSERT INTO sessions VALUES (?, ?, ?)",
                             ("prior-session", "gpt-5.6-sol", '{"gateway_runtime":{"provider":"openai-codex"}}'))
            member = {"key": "dev", "name": "DEV", "home": home}
            completed = subprocess.CompletedProcess([], 1, "", "simulated failure")
            with (mock.patch.object(server, "newest_session", return_value=("prior-session", "cli")),
                  mock.patch.object(server, "_jev_route_for", return_value=None),
                  mock.patch.object(server.subprocess, "run", return_value=completed) as run):
                server.run_agent_turn(member, "hello")
            command = run.call_args.args[0]
            self.assertNotIn("--resume", command)
            self.assertNotIn("-m", command)
            with sqlite3.connect(home / "state.db") as conn:
                self.assertEqual(conn.execute("SELECT model FROM sessions WHERE id='prior-session'").fetchone()[0],
                                 "gpt-5.6-sol")

    def test_identity_change_starts_new_conversation_and_preserves_old_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            soul = home / "SOUL.md"
            soul.write_text("Your name is Dev.", encoding="utf-8")
            with sqlite3.connect(home / "state.db") as conn:
                conn.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, model_config TEXT, started_at REAL)")
                conn.execute("INSERT INTO sessions VALUES ('prior-session', NULL, NULL, 100)")
            member = {"key": "dev", "name": "DEV", "home": home}
            completed = subprocess.CompletedProcess([], 1, "", "simulated failure")

            def command_when_soul_changed_at(moment):
                os.utime(soul, (moment, moment))
                with (mock.patch.object(server, "newest_session", return_value=("prior-session", "cli")),
                      mock.patch.object(server, "_jev_route_for", return_value=None),
                      mock.patch.object(server.subprocess, "run", return_value=completed) as run):
                    server.run_agent_turn(member, "hello")
                return run.call_args.args[0]

            self.assertNotIn("--resume", command_when_soul_changed_at(200))
            self.assertIn("--resume", command_when_soul_changed_at(50))
            with sqlite3.connect(home / "state.db") as conn:
                self.assertEqual(conn.execute("SELECT count(*) FROM sessions").fetchone()[0], 1)

    def test_dashboard_oneshot_session_is_remembered(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            with sqlite3.connect(home / "state.db") as conn:
                conn.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, started_at REAL)")
                conn.execute("CREATE TABLE messages (session_id TEXT, timestamp REAL, role TEXT, content TEXT)")
                conn.execute("INSERT INTO sessions VALUES ('old-cli', 'cli', 1)")
                conn.execute("INSERT INTO sessions VALUES ('new-dashboard', 'oneshot', 2)")
                conn.execute("INSERT INTO messages VALUES ('new-dashboard', 3, 'user', 'hello')")
            member = {"key": "dev", "name": "DEV", "home": home}
            with (mock.patch.object(server, "DASHBOARD_CHAT_SESSIONS", home / "dashboard.json"),
                  mock.patch.object(server, "DASHBOARD_CHAT_RESET", home / "unused-reset.json")):
                server._remember_dashboard_session(member, "", "Resume this session with:\n  hermes --resume new-dashboard -p dev\n", "hello")
                self.assertEqual(server.newest_session(member), ("new-dashboard", "oneshot"))

    def test_dashboard_chat_reset_hides_old_sessions_without_deleting_them(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            with sqlite3.connect(home / "state.db") as conn:
                conn.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, started_at REAL)")
                conn.execute("CREATE TABLE messages (session_id TEXT, timestamp REAL)")
                conn.execute("INSERT INTO sessions VALUES ('old-cli', 'cli', 100)")
                conn.execute("INSERT INTO messages VALUES ('old-cli', 300)")
            member = {"key": "dev", "home": home}
            reset = home / "dashboard-chat-reset.json"
            reset.write_text('{"reset_at": 200}', encoding="utf-8")
            with mock.patch.object(server, "DASHBOARD_CHAT_RESET", reset):
                self.assertEqual(server.newest_session(member), (None, None))
                with sqlite3.connect(home / "state.db") as conn:
                    conn.execute("INSERT INTO sessions VALUES ('new-cli', 'cli', 201)")
                self.assertEqual(server.newest_session(member), ("new-cli", "cli"))
            with sqlite3.connect(home / "state.db") as conn:
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0], 2)

    def test_query_wrap_does_not_enter_reply(self):
        raw = "Query: reply exactly OK. Do not\nuse tools.\n\n☤ Hermes\nOK\n\n"
        self.assertEqual(server.strip_cli_framing(raw), "OK")

    def test_hermes_models_direct_candidate_python_loads_ruamel_and_models(self):
        """Candidate Python running hermes_models.py directly with bare env must activate PM dependencies and not fail on ruamel."""
        cand_python = Path("/Users/developer/worktrees/hermes-dev-migration-20261107/.hermes-runtime/python-3.14.9+20261021-darwin-arm64/bin/python3")
        if not cand_python.is_file():
            self.skipTest("Candidate python not found")
        bridge = Path(server.PROJECT_DIR) / "hermes_models.py"
        # Bare environment without explicit HERMES_SOURCE
        with tempfile.TemporaryDirectory() as empty_home:
            env = {"HOME": "/Users/developer", "PATH": "/usr/bin:/bin", "HERMES_HOME": empty_home}
            res = subprocess.run([str(cand_python), str(bridge), "list"], env=env, capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, f"Bridge failed: {res.stderr}")
        import json
        data = json.loads(res.stdout or "{}")
        self.assertNotIn("error", data, f"Expected no error, got: {data.get('error')}")
        self.assertIn("providers", data)
        self.assertIsInstance(data["providers"], list)

    def test_hermes_models_do_set_profile_write(self):
        """Candidate runtime must execute hermes_models.py set to update profile config.yaml."""
        cand_python = Path("/Users/developer/worktrees/hermes-dev-migration-20261107/.hermes-runtime/python-3.14.9+20261021-darwin-arm64/bin/python3")
        if not cand_python.is_file():
            self.skipTest("Candidate python not found")
        bridge = Path(server.PROJECT_DIR) / "hermes_models.py"
        with tempfile.TemporaryDirectory() as tmp:
            prof = Path(tmp)
            (prof / "config.yaml").write_text("model:\n  provider: old\n  default: old-model\n", encoding="utf-8")
            env = {"HOME": "/Users/developer", "PATH": "/usr/bin:/bin", "HERMES_HOME": tmp}
            res = subprocess.run([str(cand_python), str(bridge), "set", str(prof), "openrouter", "openai/gpt-6-astra"],
                                 env=env, capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"Bridge set failed: {res.stderr}")
            import json
            data = json.loads(res.stdout or "{}")
            self.assertTrue(data.get("ok"), f"Result not ok: {data}")
            content = (prof / "config.yaml").read_text(encoding="utf-8")
            self.assertIn("provider: openrouter", content)
            self.assertIn("default: openai/gpt-6-astra", content)

    def test_hermes_python_resolver_finds_candidate_runtime(self):
        """server.hermes_python() resolves candidate runtime when configured or candidate worktree is available."""
        if "HERMES_SOURCE" not in os.environ and not Path("/Users/developer/worktrees/hermes-dev-migration-20261107").is_dir():
            self.skipTest("Candidate Hermes worktree not available on this machine")
        old_cache = server._HERMES_PY_CACHE["path"]
        try:
            server._HERMES_PY_CACHE["path"] = None
            resolved = server.hermes_python()
            self.assertTrue(Path(resolved).is_file(), f"Resolved interpreter does not exist: {resolved}")
            self.assertTrue(os.access(resolved, os.X_OK), f"Resolved interpreter not executable: {resolved}")
            # Ensure _bridge_env provides HERMES_SOURCE
            env = server._bridge_env()
            self.assertIn("HERMES_SOURCE", env)
            self.assertTrue(Path(env["HERMES_SOURCE"]).is_dir())
        finally:
            server._HERMES_PY_CACHE["path"] = old_cache

    def test_ruamel_pm_activation_fallback_isolated_home(self):
        """_activate_hermes_runtime activates PM dependencies even when HERMES_HOME is an empty directory."""
        cand_python = Path("/Users/developer/worktrees/hermes-dev-migration-20261107/.hermes-runtime/python-3.14.9+20261021-darwin-arm64/bin/python3")
        if not cand_python.is_file():
            self.skipTest("Candidate python not found")
        bridge = Path(server.PROJECT_DIR) / "hermes_models.py"
        with tempfile.TemporaryDirectory() as empty_home:
            env = {"HOME": "/Users/developer", "PATH": "/usr/bin:/bin", "HERMES_HOME": empty_home}
            res = subprocess.run([str(cand_python), str(bridge), "list"], env=env, capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"Bridge failed: {res.stderr}")
            import json
            data = json.loads(res.stdout or "{}")
            self.assertNotIn("error", data)
            self.assertIn("providers", data)


if __name__ == "__main__":
    unittest.main()
