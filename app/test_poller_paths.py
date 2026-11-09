"""Where the mail, calendar and GitHub pollers keep state, packaged and from source.

Run: python3 app/test_poller_paths.py   (no network)
"""
import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

PERSONAL = Path(__file__).resolve().parents[1] / "personal"
POLLERS = {"comms-poll.py": "comms-cache.json", "github-poll.py": "github-cache.json"}


def load(filename):
    spec = importlib.util.spec_from_file_location("poller_under_test", PERSONAL / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PollerPathTests(unittest.TestCase):
    def test_packaged_state_stays_out_of_the_sealed_bundle(self):
        for filename, cache in POLLERS.items():
            with self.subTest(filename), tempfile.TemporaryDirectory() as tmp:
                env = {"MPA_RUNTIME": "packaged", "JMC_DATA_DIR": tmp}
                with mock.patch.dict(os.environ, env):
                    poller = load(filename)
                self.assertEqual(poller.CACHE, Path(tmp) / "personal" / cache)
                self.assertEqual(poller.LOCKFILE.parent, Path(tmp) / "personal")
                self.assertTrue(poller.LOCKFILE.parent.is_dir())
                self.assertEqual(poller.CONNECTIONS, Path(tmp) / "connections.json")

    def test_source_runs_keep_their_existing_paths(self):
        for filename, cache in POLLERS.items():
            with self.subTest(filename), mock.patch.dict(os.environ):
                os.environ.pop("MPA_RUNTIME", None)
                os.environ.pop("JMC_DATA_DIR", None)
                poller = load(filename)
                self.assertEqual(poller.CACHE, PERSONAL / cache)
                self.assertEqual(poller.CONNECTIONS, PERSONAL.parent / "app" / "data" / "connections.json")


class PackagedHelperTests(unittest.TestCase):
    """Hermes launches helpers with a filtered environment, so they must set themselves up."""

    def run_probe(self, app_dir):
        probe = ("import sys, os; sys.dont_write_bytecode = True; import packaged_env; "
                 "print(sys.path[0]); print(os.environ.get('MPA_RUNTIME', 'unset'))")
        result = subprocess.run([sys.executable, "-c", probe], cwd=app_dir, capture_output=True, text=True,
                                env={"HOME": os.environ["HOME"], "PYTHONPATH": str(app_dir)}, check=True)
        return result.stdout.splitlines()

    def test_helper_inside_the_bundle_finds_bundled_libraries(self):
        with tempfile.TemporaryDirectory() as tmp:
            runtime = Path(tmp).resolve()
            (runtime / "site-packages").mkdir()
            (runtime / "backend" / "hermes-agent").mkdir(parents=True)
            app = runtime / "backend" / "app"
            app.mkdir()
            shutil.copy(PERSONAL.parent / "app" / "packaged_env.py", app)
            self.assertEqual(self.run_probe(app), [str(runtime / "site-packages"), "packaged"])

    def test_helper_outside_the_bundle_is_untouched(self):
        lines = self.run_probe(PERSONAL.parent / "app")
        self.assertEqual(lines[1], "unset")
        self.assertNotIn("site-packages", lines[0])


if __name__ == "__main__":
    unittest.main()
