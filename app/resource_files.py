#!/usr/bin/env python3
"""The files a person is meant to edit. This is exception two from prompt 5:
SOUL.md, USER.md and MEMORY.md are written directly, with a backup taken first.
Nothing else under ~/.hermes is ever written here.
"""
import os
import re
import shutil
import tempfile
import time
from pathlib import Path

import resource_context as roster
import resource_context as store
from resource_context import get_nx_dir, get_data_dir

BACKUPS = get_data_dir() / "file-backups"

# A fixed list. Never .env, never state.db, never a cache.
EDITABLE = (
    ("SOUL.md", "soul", "Who it is", "The personality the agent reads every turn.", True),
    ("config.yaml", "config", "How it is configured",
     "Model, tools and platform settings. A bad edit can stop the agent loading.", True),
    ("memories/USER.md", "memory", "What it remembers about you",
     "Long term notes about the operator.", True),
    ("memories/MEMORY.md", "memory", "What it remembers",
     "Long term notes the agent keeps for itself.", True),
)
GROUPS = (("soul", "Who it is", "The personality the agent reads every turn."),
          ("config", "How it is configured", "Model, tools and platform settings."),
          ("memory", "What it remembers", "Long term notes, kept between sessions."),
          ("skills", "Skills it was given",
           "Only the ones you added. Stock skills are left out."))


def _profile_root(profile):
    return roster._home(profile)


def _resolve(profile, rel):
    # Reject anything with .. in it BEFORE resolving.
    rel = str(rel or "")
    if ".." in rel.replace("\\", "/").split("/") or rel.startswith("/"):
        raise ValueError("that path is not allowed")
    root = _profile_root(profile).resolve()
    target = (root / rel).resolve()
    if not str(target).startswith(str(root) + os.sep):
        raise ValueError("that path is not inside the profile")
    return target


def _directory_entries(path):
    try:
        with os.scandir(path) as entries:
            return list(entries)
    except (FileNotFoundError, NotADirectoryError):
        return []


def _files_under(root):
    """Retain DirEntry metadata instead of restatting every Azure Files path."""
    pending = [root]
    while pending:
        for entry in _directory_entries(pending.pop()):
            try:
                if entry.is_dir(follow_symlinks=False):
                    pending.append(entry.path)
                elif entry.is_file():
                    yield entry
            except FileNotFoundError:
                continue  # A concurrent edit removed this entry.


def _custom_skills(profile):
    """A stock profile ships dozens of skills and hundreds of files, so listing
    "anything under skills" is a wall nobody can read. Stock ones are named in
    skills/.bundled_manifest; compare DIRECTORY NAMES AT DEPTH TWO."""
    root = _profile_root(profile) / "skills"
    manifest = root / ".bundled_manifest"
    if not root.is_dir():
        return [], 0
    stock = set()
    try:
        for line in manifest.read_text(encoding="utf-8", errors="replace").splitlines():
            if ":" in line:
                stock.add(line.split(":", 1)[0].strip())
    except Exception:
        pass
    mine, skipped = [], 0
    for cat in sorted(_directory_entries(root), key=lambda entry: entry.name):
        if not cat.is_dir(follow_symlinks=False) or cat.name.startswith("."):
            continue
        for skill in sorted(_directory_entries(cat.path), key=lambda entry: entry.name):
            if not skill.is_dir(follow_symlinks=False) or skill.name.startswith("."):
                continue
            if skill.name in stock:
                skipped += 1
                continue
            try:
                size = sum(entry.stat().st_size for entry in _files_under(skill.path))
                mtime = skill.stat().st_mtime
            except FileNotFoundError:
                continue
            mine.append({"name": "%s/%s" % (cat.name, skill.name),
                         "path": "skills/%s/%s" % (cat.name, skill.name),
                         "size": size,
                         "mtime": mtime, "kind": "skill",
                         "note": "A skill you added.", "sensitive": False})
    return mine, skipped


def tree():
    agents = []
    total_backups = sum(1 for _ in _files_under(BACKUPS))
    for a in roster.roster()["agents"]:
        root = _profile_root(a["profile"])
        groups = {gid: {"id": gid, "label": label, "note": note, "files": []}
                  for gid, label, note in GROUPS}
        count = 0
        for rel, gid, _label, note, sensitive in EDITABLE:
            p = root / rel
            if not p.is_file():
                continue
            st = p.stat()
            groups[gid]["files"].append(
                {"name": rel.split("/")[-1], "path": rel, "size": st.st_size,
                 "mtime": st.st_mtime, "kind": rel.split(".")[-1],
                 "note": note, "sensitive": sensitive})
            count += 1
        mine, skipped = _custom_skills(a["profile"])
        groups["skills"]["files"] = mine
        groups["skills"]["note"] = ("Only the ones you added. %d stock skills left out."
                                    % skipped)
        count += len(mine)
        agents.append({"code": a["code"], "short": a["short"], "name": a["name"],
                       "role": a["role"], "profile": a["profile"], "home": str(root),
                       # the rail prints count directly, so without it the rail
                       # reads "<Name> undefined"
                       "count": count, "custom": len(mine),
                       "groups": [groups[g[0]] for g in GROUPS]})
    return {"backups_total": total_backups, "backups_dir": str(BACKUPS),
            "agents": agents}


def _meta_for(rel):
    for r, _gid, _label, note, sensitive in EDITABLE:
        if r == rel:
            return {"kind": rel.split(".")[-1], "note": note, "sensitive": sensitive}
    return {"kind": "file", "note": "", "sensitive": False}


def backup_copy(path):
    """Keep a copy of path in the saved-versions folder Agent setup lists. For files changed by
    another writer (the Telegram route update writes config.yaml through Hermes), so that change
    can be restored from Versions like any edit made in the editor."""
    path = Path(path)
    if not path.exists():
        return None
    try:
        rel = path.relative_to(Path(os.environ.get("HERMES_HOME") or (Path.home() / ".hermes")))
    except ValueError:
        rel = Path(path.name)
    dest = BACKUPS / (str(rel) + "." + time.strftime("%Y%m%d-%H%M%S") + "-" + str(time.time_ns()))
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, dest)
    return dest


def write_with_backup(path, text):
    """Copy the previous version aside first. Used here and by prompt 22's
    team sync, which must not be a second, unbacked write path."""
    path = Path(path)
    backup_copy(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent, delete=False) as stream:
            tmp = Path(stream.name)
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        if path.exists(): tmp.chmod(path.stat().st_mode & 0o777)
        os.replace(tmp, path)
    finally:
        if tmp is not None: tmp.unlink(missing_ok=True)
    return path


def register(route, ApiError):
    BACKUPS.mkdir(parents=True, exist_ok=True)

    def _agent(code):
        # The page sends the profile key. Specialist codes (S-01, S-02...) are numbered in
        # alphabetical order and shift when a profile is added, so a code alone could point a
        # save at a different agent than the one that was opened. Codes still work.
        agents = roster.roster()["agents"]
        rec = (next((a for a in agents if a["profile"] == code), None)
               or next((a for a in agents if a["code"] == code), None))
        if rec is None:
            raise ApiError(404, "no agent with code %s" % code)
        return rec

    def _allowed(rel):
        return any(rel == r for r, _g, _l, _n, _s in EDITABLE) or rel.startswith("skills/")

    @route("GET", "/api/files/tree")
    def get_tree(req, query, body):
        return tree()

    @route("GET", "/api/files/read")
    def read_file(req, query, body):
        rec = _agent(query.get("agent") or "")
        rel = query.get("path") or ""
        if not _allowed(rel):
            raise ApiError(400, "that file is not on the editable list")
        try:
            p = _resolve(rec["profile"], rel)
        except ValueError as e:
            raise ApiError(400, str(e))
        if not p.is_file():
            raise ApiError(404, "no such file")
        meta = _meta_for(rel)
        return {"agent": rec["code"], "path": rel,
                "text": p.read_text(encoding="utf-8", errors="replace"),
                "mtime": p.stat().st_mtime, **meta}

    @route("POST", "/api/files/write")
    def write_file(req, query, body):
        _b = body or {}
        if str(_b.get("path") or "").endswith((".yaml", ".yml")):
            _t = str(_b.get("text") or "")
            # no YAML parser here (stdlib only), so the checks a broken file fails first: empty,
            # tabs for indentation, or not one key: line in it
            def _unclosed(line):
                # only a value that OPENS with a quote must close with one: "the owner's assistant" is fine
                v = line.split(":", 1)[1].strip() if ":" in line else line.strip()
                v = v.split(" #", 1)[0].rstrip()
                return (v.startswith('"') and (len(v) < 2 or not v.endswith('"'))) or (v.startswith("'") and (len(v) < 2 or not v.endswith("'")))
            _bad = (not _t.strip() or "\t" in _t or not re.search(r"(?m)^[A-Za-z_][\w.-]*\s*:", _t)
                    or any(_unclosed(l) for l in _t.splitlines() if l.strip() and not l.lstrip().startswith("#")))
            if _bad:
                raise ApiError(400, "that does not look like YAML (empty, tabs, no key: line or an unclosed quote): the agent would not load it, so it was not saved")
        b = body or {}
        rec = _agent(str(b.get("agent") or ""))
        rel = str(b.get("path") or "")
        if not _allowed(rel):
            raise ApiError(400, "that file is not on the editable list")
        try:
            p = _resolve(rec["profile"], rel)
        except ValueError as e:
            raise ApiError(400, str(e))
        if "text" not in b:
            raise ApiError(400, "no text to write")
        on_disk = p.stat().st_mtime if p.exists() else None
        sent = b.get("mtime")
        if on_disk is not None and sent is None:
            # Opened while it did not exist (memory files start that way), created since by the
            # agent itself: writing now would wipe what it wrote.
            raise ApiError(409, "that file was created on disk after you opened it. "
                                "Reload it and try again.")
        if on_disk is not None and sent is not None and abs(float(sent) - on_disk) > 0.001:
            # Two people editing a SOUL is rare; losing the other one's work
            # silently is unforgivable.
            raise ApiError(409, "that file changed on disk after you opened it "
                                "(now %.3f, you had %.3f). Reload it and try again."
                           % (on_disk, float(sent)))
        write_with_backup(p, str(b["text"]))
        if rel != "SOUL.md":
            # A saved memory should also start the agent on a clean session.
            soul = _resolve(rec["profile"], "SOUL.md")
            if soul.exists():
                os.utime(soul, None)
        store.audit("operator", "files.write", {"agent": rec["code"], "path": rel})
        return {"agent": rec["code"], "path": rel, "mtime": p.stat().st_mtime}

    @route("GET", "/api/files/backups")
    def backups(req, query, body):
        rec = _agent(query.get("agent") or "")
        rel = query.get("path") or ""
        base = BACKUPS / rec["profile"] if rec["profile"] == "default" else BACKUPS
        found = []
        for f in sorted(BACKUPS.rglob("*")):
            if f.is_file() and f.name.startswith(Path(rel).name + "."):
                mine = ("/profiles/%s/" % rec["profile"]) in str(f) if rec["profile"] != "default" else "/profiles/" not in str(f)
                if mine:
                    found.append({"path": str(f), "size": f.stat().st_size,
                                  "at": f.stat().st_mtime})
        found.sort(key=lambda d: d["at"], reverse=True)
        return {"agent": rec["code"], "path": rel, "backups": found}

    @route("GET", "/api/files/backup")
    def read_backup(req, query, body):
        """Read ONE saved version, so it can be compared or restored. Read-only: restoring goes
        through /api/files/write, which backs up the current file first like any other save."""
        rec = _agent(query.get("agent") or "")
        rel = query.get("path") or ""
        if not _allowed(rel):
            raise ApiError(400, "that file is not on the editable list")
        root = BACKUPS.resolve()
        try:
            f = Path(query.get("backup") or "").resolve()
        except (OSError, ValueError):
            raise ApiError(400, "bad backup path")
        if not str(f).startswith(str(root) + os.sep) or not f.is_file():
            raise ApiError(404, "no such saved version")
        # Same ownership rule as the list above: this file's name, this agent's profile.
        mine = ("/profiles/%s/" % rec["profile"]) in str(f) if rec["profile"] != "default" else "/profiles/" not in str(f)
        if not (mine and f.name.startswith(Path(rel).name + ".")):
            raise ApiError(404, "that saved version is not for this file")
        return {"agent": rec["code"], "path": rel, "backup": str(f), "at": f.stat().st_mtime,
                "text": f.read_text(encoding="utf-8", errors="replace")}
