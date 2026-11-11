"""Scylax adapter for Hermes Kanban boards, tasks, missions, and cron stores.

Supports full parity with Alfred:
- Multi-board management (create, rename, archive, list, switch)
- Tasks, swarm missions, and cron automation
- DAG dependency linking and unlinking
- File attachments (upload, download, remove)
- Execution worker log tailing
- Bulk multi-task operations
- Dynamic agent roster discovery
"""
from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Optional

PROFILE = {"default", "dev", "research", "assistant"}
IDENT = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
SLUG = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
NAMES = {"default": "Atlas", "dev": "Dev", "research": "Research", "assistant": "Assistant"}
ROOT_MARK = "Kanban Swarm v1 planning/root card"
STEP_MARK = re.compile(r"Swarm root / shared blackboard: `([A-Za-z0-9_-]{1,100})`")
GOAL_MARK = re.compile(r"^- Goal: (.+)$", re.M)


class WorkError(ValueError):
    pass


def _hermes_home() -> Path:
    return Path(os.environ.get("HERMES_HOME") or (Path.home() / ".hermes"))


def _boards_roots() -> list[Path]:
    """Where named boards live: Hermes keeps them in kanban/boards/<slug>/ (hermes_cli.kanban_db.boards_root);
    boards/<slug>/ is the older layout, still read if it is there. Only the old one was used, so a named board's
    database, worker logs and board list were never found and its cache never held."""
    home = _hermes_home()
    return [home / "kanban" / "boards", home / "boards"]


def _board_dir(board: str) -> Path:
    roots = _boards_roots()
    return next((root / board for root in roots if (root / board).is_dir()), roots[0] / board)


def _board_db_path(board: str = "default") -> Path:
    if not board or board == "default":
        return _hermes_home() / "kanban.db"
    return _board_dir(board) / "kanban.db"


def _db_conn(board: str = "default") -> Optional[sqlite3.Connection]:
    db_path = _board_db_path(board)
    if db_path.is_file():
        try:
            conn = sqlite3.connect(str(db_path), timeout=5.0)
            conn.row_factory = sqlite3.Row
            return conn
        except sqlite3.Error:
            return None
    return None


def _agents() -> list[dict[str, Any]]:
    try:
        import resource_context
        raw_agents = resource_context.roster().get("agents", [])
        if raw_agents:
            cleaned = []
            for a in raw_agents:
                entry = dict(a)
                for k, v in list(entry.items()):
                    if isinstance(v, Path):
                        entry[k] = str(v)
                cleaned.append(entry)
            return cleaned
    except Exception:
        pass
    return [{"profile": k, "name": NAMES.get(k, k)} for k in sorted(PROFILE)]


def _profiles() -> set[str]:
    agents = _agents()
    found = {a.get("profile") or a.get("key") for a in agents if a.get("profile") or a.get("key")}
    return found | {"default"}   # the roster is the truth: an archived agent cannot be given work


def _text(value: Any, label: str, limit: int = 2000) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit or "\x00" in value:
        raise WorkError(f"Invalid {label}")
    return value.strip()


def _ident(value: Any) -> str:
    ident = _text(value, "task ID", 100)
    if not IDENT.fullmatch(ident):
        raise WorkError("Invalid task ID")
    return ident


def _priority(value: Any) -> int:
    # The UI offers 0 (Low) to 3 (Urgent); bool is an int subclass, so reject it explicitly.
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise WorkError("Invalid priority")
    try:
        number = int(value)
    except ValueError:
        raise WorkError("Invalid priority") from None
    if not 0 <= number <= 3:
        raise WorkError("Priority must be between 0 and 3")
    return number


# Who the board records for actions taken from this app. Without it Hermes names the process's profile, which for
# the app is Atlas ("default"), so a note you wrote read as if Atlas had. Commands that start agents are left alone:
# Hermes also reads this name to pick a profile's secrets, and the dispatcher pins its own on workers.
OWNER_AUTHOR = "owner"
# A request can say it comes from the coding assistant working on the owner's behalf ({"by": "claude"}), so its notes
# read as Claude's, not as the owner's own words.
ACTORS = {"owner": OWNER_AUTHOR, "claude": "claude"}
_AGENT_STARTING = {"dispatch", "daemon", "specify", "decompose"}
_actor = threading.local()


def _run(binary: str, *args: str, board: str = "default", env: Optional[dict] = None) -> str:
    merged_env = os.environ.copy()
    if board and board != "default":
        merged_env["HERMES_KANBAN_BOARD"] = board
    if args[:1] == ("kanban",) and (len(args) < 2 or args[1] not in _AGENT_STARTING):
        merged_env["HERMES_PROFILE_NAME"] = getattr(_actor, "name", OWNER_AUTHOR)
    if env:
        merged_env.update(env)
    try:
        result = subprocess.run([binary, *args], capture_output=True, text=True, timeout=30, env=merged_env)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise WorkError(f"Hermes did not respond: {exc}") from exc
    if result.returncode:
        raise WorkError((result.stderr or result.stdout or "Hermes rejected the request").strip()[:400])
    return result.stdout


def _role(task: dict[str, Any]) -> str:
    skills = task.get("skills") or []
    title = task.get("title") or ""
    if "requesting-code-review" in skills or title == "Verify swarm outputs":
        return "check"
    if "humanizer" in skills or title == "Synthesize swarm outputs":
        return "summary"
    return "work"


def group_missions(tasks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Find Hermes swarm graphs (a mission) in a flat card list."""
    roots = {t["id"]: t for t in tasks if (t.get("body") or "").startswith(ROOT_MARK)}
    missions = {
        rid: {
            "id": rid,
            "created_at": r.get("created_at"),
            "goal": (r.get("body") or "").split("Goal:\n", 1)[-1].strip() or (r.get("title") or "")[7:],
            "steps": [],
        }
        for rid, r in roots.items()
    }
    for t in tasks:
        if t["id"] in roots:
            t["mission_id"], t["mission_role"] = t["id"], "root"
            continue
        m = STEP_MARK.search(t.get("body") or "")
        if not m:
            continue
        rid = m.group(1)
        if rid not in missions:
            goal = GOAL_MARK.search(t.get("body") or "")
            missions[rid] = {
                "id": rid,
                "created_at": t.get("created_at"),
                "goal": goal.group(1).strip() if goal else "",
                "steps": [],
            }
        t["mission_id"], t["mission_role"] = rid, _role(t)
        missions[rid]["steps"].append(
            {
                "id": t["id"],
                "role": t["mission_role"],
                "status": t.get("status"),
                "assignee": t.get("assignee"),
                "title": t.get("title"),
            }
        )
    order = {"work": 0, "check": 1, "summary": 2}
    out = []
    for m in missions.values():
        if not m["steps"]:
            continue
        m["steps"].sort(key=lambda s: (order[s["role"]], s["assignee"] or ""))
        out.append(m)
    return sorted(out, key=lambda m: m.get("created_at") or 0, reverse=True)


def list_boards(binary: str) -> list[dict[str, Any]]:
    """Return all configured boards, always including the default board."""
    boards: list[dict[str, Any]] = [{"slug": "default", "name": "Default board"}]
    slugs_seen = {"default"}

    try:
        raw = _run(binary, "kanban", "boards", "list", "--json", board="default")
        data = json.loads(raw)
        items = data if isinstance(data, list) else data.get("boards", [])
        for item in items:
            slug = item.get("slug")
            if slug and slug not in slugs_seen:
                boards.append(
                    {
                        "slug": slug,
                        "name": item.get("name") or slug.replace("-", " ").title(),
                        "description": item.get("description") or "",
                        "default_workdir": item.get("default_workdir") or "",
                    }
                )
                slugs_seen.add(slug)
    except Exception:
        pass

    # Filesystem discovery fallback
    for boards_dir in _boards_roots():
        if not boards_dir.is_dir():
            continue
        for path in sorted(boards_dir.iterdir()):
            if path.is_dir() and not path.name.startswith((".", "_")) and path.name not in slugs_seen:
                info_file = path / "board.json"
                info = {}
                if info_file.is_file():
                    try:
                        info = json.loads(info_file.read_text(encoding="utf-8"))
                    except Exception:
                        pass
                boards.append(
                    {
                        "slug": path.name,
                        "name": info.get("name") or path.name.replace("-", " ").title(),
                        "description": info.get("description") or "",
                        "default_workdir": info.get("default_workdir") or "",
                    }
                )
                slugs_seen.add(path.name)

    return boards


# ---- Snapshot cache -------------------------------------------------------------------
# Every `hermes kanban ...` call starts a fresh Python process, which costs about 2.5 s in the
# packaged app (and ~1 s with bytecode). Opening the board ran two of them back to back, and
# Home, Reviews and the Work view all ask for the same board, so the first open after launch
# queued several of these behind each other. The cache below keeps the last card list per
# board and reuses it while the board's database is unchanged, and lets simultaneous
# requests share one Hermes run instead of each starting their own.
TASKS_MAX_AGE = 30.0     # seconds: re-read even an unchanged board, for time-based fields
BOARDS_MAX_AGE = 60.0    # seconds: the board list only changes through mutate() or the CLI
UNVERIFIED_MAX_AGE = 2.0 # seconds: no database file to check, so only dedupe bursts

_cache_lock = threading.Lock()
_board_locks: dict[str, threading.Lock] = {}
_task_cache: dict[str, tuple[Any, float, list]] = {}   # board -> (db signature, time, tasks)
_boards_cache: list[Any] = [None, 0.0, None]           # [signature, time, boards]
_boards_lock = threading.Lock()


def _lock_for(board: str) -> threading.Lock:
    with _cache_lock:
        return _board_locks.setdefault(board, threading.Lock())


def _db_signature(board: str) -> Optional[tuple]:
    """Size and modification time of the board's SQLite file and its write-ahead log. Any
    write through Hermes (an agent, the CLI, this dashboard) changes one of them."""
    db = _board_db_path(board)
    parts = []
    for path in (db, db.with_name(db.name + "-wal")):
        try:
            st = path.stat()
            parts.append((st.st_mtime_ns, st.st_size))
        except OSError:
            if path is db:
                return None
            parts.append(None)
    return tuple(parts)


def _boards_signature() -> Optional[tuple]:
    parts = []
    for root in _boards_roots():
        try:
            parts.append((str(root), root.stat().st_mtime_ns, tuple(sorted(p.name for p in root.iterdir()))))
        except OSError:
            continue
    return tuple(parts) or None


def invalidate_cache() -> None:
    """Forget every cached board; the next snapshot asks Hermes again."""
    with _cache_lock:
        _task_cache.clear()
        _boards_cache[:] = [None, 0.0, None]


def _list_tasks(binary: str, board: str, fresh: bool = False) -> list:
    asked = time.monotonic()
    with _lock_for(board):   # one Hermes run per board at a time; waiters reuse its result
        signature = _db_signature(board)
        cached = _task_cache.get(board)
        if cached and cached[1] >= asked:
            return cached[2]   # read by another request after this one arrived: fresh enough
        if cached and not fresh:
            sig, at, tasks = cached
            age = time.monotonic() - at
            if signature is not None:
                valid = sig == signature and age < TASKS_MAX_AGE
            else:   # no database file to check: only absorb a burst of requests
                valid = sig is None and age < UNVERIFIED_MAX_AGE
            if valid:
                return tasks
        raw = _run(binary, "kanban", "list", "--json", board=board)
        data = json.loads(raw)
        tasks = data if isinstance(data, list) else data.get("tasks", [])
        # Signature taken before the run: a write during it makes the next request re-read.
        _task_cache[board] = (signature, time.monotonic(), tasks)
        return tasks


def _cached_boards(binary: str, fresh: bool = False) -> list[dict[str, Any]]:
    with _boards_lock:
        signature = _boards_signature()
        sig, at, boards = _boards_cache
        if boards is not None and not fresh and sig == signature and time.monotonic() - at < BOARDS_MAX_AGE:
            return boards
        boards = list_boards(binary)
        _boards_cache[:] = [signature, time.monotonic(), boards]
        return boards


def _add_latest_summaries(tasks: list, board: str) -> None:
    """Give each card waiting on the owner (review or blocked) its agent's latest summary, as `latest_summary`.

    The review pop-up approves cards straight from the board list, and without this it could show only the brief
    the agent was given, not what the agent handed back."""
    waiting = {t["id"]: t for t in tasks if isinstance(t, dict) and t.get("status") in ("review", "blocked") and t.get("id")}
    if not waiting:
        return
    conn = _db_conn(board)
    if not conn:
        return
    for t in waiting.values():
        t["latest_summary"] = ""  # present even when empty: the page then knows not to ask for it card by card
    try:
        marks = ",".join("?" for _ in waiting)
        rows = conn.execute(
            f"SELECT task_id, summary FROM task_runs WHERE task_id IN ({marks}) AND summary IS NOT NULL AND summary != '' "
            "ORDER BY id ASC", list(waiting)).fetchall()
        for row in rows:  # ascending, so the newest run's summary wins
            waiting[row["task_id"]]["latest_summary"] = row["summary"]
        # A blocked card's note is its block reason, and that was not always written by its agent: the owner (or
        # Claude for the owner) can park a card. Hermes keeps "BLOCKED: <reason>" as a note by whoever blocked it.
        blocked = [tid for tid, t in waiting.items() if t.get("status") == "blocked"]
        if blocked:
            marks = ",".join("?" for _ in blocked)
            for row in conn.execute(
                    f"SELECT task_id, author, body FROM task_comments WHERE task_id IN ({marks}) AND body LIKE 'BLOCKED:%' "
                    "ORDER BY created_at ASC, id ASC", blocked).fetchall():
                waiting[row["task_id"]]["latest_by"] = row["author"]
                waiting[row["task_id"]]["latest_summary"] = row["body"][len("BLOCKED:"):].strip()
    except sqlite3.Error:
        pass
    finally:
        conn.close()


def snapshot(binary: str, board: str = "default", fresh: bool = False) -> dict[str, Any]:
    """Complete board snapshot with tasks, missions, boards list, and dynamic agents.

    Cards and the board list come from the cache above when still valid; when both need
    Hermes, the two runs go in parallel. `fresh=True` (the Refresh button) skips the cache."""
    board_slug = board if board and SLUG.fullmatch(board) else "default"
    with ThreadPoolExecutor(max_workers=2) as pool:
        boards_future = pool.submit(_cached_boards, binary, fresh)
        try:
            tasks = _list_tasks(binary, board_slug, fresh)
        except Exception:
            tasks = []
        boards = boards_future.result()
    # Callers annotate cards in place (mission_id, mission_role): give each a copy.
    tasks = [dict(t) if isinstance(t, dict) else t for t in tasks]
    _add_latest_summaries(tasks, board_slug)
    agents = _agents()
    profiles = sorted(_profiles())

    return {
        "tasks": tasks,
        "missions": group_missions(tasks),
        "boards": boards,
        "selected_board": board_slug,
        "profiles": profiles,
        "agents": agents,
    }


def _blocked_by(data: dict) -> Optional[str]:
    """Who wrote a blocked card's reason: the author of its latest "BLOCKED:" note, or None."""
    task = data.get("task") if isinstance(data.get("task"), dict) else data
    if (task or {}).get("status") != "blocked":
        return None
    notes = [c for c in data.get("comments") or [] if str(c.get("body") or "").startswith("BLOCKED:")]
    return notes[-1].get("author") if notes else None


def detail(binary: str, ident: str, board: str = "default") -> dict[str, Any]:
    """One card with comments, events, links (DAG), attachments and agent summary."""
    task_id = _ident(ident)
    board_slug = board if board and SLUG.fullmatch(board) else "default"
    data = json.loads(_run(binary, "kanban", "show", task_id, "--json", board=board_slug))
    if not isinstance(data, dict):
        raise WorkError("Hermes returned an unexpected task shape")

    # Supplement attachments and DAG links from SQLite when available
    conn = _db_conn(board_slug)
    if conn:
        try:
            if "attachments" not in data or not data["attachments"]:
                rows = conn.execute(
                    "SELECT id, task_id, filename, stored_path, content_type, size, uploaded_by, created_at "
                    "FROM task_attachments WHERE task_id = ? ORDER BY id ASC",
                    (task_id,),
                ).fetchall()
                data["attachments"] = [dict(r) for r in rows]

            if "links" not in data or not data["links"]:
                parents = [r[0] for r in conn.execute("SELECT parent_id FROM task_links WHERE child_id = ?", (task_id,)).fetchall()]
                children = [r[0] for r in conn.execute("SELECT child_id FROM task_links WHERE parent_id = ?", (task_id,)).fetchall()]
                data["links"] = {"parents": parents, "children": children}

            parents = data.get("links", {}).get("parents", [])
            children = data.get("links", {}).get("children", [])
            if (parents or children) and ("link_tasks" not in data or not data["link_tasks"]):
                link_ids = list(set(parents + children))
                q = f"SELECT id, title, status, priority, assignee FROM tasks WHERE id IN ({','.join('?' for _ in link_ids)})"
                data["link_tasks"] = [dict(r) for r in conn.execute(q, link_ids).fetchall()]
        except Exception:
            pass
        finally:
            conn.close()

    data["latest_by"] = _blocked_by(data)
    if "attachments" not in data:
        data["attachments"] = []
    if "links" not in data:
        data["links"] = {"parents": [], "children": []}
    if "link_tasks" not in data:
        data["link_tasks"] = []

    return data


def log(binary: str, ident: str, tail: int = 40000, board: str = "default") -> dict[str, Any]:
    """Tail task execution worker log output."""
    task_id = _ident(ident)
    board_slug = board if board and SLUG.fullmatch(board) else "default"
    try:
        output = _run(binary, "kanban", "log", task_id, "--tail", str(tail), board=board_slug)
        return {"ok": True, "id": task_id, "content": output}
    except Exception as exc:
        # Check fallback directly in worker logs directory
        home = _hermes_home()
        log_dir = _board_dir(board_slug) / "logs" if board_slug != "default" else home / "kanban" / "logs"
        log_file = log_dir / f"{task_id}.log"
        if log_file.is_file():
            try:
                content = log_file.read_text(encoding="utf-8", errors="replace")[-tail:]
                return {"ok": True, "id": task_id, "content": content}
            except Exception:
                pass
        return {"ok": True, "id": task_id, "content": f"No worker log recorded yet: {exc}"}


def download_attachment(binary: str, attachment_id: Any, board: str = "default") -> tuple[dict[str, Any], bytes]:
    """Retrieve attachment metadata and raw file bytes."""
    att_id = int(attachment_id)
    board_slug = board if board and SLUG.fullmatch(board) else "default"
    conn = _db_conn(board_slug)
    if conn:
        try:
            r = conn.execute(
                "SELECT id, task_id, filename, stored_path, content_type, size FROM task_attachments WHERE id = ?",
                (att_id,),
            ).fetchone()
            if r:
                p = Path(r["stored_path"])
                if p.is_file():
                    return dict(r), p.read_bytes()
        finally:
            conn.close()
    raise WorkError("Attachment not found")


def mutate(binary: str, data: dict[str, Any], board: str = "default") -> dict[str, Any]:
    """Execute board actions: lifecycle, dependencies, attachments, bulk, and boards.
    Whatever happens, the snapshot cache is dropped so the next read shows the change."""
    by = data.get("by", "owner") if isinstance(data, dict) else "owner"
    if by not in ACTORS:
        raise WorkError("Unknown actor")
    _actor.name = ACTORS[by]
    try:
        return _mutate(binary, data, board)
    finally:
        _actor.name = OWNER_AUTHOR
        invalidate_cache()


def _mutate(binary: str, data: dict[str, Any], board: str = "default") -> dict[str, Any]:
    if not isinstance(data, dict):
        raise WorkError("Body must be an object")

    action = data.get("action")
    board_slug = data.get("board") or board or "default"
    if not SLUG.fullmatch(board_slug):
        board_slug = "default"

    valid_profiles = _profiles()

    if action == "task":
        title = _text(data.get("title"), "title", 500)
        args = ["kanban", "create", "--json"]
        if data.get("body"):
            args += ["--body", _text(data["body"], "brief", 16000)]
        if data.get("assignee"):
            if data["assignee"] not in valid_profiles:
                raise WorkError(f"Unknown assignee: {data['assignee']}")
            args += ["--assignee", data["assignee"]]
        if data.get("parent"):
            parents = [data["parent"]] if isinstance(data["parent"], str) else data["parent"]
            for p in parents:
                if p:
                    args += ["--parent", _ident(p)]
        if data.get("parents"):
            for p in data["parents"]:
                if p:
                    args += ["--parent", _ident(p)]
        if data.get("priority") is not None:
            args += ["--priority", str(int(data["priority"]))]
        if data.get("workspace"):
            args += ["--workspace", str(data["workspace"])]
        if data.get("workspace_kind"):
            wk = str(data["workspace_kind"])
            wp = str(data.get("workspace_path") or "")
            args += ["--workspace", f"{wk}:{wp}" if wp and wk != "scratch" else wk]
        if data.get("triage"):
            args += ["--triage"]
        if data.get("skills"):
            skills = data["skills"] if isinstance(data["skills"], list) else [s.strip() for s in str(data["skills"]).split(",") if s.strip()]
            for s in skills:
                args += ["--skill", s]
        args += [title]

    elif action == "mission":
        goal = _text(data.get("goal"), "goal", 1000)
        workers = data.get("workers", data.get("worker", "research" if "research" in _profiles() else "default"))
        workers = [workers] if isinstance(workers, str) else workers
        if (
            not isinstance(workers, list)
            or not workers
            or any(w not in valid_profiles for w in workers)
            or len(set(workers)) != len(workers)
        ):
            raise WorkError("Pick one or more valid agents to lead the mission")
        short = re.sub(r"\s+", " ", goal.splitlines()[0]).replace(":", " -")[:70]
        args = ["kanban", "swarm", "--json"]
        for w in workers:
            w_name = NAMES.get(w, w)
            args += ["--worker", f"{w}:{w_name} - {short}"]
        args += ["--verifier", "default", "--synthesizer", "default", goal]

    elif action in {"assign", "comment"}:
        ident = _ident(data.get("id"))
        if action == "assign":
            assignee = data.get("assignee")
            if assignee not in valid_profiles | {"none", ""}:
                raise WorkError("Unknown assignee")
            args = ["kanban", "assign", ident, assignee or "none"]
        else:
            args = ["kanban", "comment", ident, _text(data.get("body"), "comment", 16000)]

    elif action == "unblock":
        args = ["kanban", "unblock", _ident(data.get("id"))]
        if data.get("reason"):
            args += ["--reason", _text(data["reason"], "reply", 4000)]

    elif action == "complete":
        args = ["kanban", "complete", _ident(data.get("id"))]
        if data.get("result"):
            args += ["--result", _text(data["result"], "result", 4000)]

    elif action == "block":
        args = ["kanban", "block", "--kind", "needs_input", _ident(data.get("id")), _text(data.get("reason"), "reason", 4000)]

    elif action == "changes":
        # The owner sending a card in review back is `reopen-review` (review -> ready, the reason kept as a
        # "CHANGES REQUESTED" comment for the agent). `request-changes` is only the verdict of a reviewer
        # agent mid-run, and for the owner Hermes refused it: "task is not in an active review run".
        ident, reason = _ident(data.get("id")), _text(data.get("reason"), "changes", 4000)
        try:
            output = _run(binary, "kanban", "reopen-review", ident, "--reason", reason, board=board_slug)
            return {"ok": True, "result": output.strip()[:1000]}
        except WorkError:
            args = ["kanban", "request-changes", ident, reason]

    elif action == "archive":
        ids = data.get("ids")
        if ids is not None:
            if not isinstance(ids, list) or not 0 < len(ids) <= 100:
                raise WorkError("Invalid task list")
            args = ["kanban", "archive", *[_ident(i) for i in ids]]
        else:
            args = ["kanban", "archive", _ident(data.get("id"))]

    elif action == "delete":
        # Delete task
        ident = _ident(data.get("id"))
        try:
            output = _run(binary, "kanban", "delete", ident, board=board_slug)
            return {"ok": True, "result": output.strip()[:1000]}
        except Exception:
            args = ["kanban", "archive", ident]

    elif action == "edit":
        args = ["kanban", "edit", _ident(data.get("id"))]
        if data.get("title") is not None:
            args += ["--title", _text(data["title"], "title", 500)]
        if data.get("body") is not None:
            body = data["body"]
            if not isinstance(body, str) or len(body) > 16000 or "\x00" in body:
                raise WorkError("Invalid brief")
            args += ["--body", body]
        if data.get("priority") is not None:
            args += ["--priority", str(_priority(data["priority"]))]
        if len(args) == 3:
            raise WorkError("Nothing to change")

    elif action == "link":
        parent_id = _ident(data.get("parent_id"))
        child_id = _ident(data.get("child_id"))
        args = ["kanban", "link", parent_id, child_id]

    elif action == "unlink":
        parent_id = _ident(data.get("parent_id"))
        child_id = _ident(data.get("child_id"))
        args = ["kanban", "unlink", parent_id, child_id]

    elif action == "attach":
        ident = _ident(data.get("id"))
        filename = _text(data.get("name"), "attachment name", 255)
        raw_b64 = data.get("content") or ""
        try:
            raw_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception:
            raise WorkError("Invalid base64 attachment content")
        if not raw_bytes or len(raw_bytes) > 8 * 1024 * 1024:
            raise WorkError("Attachment must be between 1 byte and 8 MB")

        with tempfile.NamedTemporaryFile(prefix="scylax-att-", delete=False) as tmp:
            tmp.write(raw_bytes)
            tmp_path = Path(tmp.name)
        try:
            attach_args = ["kanban", "attach", ident, str(tmp_path), "--name", filename, "--author", "Atlas"]
            if data.get("mime_type"):
                attach_args += ["--content-type", str(data["mime_type"])]
            output = _run(binary, *attach_args, board=board_slug)
            return {"ok": True, "result": output.strip()[:1000]}
        finally:
            tmp_path.unlink(missing_ok=True)

    elif action == "remove_attachment":
        att_id = int(data.get("id"))
        args = ["kanban", "attach-rm", str(att_id)]

    elif action == "create_board":
        slug = _text(data.get("slug"), "board slug", 64).lower()
        if not SLUG.fullmatch(slug):
            raise WorkError("Board slug must use lowercase letters, numbers, hyphens or underscores")
        args = ["kanban", "boards", "create", slug]
        if data.get("name"):
            args += ["--name", _text(data["name"], "board name", 100)]
        if data.get("description"):
            args += ["--description", _text(data["description"], "description", 2000)]
        if data.get("default_workdir"):
            args += ["--default-workdir", _text(data["default_workdir"], "directory", 1000)]
        output = _run(binary, *args)
        return {"ok": True, "board": {"slug": slug, "name": data.get("name") or slug}}

    elif action == "edit_board":
        slug = _text(data.get("slug") or board_slug, "board slug", 64).lower()
        name = _text(data.get("name"), "board name", 100)
        args = ["kanban", "boards", "rename", slug, name]
        output = _run(binary, *args)
        if data.get("default_workdir") is not None:
            try:
                _run(binary, "kanban", "boards", "set-default-workdir", slug, str(data["default_workdir"]))
            except Exception:
                pass
        return {"ok": True, "board": {"slug": slug, "name": name}}

    elif action == "archive_board":
        slug = _text(data.get("slug") or board_slug, "board slug", 64).lower()
        if slug == "default":
            raise WorkError("The default board cannot be archived")
        args = ["kanban", "boards", "rm", slug]

    elif action == "bulk":
        ids = data.get("ids")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 100:
            raise WorkError("Select between 1 and 100 tasks")
        results = []
        target_status = data.get("status")
        target_assignee = data.get("assignee")
        for tid in ids:
            try:
                task_id = _ident(tid)
                if target_assignee is not None:
                    _run(binary, "kanban", "assign", task_id, target_assignee or "none", board=board_slug)
                if target_status:
                    if target_status == "done":
                        # Without a note of the owner's, the card keeps its agent's result.
                        note = str(data.get("result") or "").strip()
                        _run(binary, "kanban", "complete", task_id, *(["--result", note] if note else []), board=board_slug)
                    elif target_status == "blocked":
                        _run(binary, "kanban", "block", task_id, str(data.get("reason") or "Blocked in bulk"), board=board_slug)
                    elif target_status in ("todo", "ready", "triage"):
                        _run(binary, "kanban", "unblock", task_id, board=board_slug)
                    elif target_status == "review":
                        _run(binary, "kanban", "request-review", task_id, "--summary", str(data.get("result") or "Moved to review in bulk"), board=board_slug)
                    elif target_status == "archived":
                        _run(binary, "kanban", "archive", task_id, board=board_slug)
                    else:
                        raise WorkError(f"Cannot move tasks to {target_status}")
                results.append({"id": task_id, "ok": True})
            except Exception as exc:
                results.append({"id": tid, "ok": False, "error": str(exc)})
        return {"ok": True, "results": results}

    elif action == "automation":
        name = _text(data.get("name"), "name", 120)
        schedule = _text(data.get("schedule"), "schedule", 100)
        prompt = _text(data.get("prompt"), "prompt", 4000)
        args = ["cron", "create", "--name", name, schedule, prompt]

    elif action == "dispatch":
        args = ["kanban", "dispatch", "--max", "1", "--json"]

    else:
        raise WorkError(f"Unknown action: {action}")

    output = _run(binary, *args, board=board_slug)
    try:
        return {"ok": True, "result": json.loads(output)}
    except ValueError:
        return {"ok": True, "result": output.strip()[:1000]}
