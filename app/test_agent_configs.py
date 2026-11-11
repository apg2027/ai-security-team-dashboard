"""agent_configs: stale app paths, the Composio lock hook and the managed Library prompt."""
import shlex
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import yaml

import agent_configs


class AgentConfigTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.bundle = self.root / "Apps" / "SCYLAX - AI Security Dashboard.app"
        (self.bundle / "Contents/Resources/runtime").mkdir(parents=True)
        self.old = "/Users/someone/Applications/My Personal Assistant.app/Contents/Resources/runtime"
        patcher = mock.patch.object(agent_configs, "write_with_backup",
                                    side_effect=lambda path, text: Path(path).write_text(text))
        patcher.start()
        self.addCleanup(patcher.stop)

    def config(self, prompt=None):
        cfg = {
            "mcp_servers": {"scylax-connections": {"command": f"{self.old}/python/bin/python3.14",
                                                   "args": [f"{self.old}/backend/app/connection_runtime.py", "ledger"]}},
            "hooks": {"pre_tool_call": [
                {"command": f"{agent_configs.ORIGINAL_LOCK} /Users/someone/.hermes/nexora-tools.grants", "timeout": 10},
                {"command": f"'{self.old}/python/bin/python3.14' '{self.old}/backend/app/connection_guard.py'"},
            ]},
            "model": {"default": "x"},
        }
        if prompt is not None:
            cfg["agent"] = {"system_prompt": prompt}
        return cfg

    def test_repairs_paths_hook_and_prompt_and_keeps_owner_text(self):
        cfg = self.config("Be terse.")
        lock = self.root / "home" / "agent-hooks" / "tools-lock.sh"
        self.assertTrue(agent_configs.repair(cfg, "Shelf is /x/ledger/", bundle=self.bundle, lock=lock))
        new = f"{self.bundle}/Contents/Resources/runtime"
        self.assertEqual(cfg["mcp_servers"]["scylax-connections"]["command"], f"{new}/python/bin/python3.14")
        self.assertEqual(cfg["mcp_servers"]["scylax-connections"]["args"][1], "ledger")
        hooks = [h["command"] for h in cfg["hooks"]["pre_tool_call"]]
        self.assertEqual(hooks[0], shlex.join([str(lock), "/Users/someone/.hermes/nexora-tools.grants"]))
        self.assertIn(f"{new}/backend/app/connection_guard.py", hooks[1])
        prompt = cfg["agent"]["system_prompt"]
        self.assertTrue(prompt.startswith("Be terse.\n\n" + agent_configs.BLOCK_START))
        self.assertEqual(agent_configs.owner_prompt(prompt), "Be terse.")
        # A second run changes nothing, and a new managed text replaces the old block.
        self.assertFalse(agent_configs.repair(cfg, "Shelf is /x/ledger/", bundle=self.bundle, lock=lock))
        agent_configs.repair(cfg, "Shelf moved", bundle=self.bundle, lock=lock)
        self.assertEqual(cfg["agent"]["system_prompt"].count(agent_configs.BLOCK_START), 1)
        self.assertIn("Shelf moved", cfg["agent"]["system_prompt"])

    def test_paths_to_a_bundle_that_still_exists_are_left_alone(self):
        other = self.root / "Elsewhere.app"
        (other / "Contents/Resources/runtime").mkdir(parents=True)
        cfg = {"mcp_servers": {"x": {"command": f"{other}/Contents/Resources/runtime/python/bin/python3.14"}}}
        agent_configs.repair(cfg, "", bundle=self.bundle)
        self.assertTrue(cfg["mcp_servers"]["x"]["command"].startswith(str(other)))
        self.assertNotIn("agent", cfg)

    def test_sync_installs_the_lock_and_writes_each_profile(self):
        home = self.root / "home"
        profile = home / "profiles" / "ledger"
        profile.mkdir(parents=True)
        (profile / "config.yaml").write_text(yaml.safe_dump(self.config()))
        members = [{"key": "ledger", "name": "Ledger", "home": profile},
                   {"key": "gone", "name": "Gone", "home": home / "profiles" / "gone"}]
        changed = agent_configs.sync(members, lambda m: f"Shelf for {m['name']}", home,
                                     self.bundle / "Contents/Resources/runtime")
        self.assertEqual(changed, ["ledger"])
        lock = home / "agent-hooks" / "tools-lock.sh"
        self.assertEqual(lock.read_bytes(), agent_configs.LOCK_SOURCE.read_bytes())
        saved = yaml.safe_load((profile / "config.yaml").read_text())
        self.assertIn("Shelf for Ledger", saved["agent"]["system_prompt"])
        self.assertEqual(agent_configs.sync(members, lambda m: f"Shelf for {m['name']}", home,
                                            self.bundle / "Contents/Resources/runtime"), [])


    def test_container_paths_in_soul_md_point_at_this_machine(self):
        home, data = self.root / "My Home", self.root / "My Data"
        text = ("Your own state lives under /opt/data and it is yours.\n"
                "After finishing any piece of real work, append one line to /opt/data/nexora/data/activity.log in the format\n"
                "Also see `/opt/data/notes/` and /opt/database-tools.")
        fixed = agent_configs.soul_paths(text, home, data)
        self.assertIn(f"lives under `{home}` and it is yours.", fixed)
        self.assertIn(f"append one line to `{data / 'activity.log'}` in the format", fixed)
        self.assertIn(f"`{home}`notes/", fixed.replace(f"`{home}`notes/", f"`{home}`notes/"))
        self.assertIn("/opt/database-tools", fixed)          # a different folder is not touched
        self.assertNotIn("/opt/data/", fixed)
        self.assertEqual(agent_configs.soul_paths(fixed, home, data), fixed)
        with mock.patch.object(agent_configs, "CONTAINER_ROOT", self.root):   # really in the container
            self.assertEqual(agent_configs.soul_paths(text, home, data), text)

    def test_sync_repairs_every_soul_and_creates_the_log(self):
        home, data = self.root / "home", self.root / "data"
        atlas, relay = home, home / "profiles" / "relay"
        relay.mkdir(parents=True)
        (atlas / "SOUL.md").write_text("append one line to /opt/data/nexora/data/activity.log\n")
        (relay / "SOUL.md").write_text("Your name is Relay.\n")
        members = [{"key": "default", "name": "Atlas", "home": atlas}, {"key": "relay", "name": "Relay", "home": relay}]
        changed = agent_configs.sync(members, lambda m: "", home, None, data_dir=data)
        self.assertEqual(changed, ["default"])
        self.assertIn(str(data / "activity.log"), (atlas / "SOUL.md").read_text())
        self.assertTrue((data / "activity.log").is_file())
        self.assertEqual((relay / "SOUL.md").read_text(), "Your name is Relay.\n")


if __name__ == "__main__":
    unittest.main()
