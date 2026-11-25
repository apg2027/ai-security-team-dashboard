"""Local guard tests for Azure promotion; no Azure commands are executed."""

import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).with_name("deploy-azure.sh")


class DeployAzureGuardTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        # Approve this test machine as a deploy host (no-op on macOS, required on Linux).
        self.config = Path(self.temp.name) / "config"
        (self.config / "my-personal-assistant").mkdir(parents=True)
        (self.config / "my-personal-assistant" / "deploy-host").write_text("")
        patcher = mock.patch.dict(os.environ, {"XDG_CONFIG_HOME": str(self.config)})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.repo = Path(self.temp.name) / "repo"
        (self.repo / "scripts").mkdir(parents=True)
        shutil.copy2(SCRIPT, self.repo / "scripts" / "deploy-azure.sh")
        (self.repo / "app").mkdir()
        (self.repo / "app" / "test_smoke.py").write_text(
            "import unittest\nclass Smoke(unittest.TestCase):\n    def test_ok(self): self.assertTrue(True)\n"
        )
        self.git("init", "-q")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Deployment Test")
        self.git("add", "scripts/deploy-azure.sh", "app/test_smoke.py")
        self.git("commit", "-qm", "test source")

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, check=True,
                              text=True, capture_output=True).stdout.strip()

    def deploy(self, repo, *args):
        return subprocess.run(["bash", "scripts/deploy-azure.sh", *args],
                              cwd=repo, text=True, capture_output=True,
                              env={**os.environ, "HERMES_HOME": ""})

    @unittest.skipIf(platform.system() == "Darwin", "macOS is always an approved host")
    def test_unapproved_linux_host_is_refused(self):
        (self.config / "my-personal-assistant" / "deploy-host").unlink()
        result = self.deploy(self.repo, "--check")
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("not an approved deploy host", result.stdout)

    def test_container_is_skipped_even_on_approved_host(self):
        result = subprocess.run(["bash", "scripts/deploy-azure.sh", "--check"],
                                cwd=self.repo, text=True, capture_output=True,
                                env={**os.environ, "CONTAINER_APP_NAME": "mpa-dashboard-staging"})
        self.assertEqual(result.returncode, 0)
        self.assertIn("inside a container", result.stdout)
        self.assertNotIn("Current HEAD", result.stdout)

    def test_dirty_source_is_rejected_before_azure(self):
        (self.repo / "uncommitted.txt").write_text("not reviewed")
        result = self.deploy(self.repo, "--force")
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("working tree is dirty", result.stdout)
        self.assertFalse((self.repo / ".git" / "mpa-staging-deploy.lock").exists())

    def test_check_works_from_linked_worktree(self):
        checkout = Path(self.temp.name) / "linked"
        self.git("worktree", "add", "-q", "--detach", str(checkout))
        result = self.deploy(checkout, "--check")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Azure traffic not queried", result.stdout)
        self.assertFalse((self.repo / ".git" / "mpa-staging-deploy.lock").exists())

    def test_original_gateway_target_is_rejected(self):
        result = subprocess.run(['bash', 'scripts/deploy-azure.sh', '--check'],
                                cwd=self.repo, text=True, capture_output=True,
                                env={**os.environ, 'AZURE_CONTAINER_APP': 'hermes-dev-candidate'})
        self.assertEqual(result.returncode, 1)
        self.assertIn('refusing another gateway', result.stdout)

    def test_stale_local_marker_does_not_skip_azure_traffic_switch(self):
        remote = Path(self.temp.name) / "origin.git"
        subprocess.run(["git", "init", "--bare", "-q", str(remote)], check=True)
        self.git("branch", "-M", "main")
        self.git("remote", "add", "origin", str(remote))
        self.git("push", "-qu", "origin", "main")
        sha = self.git("rev-parse", "HEAD")
        (self.repo / ".git" / "last-mpa-staging-deployed-sha").write_text(sha)

        state_file = Path(self.temp.name) / "azure.json"
        state_file.write_text(json.dumps({
            "served": "mpa-dashboard-staging--old",
            "ready": "mpa-dashboard-staging--old",
            "images": {"mpa-dashboard-staging--old": "example.invalid/old:1"},
        }))
        fake_bin = Path(self.temp.name) / "bin"
        fake_bin.mkdir()
        az = fake_bin / "az"
        az.write_text('''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
p = Path(os.environ["FAKE_AZ_STATE"])
s = json.loads(p.read_text())
a = sys.argv[1:]
def opt(name):
    return a[a.index(name) + 1] if name in a else ""
if a[:3] == ["acr", "repository", "show-tags"]:
    print("1")
elif a[:2] == ["containerapp", "show"]:
    q = opt("--query")

    if "host:" in q:
        print(json.dumps({"host": "staging.invalid", "port": 8900, "purpose": "mpa-dashboard-staging"}))
    else:
        print("Multiple" if "activeRevisionsMode" in q else s["ready"])
elif a[:3] == ["containerapp", "ingress", "traffic"]:
    if a[3] == "show":
        print(json.dumps([{"revisionName": s["served"], "weight": 100}]))
    else:
        s["served"] = opt("--revision-weight").split("=")[0]
        p.write_text(json.dumps(s))
elif a[:3] == ["containerapp", "revision", "show"]:
    rev = opt("--revision")
    if rev not in s["images"]:
        sys.exit(1)
    q = opt("--query")
    if "running:" in q:
        print(json.dumps({"running": "Running", "health": "Healthy"}))
    elif "healthState" in q:
        print("Healthy")
    elif "containers[0].image" in q:
        print(s["images"][rev])
elif a[:3] in (["containerapp", "revision", "activate"], ["containerapp", "revision", "deactivate"]):
    pass
elif a[:3] == ["containerapp", "replica", "list"]:
    print(0)
elif a[:2] == ["containerapp", "update"]:
    rev = opt("--name") + "--" + opt("--revision-suffix")
    s["ready"] = rev
    s["images"][rev] = opt("--image")
    p.write_text(json.dumps(s))
else:
    print("unexpected az call: " + " ".join(a), file=sys.stderr)
    sys.exit(2)
''')
        az.chmod(0o755)
        curl = fake_bin / "curl"
        curl.write_text('#!/usr/bin/env python3\nimport json,os\nprint(json.dumps({"ok":True,"buildSha":os.environ["FAKE_BUILD_SHA"]}))\n')
        curl.chmod(0o755)
        result = subprocess.run(["bash", "scripts/deploy-azure.sh"], cwd=self.repo,
                                text=True, capture_output=True,
                                env={**os.environ, "HERMES_HOME": "", "FAKE_AZ_STATE": str(state_file), "FAKE_BUILD_SHA": sha,
                                     "PATH": str(fake_bin) + os.pathsep + os.environ["PATH"]})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(json.loads(state_file.read_text())["served"],
                         "mpa-dashboard-staging--jmc-" + sha[:7])
        self.assertIn("is live and Healthy", result.stdout)


if __name__ == "__main__":
    unittest.main()
