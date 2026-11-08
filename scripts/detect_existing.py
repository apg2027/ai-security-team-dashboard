#!/usr/bin/env python3
"""Look at the box and report whether a SCYLAX setup is already here.

Exit 0  -> genuinely fresh, install proceeds silently.
Exit 1  -> something exists; a human-readable summary was printed and the installer
           asks for an explicit second yes before continuing.

Never modifies anything. On any internal error it exits 0 on purpose: a detection bug
must never block a legitimate install - the never-clobber logic still protects content.

    detect_existing.py <hermes_home> <project_dir> <voice_dir>
"""
import os
import sys


def main():
    hermes, project, voice = sys.argv[1], sys.argv[2], sys.argv[3]
    found = []

    for key in ("dev", "research", "assistant"):
        d = os.path.join(hermes, "profiles", key)
        if os.path.isdir(d):
            found.append("Hermes profile '%s' exists" % key)

    if os.path.isfile(os.path.join(project, "server.py")):
        found.append("dashboard code at %s" % project)
    db = os.path.join(project, "agent-logs.db")
    if os.path.isfile(db) and os.path.getsize(db) > 0:
        found.append("an activity log with data (%d bytes) - it will be PRESERVED" % os.path.getsize(db))
    content = os.path.join(project, "content")
    if os.path.isdir(content):
        docs = sum(len(fs) for _, _, fs in os.walk(content))
        if docs:
            found.append("%d library document(s) - they will be PRESERVED" % docs)

    if os.path.isfile(os.path.join(voice, "kokoro-v1.0.onnx")):
        found.append("the local voice model at %s (reused, no re-download)" % voice)

    soul = os.path.join(hermes, "SOUL.md")
    if os.path.isfile(soul) and os.path.getsize(soul) > 0:
        try:
            body = open(soul, encoding="utf-8", errors="replace").read()
            if "jarvis-managed" not in body and "Nous Research" not in body:
                found.append("a customized default-agent SOUL.md - it will NOT be overwritten")
        except OSError:
            pass

    if not found:
        return 0
    print("   This machine already has parts of a setup:")
    for f in found:
        print("     - " + f)
    print("   Safe to continue: your data, keys and identities are preserved;")
    print("   only files the installer itself owns are refreshed.")
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
