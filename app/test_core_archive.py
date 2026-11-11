"""Archiving DEV, RESEARCH and ASSISTANT, and restoring them in working order.

Run: python3 app/test_core_archive.py   (no network; nothing outside a temp folder is written)
"""
import http.client
import json
import os
import sqlite3
import stat
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import connections
import crew_archive
import server
import wingman_connection
import work_board
from test_isolation import isolate_backups


def setUpModule():
    isolate_backups()


def make_profile(home, key):
    profile = Path(home) / "profiles" / key
    profile.mkdir(parents=True)
    (profile / "SOUL.md").write_text(f"Your name is {key}.")
    (profile / "config.yaml").write_text("model: test\n")
    (profile / ".env").write_text("SECRET=1\n")
    (profile / "auth.json").write_text("{}")
    script = profile / "run.sh"
    script.write_text("#!/bin/sh\n")
    script.chmod(0o755)
    return profile


class ArchiveFileTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)

    def test_a_restored_core_agent_keeps_its_credentials_and_scripts(self):
        profile = make_profile(self.home, "dev")
        record = crew_archive.archive_profile(self.home, "dev", "DEV", "J-01", core=True)
        self.assertFalse(profile.exists())
        crew_archive.restore_profile(self.home, record["id"])
        self.assertEqual((profile / ".env").read_text(), "SECRET=1\n")
        self.assertTrue((profile / "auth.json").exists())
        self.assertTrue((profile / "run.sh").stat().st_mode & stat.S_IXUSR)
        self.assertEqual(stat.S_IMODE((profile / ".env").stat().st_mode), 0o600)

    def test_an_empty_folder_left_behind_does_not_block_a_restore(self):
        profile = make_profile(self.home, "dev")
        record = crew_archive.archive_profile(self.home, "dev", "DEV", "J-01", core=True)
        profile.mkdir()
        crew_archive.restore_profile(self.home, record["id"])
        self.assertEqual((profile / ".env").read_text(), "SECRET=1\n")

    def test_a_folder_with_content_still_blocks_a_restore(self):
        profile = make_profile(self.home, "dev")
        record = crew_archive.archive_profile(self.home, "dev", "DEV", "J-01", core=True)
        profile.mkdir()
        (profile / "new.txt").write_text("keep me")
        with self.assertRaises(ValueError):
            crew_archive.restore_profile(self.home, record["id"])
        self.assertEqual((profile / "new.txt").read_text(), "keep me")
        self.assertEqual(crew_archive.list_archives(self.home)[0]["id"], record["id"])

    def test_specialists_still_leave_credentials_out(self):
        profile = make_profile(self.home, "writer")
        record = crew_archive.archive_profile(self.home, "writer", "Writer", "S-01")
        crew_archive.restore_profile(self.home, record["id"])
        self.assertFalse((profile / ".env").exists())
        self.assertNotIn("writer", crew_archive.retired_profiles(self.home))

    def test_a_retired_agent_stays_retired_after_its_archive_is_purged(self):
        make_profile(self.home, "dev")
        crew_archive.archive_profile(self.home, "dev", "DEV", "J-01", core=True, now=0)
        self.assertEqual(crew_archive.list_archives(self.home, now=crew_archive.RETENTION_SECONDS + 1), [])
        self.assertEqual(crew_archive.retired_profiles(self.home), {"dev"})

    def test_restoring_clears_the_retired_state(self):
        make_profile(self.home, "dev")
        record = crew_archive.archive_profile(self.home, "dev", "DEV", "J-01", core=True)
        crew_archive.restore_profile(self.home, record["id"])
        self.assertEqual(crew_archive.retired_profiles(self.home), set())


class FormerNameTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()

    def test_an_archived_agents_name_is_remembered_after_its_purge(self):
        make_profile(self.home, "dev")
        crew_archive.archive_profile(self.home, "dev", "DEV", "J-01", core=True, now=0)
        self.assertEqual(crew_archive.former_names(self.home), {"DEV"})
        crew_archive.list_archives(self.home, now=crew_archive.RETENTION_SECONDS + 1)
        self.assertEqual(crew_archive.former_names(self.home), {"DEV"})

    def test_a_home_with_no_archive_has_no_names(self):
        self.assertEqual(crew_archive.former_names(self.home), set())
        self.assertFalse((self.home / "crew-archive").exists())

    def activity(self, names):
        database = self.home / "agent-logs.db"
        with sqlite3.connect(database) as conn:
            conn.execute("CREATE TABLE agent_logs (id INTEGER PRIMARY KEY, agent_name TEXT, task_description TEXT, "
                         "model_used TEXT, status TEXT, created_at TEXT)")
            conn.executemany("INSERT INTO agent_logs (agent_name, task_description, status, created_at) "
                             "VALUES (?, 'task', 'ok', '2026-11-10 07:00:00')", [(name,) for name in names])
        conn.close()
        with mock.patch.object(server, "ACTIVITY_DB", database), mock.patch.object(server, "HERMES_HOME", self.home):
            return server.read_activity_log([])

    def test_archived_agents_do_not_raise_the_alert_but_strangers_still_do(self):
        make_profile(self.home, "writer")
        crew_archive.archive_profile(self.home, "writer", "Content Writer", "S-01")
        result = self.activity(["CONTENT WRITER", "Nobody Known", "Scylax"])
        self.assertEqual(result["unmatched"], 1)
        self.assertEqual(result["unmatched_names"], ["Nobody Known"])
        self.assertEqual(len(result["rows"]), 3)


class GrantTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.config = root / "connections.json"
        self.config.write_text(json.dumps({"obsidian": {"agents": ["default", "dev"]}, "gmail": {"agents": ["default"]}}))
        for patcher in (mock.patch.object(connections, "CONFIG", self.config),
                        mock.patch.object(wingman_connection, "SETTINGS", root / "wingman.json")):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_an_archived_agent_is_released_and_regranted(self):
        grants = connections.release_agent("dev")
        self.assertEqual(grants, {"connections": ["obsidian"], "wingman": False})
        self.assertEqual(connections.load()["obsidian"]["agents"], ["default"])
        with mock.patch.object(connections, "sync_profiles") as sync:
            connections.regrant_agent("dev", grants)
        self.assertEqual(connections.load()["obsidian"]["agents"], ["default", "dev"])
        sync.assert_called_once()

    def test_a_connection_removed_meanwhile_is_not_brought_back(self):
        grants = connections.release_agent("dev")
        data = connections.load()
        data["obsidian"]["removed"] = True
        self.config.write_text(json.dumps(data))
        connections.regrant_agent("dev", grants)
        self.assertEqual(connections.load()["obsidian"]["agents"], ["default"])


class WorkBoardTests(unittest.TestCase):
    def test_work_cannot_be_given_to_an_agent_that_is_not_in_the_crew(self):
        with mock.patch.object(work_board, "_agents", return_value=[{"profile": "default"}, {"profile": "research"}]):
            self.assertEqual(work_board._profiles(), {"default", "research"})


class RouteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        for key in server.ARCHIVABLE_CORE:
            make_profile(self.home, key)
        self.addCleanup(server.refresh_crew)
        patches = {"HERMES_HOME": self.home, "GATE_ON": False}
        for name, value in patches.items():
            patcher = mock.patch.object(server, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.calls = mock.Mock()
        self.calls.open_tasks.return_value = 0
        self.calls.topics.return_value = {"10": "dev"}
        self.calls.group.return_value = "-100"
        self.calls.release.return_value = {"connections": ["obsidian"], "wingman": False}
        for target, name, replacement in ((server, "_open_tasks_for", self.calls.open_tasks),
                                          (server, "_telegram_profile_topics", self.calls.topics),
                                          (server, "telegram_group_id", self.calls.group),
                                          (server, "_update_telegram_profile_topics", self.calls.update),
                                          (server, "_restart_app_gateway", self.calls.restart),
                                          (server, "topic_alive", self.calls.alive),
                                          (connections, "release_agent", self.calls.release),
                                          (connections, "regrant_agent", self.calls.regrant)):
            patcher = mock.patch.object(target, name, replacement)
            patcher.start()
            self.addCleanup(patcher.stop)
        server.refresh_crew()
        handler = type("H", (server.Handler,), {"log_message": lambda *a: None})
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.http.serve_forever, daemon=True).start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def request(self, method, path, body=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.http.server_address[1], timeout=10)
        connection.request(method, path, body=None if body is None else json.dumps(body),
                           headers={"Content-Type": "application/json"})
        response = connection.getresponse()
        data = json.loads(response.read())
        connection.close()
        return response.status, data

    def archive(self, key, confirm=None):
        return self.request("POST", "/api/crew/archive/archive", {"key": key, "confirm": confirm or key})

    def test_the_page_offers_the_three_core_agents_but_not_scylax(self):
        _, listing = self.request("GET", "/api/crew/archive")
        self.assertEqual({a["key"] for a in listing["agents"]}, set(server.ARCHIVABLE_CORE))

    def test_scylax_is_refused(self):
        status, data = self.archive("default", "Scylax")
        self.assertEqual(status, 400)
        self.assertIn("stays active", data["error"])
        self.assertIsNotNone(server.member_by_key("default"))

    def test_an_agent_with_open_work_is_refused_and_untouched(self):
        self.calls.open_tasks.return_value = 2
        status, data = self.archive("dev")
        self.assertEqual(status, 400)
        self.assertIn("2 open tasks", data["error"])
        self.assertTrue((self.home / "profiles" / "dev").is_dir())
        self.calls.release.assert_not_called()

    def test_archive_then_restore_round_trip(self):
        status, data = self.archive("dev")
        self.assertEqual(status, 200, data)
        self.assertIsNone(server.member_by_key("dev"))
        self.assertFalse((self.home / "profiles" / "dev").exists())
        self.calls.restart.assert_called_once()
        status, listing = self.request("GET", "/api/crew/archive")
        archived = [a for a in listing["archived"] if a["profile"] == "dev"][0]
        self.assertNotIn("dev", {a["key"] for a in listing["agents"]})

        status, data = self.request("POST", "/api/crew/archive/restore", {"id": archived["id"]})
        self.assertEqual(status, 200, data)
        self.assertIsNotNone(server.member_by_key("dev"))
        self.assertEqual((self.home / "profiles" / "dev" / ".env").read_text(), "SECRET=1\n")
        self.calls.regrant.assert_called_once_with("dev", {"connections": ["obsidian"], "wingman": False})
        self.assertEqual(self.calls.update.call_args.kwargs["group"], "-100")

    def test_a_failed_archive_gives_everything_back(self):
        with mock.patch.object(crew_archive, "archive_profile", side_effect=OSError("disk full")):
            status, _ = self.archive("dev")
        self.assertEqual(status, 400)
        self.calls.regrant.assert_called_once()
        self.assertTrue(self.calls.update.call_args.kwargs["restore"])
        self.assertIsNotNone(server.member_by_key("dev"))


class TopicRouteTests(unittest.TestCase):
    def test_routes_are_readable_when_the_app_runs_its_own_gateway(self):
        with tempfile.TemporaryDirectory() as folder, \
                mock.patch.object(server, "HERMES_HOME", Path(folder)), \
                mock.patch.dict(os.environ, {"JMC_NO_TELEGRAM": "1", "MPA_RUNTIME": "packaged", "MPA_GATEWAY": "1"}), \
                mock.patch.object(server, "TOPICS_JSON", Path(folder) / "none.json"):
            (Path(folder) / "config.yaml").write_text(
                "gateway:\n  profile_routes:\n  - {name: d, platform: telegram, chat_id: '-1', thread_id: '10', profile: dev}\n")
            server._ROUTES_CACHE["sig"] = None
            self.addCleanup(server._ROUTES_CACHE.update, {"sig": None})
            self.assertEqual(server._telegram_profile_topics("dev"), {"10": "dev"})
            self.assertEqual(server.telegram_group_id(), "-1")


if __name__ == "__main__":
    unittest.main()
