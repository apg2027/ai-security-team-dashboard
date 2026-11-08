import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import crew_archive  # noqa: E402


class CrewArchiveTest(unittest.TestCase):
    def test_archive_and_restore_profile_for_thirty_days(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            home = root / "hermes"
            profile = home / "profiles" / "research"
            profile.mkdir(parents=True)
            (profile / "SOUL.md").write_text("Your name is Research.")
            (profile / "config.yaml").write_text("model: test\n")
            (profile / "auth.json").write_text("secret")
            record = crew_archive.archive_profile(
                home, "research", "Research", "J-02", now=1000,
            )
            self.assertEqual(record["purge_at"] - record["archived_at"], 30 * 86400)
            self.assertFalse(profile.exists())
            self.assertEqual(crew_archive.list_archives(home, now=1001)[0]["id"], record["id"])

            restored = crew_archive.restore_profile(home, record["id"], now=1001)
            self.assertEqual(restored["profile"], "research")
            self.assertEqual((profile / "SOUL.md").read_text(), "Your name is Research.")
            self.assertFalse((profile / "auth.json").exists())
            self.assertEqual(crew_archive.list_archives(home, now=1002), [])

    def test_expired_archive_is_purged_and_cannot_be_restored(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "hermes"
            home.mkdir()
            profile = home / "profiles" / "specialist"
            profile.mkdir(parents=True)
            (profile / "SOUL.md").write_text("Your name is Specialist.")
            record = crew_archive.archive_profile(home, "specialist", "Specialist", "S-01", now=0)
            with self.assertRaisesRegex(ValueError, "expired"):
                crew_archive.restore_profile(home, record["id"], now=30 * 86400)
            self.assertEqual(crew_archive.list_archives(home, now=30 * 86400), [])

    def test_keeps_archive_if_profile_delete_reports_error_after_removing_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "hermes"
            profile = home / "profiles" / "specialist"
            profile.mkdir(parents=True)
            (profile / "SOUL.md").write_text("Your name is Specialist.")

            def delete_then_error(key):
                import shutil
                shutil.rmtree(home / "profiles" / key)
                raise RuntimeError("identity cleanup failed")

            with self.assertRaisesRegex(RuntimeError, "identity cleanup"):
                crew_archive.archive_profile(
                    home, "specialist", "Specialist", "S-01", delete_profile=delete_then_error,
                )
            self.assertEqual(len(crew_archive.list_archives(home)), 1)


if __name__ == "__main__":
    unittest.main()
