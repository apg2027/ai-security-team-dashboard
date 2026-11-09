#!/usr/bin/env python3
"""Exercises backup, validated restore, rollback, crash recovery, and diagnostics on SCRATCH fixtures.

Every run uses fresh folders under the directory given on the command line, and every CLI call passes
--support to a scratch folder. The real Application Support data and the legacy Hermes home are never used.

Usage: verify_maintenance.py <binary> <scratch-dir>
"""
import hashlib
import json
import os
import shutil
import sqlite3
import stat
import subprocess
import sys
import time
from pathlib import Path

BIN = Path(sys.argv[1]).resolve()
W = Path(sys.argv[2]).resolve()
RESULTS = []


def check(name, ok, detail=""):
    RESULTS.append((name, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f"  [{detail}]" if detail else ""), flush=True)


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def tree_hashes(root):
    """Hashes of the DATA areas only. The maintenance folder (journal, rollback points) is bookkeeping and is
    expected to change during an operation, so it is excluded from the data comparisons."""
    root = Path(root)
    out = {}
    if not root.exists():
        return None
    for area in ("hermes", "data"):
        base = root / area
        if not base.exists():
            continue
        for p in sorted(base.rglob("*")):
            if p.is_file():
                out[f"{area}/{p.relative_to(base)}"] = sha(p)
    return out


def run(args, expect_ok=None):
    proc = subprocess.run([str(BIN)] + args, capture_output=True, text=True, timeout=600)
    result = None
    text = proc.stdout.strip()
    if text.startswith("{"):
        try:
            result = json.loads(text)
        except json.JSONDecodeError:
            result = None
    return proc.returncode, result, proc.stdout + proc.stderr


def rows(db, table):
    con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        return con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
    finally:
        con.close()


def make_fixture(support):
    hermes = support / "hermes"
    data = support / "data"
    hermes.mkdir(parents=True)
    data.mkdir(parents=True)
    con = sqlite3.connect(hermes / "state.db")
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("CREATE TABLE sessions (id INTEGER PRIMARY KEY, title TEXT)")
    con.execute("CREATE TABLE messages (id INTEGER PRIMARY KEY, body TEXT)")
    con.executemany("INSERT INTO sessions (title) VALUES (?)", [("first",), ("second",)])
    con.executemany("INSERT INTO messages (body) VALUES (?)",
                    [("CHAT-CONTENT-MARKER one",), ("two",), ("three",), ("four",)])
    con.commit()
    # Leave the WAL uncheckpointed: the backup must still capture committed content.
    return con, hermes, data


def main():
    if not BIN.exists():
        print(f"binary not found: {BIN}")
        return 2
    W.mkdir(parents=True, exist_ok=True)
    support = W / "support"
    con, hermes, data = make_fixture(support)
    (hermes / ".env").write_text("ELEVENLABS_API_KEY=FAKESECRET0123456789ABCDEF\n")
    os.chmod(hermes / ".env", 0o644)
    (hermes / "config.yaml").write_text("model: fixture\n")
    os.chmod(hermes / "config.yaml", 0o644)
    adb = sqlite3.connect(data / "agent-logs.db")
    adb.execute("CREATE TABLE events (id INTEGER PRIMARY KEY, what TEXT)")
    adb.executemany("INSERT INTO events (what) VALUES (?)", [("a",), ("b",), ("c",)])
    adb.commit()
    adb.close()
    (data / ".jmc-token").write_text("FAKETOKEN-abcdefghijklmnopqrstuvwxyz0123456789\n")
    os.chmod(data / ".jmc-token", 0o600)

    # The legacy home is a canary: no command here is given its path, and its hashes must not change.
    legacy = W / "legacy-canary" / "hermes"
    legacy.mkdir(parents=True)
    (legacy / "state.db").write_bytes(b"LEGACY-CANARY")
    legacy_before = tree_hashes(legacy)

    dest = W / "backups"
    # 1. Backup a live fixture (with committed WAL content).
    code, res, out = run(["--backup-data", "--support", str(support), "--dest", str(dest)])
    backup = Path(res["path"]) if res and res.get("ok") else None
    check("backup succeeds", code == 0 and backup is not None, out[-200:] if backup is None else "")
    if backup is None:
        con.close()
        return finish()
    manifest = json.loads((backup / "MANIFEST.json").read_text())
    check("backup manifest lists all 5 fixture files", len(manifest["entries"]) == 5,
          str(len(manifest["entries"])))
    check("backup database has committed WAL rows", rows(backup / "hermes" / "state.db", "messages") == 4)
    check("backup has no WAL/SHM sidecars",
          not any(p.name.endswith(("-wal", "-shm")) for p in backup.rglob("*")))
    check("backup credentials are owner-only",
          stat.S_IMODE(os.stat(backup / "hermes" / ".env").st_mode) == 0o600)
    check("backup folder is not world-readable",
          stat.S_IMODE(os.stat(backup).st_mode) & 0o077 == 0 or stat.S_IMODE(os.stat(backup).st_mode) & 0o005 == 0)
    check("no partial folder left behind", not any(p.name.startswith(".partial-") for p in dest.iterdir()))

    # 2. Diagnostics are redacted and contain no chat text, credentials, or home paths.
    diag = W / "diagnostics.json"
    code, res, out = run(["--diagnostics", "--support", str(support), "--out", str(diag)])
    text = diag.read_text() if diag.exists() else ""
    check("diagnostics written", code == 0 and diag.exists(), out[-200:])
    check("diagnostics omit the credential value", "FAKESECRET" not in text)
    check("diagnostics omit the token value", "FAKETOKEN" not in text)
    check("diagnostics omit chat content", "CHAT-CONTENT-MARKER" not in text)
    check("diagnostics omit the home folder path", "/Users/developer" not in text)
    check("diagnostics report key presence only", '"elevenLabsKeyInKeychain"' in text)
    check("diagnostics file is owner-only", stat.S_IMODE(os.stat(diag).st_mode) == 0o600)

    # 3. Refuse to restore while the app holds its instance lock.
    import fcntl
    holder = subprocess.Popen([sys.executable, "-c",
                               "import fcntl,sys,time,os\n"
                               "fd=os.open(sys.argv[1], os.O_CREAT|os.O_RDWR,0o600)\n"
                               "fcntl.flock(fd, fcntl.LOCK_EX)\n"
                               "print('locked', flush=True)\n"
                               "time.sleep(120)\n", str(support / "instance.lock")],
                              stdout=subprocess.PIPE, text=True)
    holder.stdout.readline()
    code, res, out = run(["--restore-data", "--support", str(support), "--from", str(backup)])
    check("restore refused while the app is running", code != 0 and "app is running" in out, out[-160:])
    holder.kill()
    holder.wait()
    time.sleep(0.2)

    # 4. Mutate live data, then restore the backup. Previous data is kept as a rollback point.
    con.execute("INSERT INTO sessions (title) VALUES ('after-backup')")
    con.commit()
    con.close()
    check("live data changed before restore", rows(hermes / "state.db", "sessions") == 3)
    code, res, out = run(["--restore-data", "--support", str(support), "--from", str(backup)])
    check("restore succeeds", code == 0 and res and res.get("ok"), out[-200:])
    check("restored sessions match the backup", rows(hermes / "state.db", "sessions") == 2)
    check("restored messages match the backup", rows(hermes / "state.db", "messages") == 4)
    check("restored credential file keeps owner-only mode",
          stat.S_IMODE(os.stat(hermes / ".env").st_mode) == 0o600)
    check("rollback point reported", bool(res and res.get("rollbackPoint")))
    check("no journal is left mid-change",
          json.loads((support / "maintenance" / "restore-journal.json").read_text())["phase"] == "committed")

    # 5. Rejected archives change nothing. Record the live state first.
    live_before = tree_hashes(support)

    def tamper(name, mutate):
        bad = W / "bad" / name
        shutil.copytree(backup, bad)
        mutate(bad)
        c, r, o = run(["--restore-data", "--support", str(support), "--from", str(bad)])
        return c, r, o

    def flip_checksum(bad):
        # Same length as the original token, so only the checksum can catch it.
        p = bad / "data" / ".jmc-token"
        original = p.read_bytes()
        p.write_bytes(bytes((b ^ 0x01) if b not in (10,) else b for b in original))

    def traversal(bad):
        m = json.loads((bad / "MANIFEST.json").read_text())
        m["entries"].append({**m["entries"][0], "path": "../escape.txt"})
        (bad / "MANIFEST.json").write_text(json.dumps(m))

    def extra_file(bad):
        (bad / "hermes" / "extra.txt").write_text("unlisted")

    def wrong_rows(bad):
        m = json.loads((bad / "MANIFEST.json").read_text())
        for e in m["entries"]:
            if e.get("tableRows") and "sessions" in e["tableRows"]:
                e["tableRows"]["sessions"] = 99
        (bad / "MANIFEST.json").write_text(json.dumps(m))

    c, r, o = tamper("checksum", flip_checksum)
    check("archive with a changed file is rejected", c != 0 and "checksum" in o, o[-160:])
    c, r, o = tamper("traversal", traversal)
    check("archive with a path that escapes its area is rejected", c != 0 and "unsafe path" in o, o[-160:])
    c, r, o = tamper("extra", extra_file)
    check("archive with an unlisted file is rejected", c != 0 and "unexpected file" in o, o[-160:])
    c, r, o = tamper("rows", wrong_rows)
    check("archive whose row counts disagree is rejected", c != 0 and "row counts" in o, o[-160:])
    check("live data unchanged after every rejection", tree_hashes(support) == live_before)

    # 6. Injected failure during activation: the previous data is put back.
    before_fail = tree_hashes(support)
    c, r, o = run(["--restore-data", "--support", str(support), "--from", str(backup), "--fail-at", "after-swap"])
    check("failed activation reports an error", c != 0 and "put back" in o, o[-160:])
    check("failed activation leaves live data exactly as it was", tree_hashes(support) == before_fail)

    # 7. Crash in the middle of activation, then recovery on the next start.
    c, r, o = run(["--restore-data", "--support", str(support), "--from", str(backup), "--fail-at", "crash-after-swap"])
    check("crash during activation exits abnormally", c == 9, f"exit={c}")
    check("crash left the journal mid-change",
          json.loads((support / "maintenance" / "restore-journal.json").read_text())["phase"] == "swapping")
    c, r, o = run(["--recover-data", "--support", str(support)])
    check("recovery succeeds", c == 0 and r and r.get("ok"), o[-160:])
    check("recovery restores the exact pre-crash data", tree_hashes(support) == before_fail)
    check("recovery keeps the journal idempotent",
          run(["--recover-data", "--support", str(support)])[0] == 0)

    # 8. Rollback: the restore is undone, and the undo can itself be undone.
    c, r, o = run(["--rollback-data", "--support", str(support)])
    check("rollback succeeds", c == 0 and r and r.get("ok"), o[-160:])
    check("rollback brings back the data from before the restore", rows(hermes / "state.db", "sessions") == 3)
    c, r, o = run(["--rollback-data", "--support", str(support)])
    check("a second rollback undoes the first", c == 0 and rows(hermes / "state.db", "sessions") == 2)

    check("legacy canary is untouched", tree_hashes(legacy) == legacy_before)
    return finish()


def finish():
    failed = [r for r in RESULTS if not r[1]]
    print(f"\n{len(RESULTS) - len(failed)} passed, {len(failed)} failed")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
