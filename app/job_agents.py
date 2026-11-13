"""Brings Alfred's job specialists into this dashboard and gives them the Jobs Manager tools.

Runs at every packaged start and changes only what is missing. An existing profile is never overwritten, and an
agent the owner deletes stays deleted, because a created agent is remembered in job-agents.json.
"""
import hashlib
import json
import sys
from pathlib import Path

import yaml

import connections as c

ASSETS = Path(__file__).with_name("job_agent_assets")
SERVER_NAME = "scylax-jobs"
RUNTIME = Path(__file__).with_name("jobs_runtime.py")
# A new profile is cloned from the default one, and these servers would act under the default agent's grants.
INHERITED_SERVERS = ("scylax-connections", "scylax-wingman")
COORDINATOR_SKILL = "jobs-manager"
# Text this app shipped earlier. A copy still matching gets the current text; a copy the owner edited is left alone.
RETIRED_SKILLS = {
    "job-scout-job-reader": ("f424a26f69c32c631cb037794b1446b845d25d63a9075fe9bbc88fc453401143",
                             "6aea5c817b43d7275d6ce4fa2fbb7f52cdccc4118d87130af591658c0daeb34a"),
    # The texts that named the coordinator Scylax, before the default agent became Atlas, and the ones that said
    # every change waits for the owner's approval.
    "jobs-manager": ("61adcc31a126f744b9c3df8cf0c041310a6d324d4529aba3b4d5a2b6ceb47767",
                     "b028ef3856b01ef193af9cd5020617f3315d7a23e8fa3c38b66f56f36c784b46"),
    "job-scout-headhunter": ("2808d628dbae3006cd0b7cd80f676ec4d09ed3b99e62a86971c44165f383a8a9",),
    "job-scout-cv-tailor": ("7de46fb9b7f103571440971816daf56a4f6f821cd37d41d2b74d2cf80544c4de",),
}


def _home(hermes_home, profile):
    return Path(hermes_home) if profile == "default" else Path(hermes_home) / "profiles" / profile


def _edit_servers(home, change):
    """Applies change(servers) to one agent's config, and writes only if that altered something."""
    path = home / "config.yaml"
    if not path.is_file() or path.is_symlink():
        return False
    with c.LOCK:
        config = yaml.safe_load(path.read_text()) or {}
        servers = config.get("mcp_servers") or {}
        if not isinstance(config, dict) or not isinstance(servers, dict):
            return False
        before = json.dumps(servers, sort_keys=True)
        change(servers)
        if json.dumps(servers, sort_keys=True) == before:
            return False
        config["mcp_servers"] = servers
        c.write_with_backup(path, yaml.safe_dump(config, sort_keys=False, allow_unicode=True))
    return True


def _give_tools(home, profile):
    entry = {"command": sys.executable, "args": [str(RUNTIME), profile]}
    return _edit_servers(home, lambda servers: servers.__setitem__(SERVER_NAME, entry))


def _drop_inherited(servers):
    for name in INHERITED_SERVERS:
        servers.pop(name, None)


def _install_skill(home, name):
    source = ASSETS / "skills" / name / "SKILL.md"
    target = home / "skills" / "jobs" / name / "SKILL.md"
    if home.is_symlink() or target.exists():
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    c.write_with_backup(target, source.read_text(encoding="utf-8"))


def _refresh_skill(home, name):
    source = ASSETS / "skills" / name / "SKILL.md"
    target = home / "skills" / "jobs" / name / "SKILL.md"
    if home.is_symlink() or target.is_symlink() or not target.is_file():
        return
    if hashlib.sha256(target.read_bytes()).hexdigest() in RETIRED_SKILLS.get(name, ()):
        c.write_with_backup(target, source.read_text(encoding="utf-8"))


def ensure(hermes_home, data_dir, create):
    """create(key, description, soul) makes a Hermes profile. Returns the agents created by this call."""
    marker = Path(data_dir) / "job-agents.json"
    try:
        known = set(json.loads(marker.read_text()).get("created", []))
    except (OSError, ValueError):
        known = set()
    roles = json.loads((ASSETS / "roles.json").read_text(encoding="utf-8"))
    created = []
    for role in roles:
        key, home = role["id"], _home(hermes_home, role["id"])
        if key in known:
            continue
        if not home.exists():
            create(key, role["description"], role["soul"])
            _edit_servers(home, _drop_inherited)
            created.append(key)
        for skill in role["skills"]:
            _install_skill(home, skill)
        known.add(key)
        marker.write_text(json.dumps({"created": sorted(known)}, indent=2))
    for role in roles:
        for skill in role["skills"]:
            _refresh_skill(_home(hermes_home, role["id"]), skill)
    default_home = _home(hermes_home, "default")
    _install_skill(default_home, COORDINATOR_SKILL)
    for profile in ("default", *(role["id"] for role in roles)):
        home = _home(hermes_home, profile)
        if home.is_dir():
            _give_tools(home, profile)
    return created
