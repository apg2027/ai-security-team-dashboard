#!/usr/bin/env python3
"""Wire the SCYLAX Telegram lanes — the tutorial's cards 7c/7d, automated.

Run with the Hermes venv python (has pyyaml). Args:
  wire_telegram.py <hermes_home> <plugins_src> <group_id> <dev_tid> <research_tid> <assistant_tid>

By the time this runs, the topics already exist: the bot created DEV / RESEARCH /
ASSISTANT itself (the installer drove the Bot API with the bot's own token), so every
thread id here was captured from the createForumTopic response — the buyer never
typed a number.

What it does:
  - writes the telegram_topic_profiles plugin (verbatim from the tutorial) into
    <hermes_home>/plugins/, with topics.json mapping the three captured ids
  - the SCYLAX topic is DELIBERATELY absent from topics.json. Anything not listed
    falls through to the default profile — which is SCYLAX. That holds whether his
    channel is the group's General topic (no thread id, or id 1) or a topic the
    buyer made and named SCYLAX (a real thread id, simply not in the table).
    Design, not luck — and it is why we never need to know which one they used.
  - merges config.yaml: group authorised, plugin enabled, multiplex_profiles on
  - clears stale group sessions so the first answer comes from the SCYLAX
    identity, not a session pinned to stock Hermes

Prints a line per action; exits non-zero on a hard error.
"""
import datetime
import json
import os
import shutil
import sys

try:
    import yaml
except Exception:
    print("ERROR: pyyaml not available — run me with the Hermes venv python")
    sys.exit(2)

if len(sys.argv) < 7:
    print("ERROR: usage: wire_telegram.py <hermes_home> <plugins_src> <group_id> "
          "<dev_tid> <research_tid> <assistant_tid>")
    sys.exit(2)
HOME, PSRC, GROUP, TID_DEV, TID_RES, TID_ASST = sys.argv[1:7]
# optional 7th: SCYLAX's own topic id, so the dashboard can mirror its turns to the right channel
TID_JARVIS = sys.argv[7] if len(sys.argv) > 7 else ""
STAMP = os.environ.get("STAMP", datetime.datetime.now().strftime("%Y%m%d-%H%M%S"))


def write_plugin():
    dst = os.path.join(HOME, "plugins", "telegram_topic_profiles")
    os.makedirs(dst, exist_ok=True)
    shutil.copy(os.path.join(PSRC, "telegram_topic_profiles", "plugin.yaml"),
                os.path.join(dst, "plugin.yaml"))
    shutil.copy(os.path.join(PSRC, "telegram_topic_profiles", "__init__.py"),
                os.path.join(dst, "__init__.py"))
    topics = {"chat_id": str(GROUP),
              "topics": {str(TID_DEV): "dev",
                         str(TID_RES): "research",
                         str(TID_ASST): "assistant"}}
    # SCYLAX's own thread, kept OUTSIDE `topics` on purpose: the router reads `topics` as profile
    # mappings and sends anything unlisted to the default agent, so listing SCYLAX there would
    # hijack its own channel. The dashboard reads this key to mirror SCYLAX turns to the right
    # place; nothing else uses it, and an absent value simply means General.
    if TID_JARVIS and str(TID_JARVIS) != "1":
        topics["default_thread"] = str(TID_JARVIS)
    tmp = os.path.join(dst, "topics.json.tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(topics, fh, indent=2)
    os.replace(tmp, os.path.join(dst, "topics.json"))
    print(f"  plugin → {dst}  (dev={TID_DEV} research={TID_RES} assistant={TID_ASST}; SCYLAX absent by design)")


def _dict(parent, key):
    """parent[key] as a dict, coercing None/scalars — `plugins:` with commented-out
    children loads as None and would blow up .setdefault."""
    v = parent.get(key)
    if not isinstance(v, dict):
        v = {}
        parent[key] = v
    return v


def merge_config(path):
    if os.path.exists(path):
        shutil.copy(path, f"{path}.bak.jmc.{STAMP}")
        try:
            d = os.path.dirname(path) or "."
            base = os.path.basename(path) + ".bak.jmc."
            olds = sorted((f for f in os.listdir(d) if f.startswith(base)),
                          key=lambda f: os.path.getmtime(os.path.join(d, f)), reverse=True)
            for f in olds[3:]:
                os.remove(os.path.join(d, f))
        except Exception:
            pass
        cfg = yaml.safe_load(open(path)) or {}
    else:
        cfg = {}
    if not isinstance(cfg, dict):
        cfg = {}
    plugins = _dict(cfg, "plugins")
    en = plugins.get("enabled")
    if not isinstance(en, list):
        en = []
    if "telegram_topic_profiles" not in en:
        en.append("telegram_topic_profiles")
    plugins["enabled"] = en
    # the switch that makes a routed profile RUN as that profile
    cfg["multiplex_profiles"] = True
    tg = _dict(_dict(cfg, "platforms"), "telegram")
    # require_mention is PLATFORM-wide: only relax it when the buyer has not set it.
    if "require_mention" not in tg:
        tg["require_mention"] = False
    ga = tg.get("group_allowed_chats")
    if not isinstance(ga, list):
        ga = []
    if str(GROUP) not in [str(x) for x in ga]:
        ga.append(str(GROUP))
    tg["group_allowed_chats"] = ga
    # tmp+replace so a failure mid-write can never truncate a live config;
    # allow_unicode so personas keep their emoji instead of \U escapes.
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        yaml.safe_dump(cfg, fh, default_flow_style=False, sort_keys=False, allow_unicode=True)
    os.replace(tmp, path)
    print(f"  merged config → {path}  (plugin enabled, multiplex on, group {GROUP} allowed)")


def refresh_group_sessions():
    """Hermes bakes the system prompt into a session at CREATION and keeps it forever.
    The buyer already posted in the group (to copy the message link), so that session
    predates the SCYLAX SOUL — clear group sessions and the next message rebuilds the
    prompt from the identity we just installed. DMs and files untouched."""
    import sqlite3
    db = os.path.join(HOME, "state.db")
    if os.path.exists(db):
        try:
            c = sqlite3.connect(db)
            c.execute("DELETE FROM messages WHERE session_id IN "
                      "(SELECT id FROM sessions WHERE chat_id LIKE '-100%')")
            c.execute("DELETE FROM sessions WHERE chat_id LIKE '-100%'")
            c.commit()
            c.close()
            print("  cleared stale group sessions (first answer uses the SCYLAX identity)")
        except Exception as e:
            print(f"  (session refresh skipped: {type(e).__name__})")
    sj = os.path.join(HOME, "sessions", "sessions.json")
    if os.path.exists(sj):
        try:
            d = json.load(open(sj))
            for k in [k for k in d if "-100" in k]:
                d.pop(k, None)
            json.dump(d, open(sj, "w"), indent=2)
        except Exception:
            pass


def main():
    for tid, name in ((TID_DEV, "dev"), (TID_RES, "research"), (TID_ASST, "assistant")):
        if not str(tid).isdigit():
            print(f"ERROR: thread id for {name} is not a number: {tid!r}")
            sys.exit(1)
    if len({str(TID_DEV), str(TID_RES), str(TID_ASST)}) != 3:
        print("ERROR: two topics resolved to the SAME thread id — refusing to mis-route")
        sys.exit(1)
    write_plugin()
    merge_config(os.path.join(HOME, "config.yaml"))
    refresh_group_sessions()
    print("OK: lanes wired (DEV / RESEARCH / ASSISTANT routed; SCYLAX keeps General)")


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:
        print(f"ERROR: {type(e).__name__}: {e}")
        sys.exit(1)
