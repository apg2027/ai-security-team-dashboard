"""What happened in a mission, in order: the activity line on the mission sheet.

A mission is a Hermes swarm: a root card that is the shared blackboard, a card per agent for the work, then a
check card and a summary card for Atlas. Hermes records every move on a card in `task_events`, so the story is
read straight from the board's database rather than from `hermes kanban` (one call per card would take seconds):

  brief     the card reached an agent's desk, with the brief it was sent (folded away on the page)
  answer    an agent handed its work on: to you for review, or to the next card
  trouble   an agent got stuck and asked you
  note      an agent wrote to the shared blackboard
  finished  a step was completed
  event     the mission starting, or a card being archived
  open      a card with nothing back yet: waiting on others, on an agent's desk, being worked on, or with you

The newest moment is marked `current`, and a card an agent is working on right now is `live`, so the page can
show at a glance who is doing what. Everything here is read-only.
"""
from __future__ import annotations

import json
import re
import sqlite3
import time
from typing import Any, Optional

import work_board

ROLE_ORDER = {"work": 0, "check": 1, "summary": 2}
DETAIL_LIMIT = 6000
TEXT_LIMIT = 600
QUIET = {"heartbeat", "claimed", "spawned", "promoted", "dependency_wait", "created", "commented", "unblocked"}


class ActivityError(ValueError):
    pass


def _payload(raw: Any) -> dict:
    try:
        value = json.loads(raw) if raw else {}
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _clip(text: Any, limit: int) -> str:
    text = str(text or "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _short_title(title: str, assignee: Optional[str]) -> str:
    """'relay - SEV1 incident review…' reads as 'SEV1 incident review…' once the line already names Relay."""
    title = str(title or "").strip()
    if assignee:
        title = re.sub(r"^\s*" + re.escape(assignee) + r"\s*[-–:·]\s*", "", title, flags=re.I)
    title = re.sub(r"^\s*(?:Atlas|Swarm)\s*[-–:]\s*", "", title)
    return title


def _mission_cards(conn, root_id: str) -> tuple[dict, list[dict]]:
    root = conn.execute("SELECT * FROM tasks WHERE id = ?", (root_id,)).fetchone()
    if root is None or not str(root["body"] or "").startswith(work_board.ROOT_MARK):
        raise ActivityError("Mission not found on this board.")
    marker = f"%Swarm root / shared blackboard: `{root_id}`%"
    steps = [dict(r) for r in conn.execute("SELECT * FROM tasks WHERE body LIKE ? AND id != ?", (marker, root_id))]
    # Cards an agent added during the mission (Atlas queuing its own synthesis, say) carry no swarm marker but
    # hang off a mission card; without them the story would skip work that really happened.
    known = {s["id"] for s in steps} | {root_id}
    for _ in range(3):
        if not known:
            break
        q = ",".join("?" for _ in known)
        extra = [dict(r) for r in conn.execute(
            f"SELECT DISTINCT t.* FROM tasks t JOIN task_links l ON l.child_id = t.id "
            f"WHERE l.parent_id IN ({q}) AND t.id NOT IN ({q})", [*known, *known])]
        if not extra:
            break
        steps += extra
        known |= {s["id"] for s in extra}
    for s in steps:
        s["role"] = work_board._role(s)
    steps.sort(key=lambda s: (ROLE_ORDER.get(s["role"], 0), s["created_at"] or 0, s["assignee"] or "", s["id"]))
    return dict(root), steps


def _connect(board: str):
    """The board's database, read-only (work_board resolves where Hermes keeps it)."""
    path = work_board._board_db_path(board)
    if not path.is_file():
        return None
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=5.0)
    conn.row_factory = sqlite3.Row
    return conn


def activity(board: str, root_id: str, now: Optional[float] = None) -> dict[str, Any]:
    root_id = work_board._ident(root_id)
    board = board if board and work_board.SLUG.fullmatch(board) else "default"
    conn = _connect(board)
    if conn is None:
        raise ActivityError("This board has no database yet.")
    try:
        root, steps = _mission_cards(conn, root_id)
        ids = [root_id, *(s["id"] for s in steps)]
        q = ",".join("?" for _ in ids)
        events = [dict(r) for r in conn.execute(
            f"SELECT task_id, kind, payload, created_at, id FROM task_events WHERE task_id IN ({q}) "
            f"ORDER BY created_at, id", ids)]
        comments = [dict(r) for r in conn.execute(
            f"SELECT task_id, author, body, created_at, id FROM task_comments WHERE task_id IN ({q}) "
            f"ORDER BY created_at, id", ids)]
        links = [dict(r) for r in conn.execute(
            f"SELECT parent_id, child_id FROM task_links WHERE child_id IN ({q}) OR parent_id IN ({q})", [*ids, *ids])]
    finally:
        conn.close()
    return build(root, steps, events, comments, links, now=now)


APPROVAL_NOTES = ("approved", "marked done", "completed in bulk", "review approved without")


def _approval_note(text: str) -> bool:
    """A completion note the owner's approval leaves ("Approved"), not an answer an agent wrote."""
    return text.strip().rstrip(".").lower().startswith(APPROVAL_NOTES)


def _synthesis(comments, root_id, author) -> str:
    """The summary agent's latest "[swarm:synthesis]" note on the root, made readable when it is JSON."""
    for c in reversed(sorted(comments or [], key=lambda c: (c.get("created_at") or 0, c.get("id") or 0))):
        body = str(c.get("body") or "").strip()
        if c.get("task_id") != root_id or c.get("author") != author or not body.startswith("[swarm:synthesis]"):
            continue
        body = body[len("[swarm:synthesis]"):].strip()
        try:
            return json.dumps(json.loads(body), indent=2, ensure_ascii=False)
        except ValueError:
            return body
    return ""


def build(root, steps, events, comments, links, now=None) -> dict[str, Any]:
    """The ordered story. Split from activity() so it can be tested without a database."""
    now = time.time() if now is None else now
    by_id = {s["id"]: s for s in steps}
    number = {s["id"]: i + 1 for i, s in enumerate(steps)}
    parents: dict[str, list[str]] = {}
    children: dict[str, list[str]] = {}
    for link in links:
        parents.setdefault(link["child_id"], []).append(link["parent_id"])
        children.setdefault(link["parent_id"], []).append(link["child_id"])
    per_task: dict[str, list[dict]] = {}
    for e in events:
        e["data"] = _payload(e.get("payload"))
        per_task.setdefault(e["task_id"], []).append(e)

    out: list[dict[str, Any]] = []

    def add(at, rank, kind, **fields):
        out.append({"at": at or 0, "rank": rank, "kind": kind, **fields})

    agents = sorted({s["assignee"] for s in steps if s.get("assignee")})
    add(root.get("created_at"), 0, "event", from_="dashboard",
        text=f"Mission launched: {len(steps)} cards for {len(agents)} agent{'s' if len(agents) != 1 else ''}.")

    for s in steps:
        sid, who = s["id"], s.get("assignee")
        evs = per_task.get(sid, [])
        created = next((e for e in evs if e["kind"] == "created"), None)
        creator = (created or {}).get("data", {}).get("creator_task_id")
        sender = by_id.get(creator, {}).get("assignee") if creator else None
        title = _short_title(s.get("title"), who)
        brief = str(s.get("body") or "").strip()
        add(s.get("created_at"), 10 + number[sid], "brief", from_=sender or "dashboard", to=[who or "you"],
            card=sid, step=number[sid], role=s["role"], text=title,
            detail=_clip(brief, DETAIL_LIMIT) if brief and brief != title else None)

        answered = reviewed = False
        for e in evs:
            d, kind = e["data"], e["kind"]
            if kind == "review_requested":
                answered = reviewed = True
                add(e["created_at"], 20 + number[sid], "answer", from_=who, to=["you"], card=sid,
                    step=number[sid], role=s["role"], text=_clip(d.get("summary") or "Finished and asked for a review.", TEXT_LIMIT))
            elif kind == "completed" and reviewed:
                # Completing a card that waited for review is the owner's approval. Hermes stores a stock
                # summary for it ("Review approved without additional evidence."), which is not the agent's.
                answered = True
                note = str(d.get("summary") or "").strip()
                stock = not note or note.lower().startswith("review approved without")
                add(e["created_at"], 20 + number[sid], "answer", from_="you", to=[who], card=sid,
                    step=number[sid], role=s["role"], text="Approved." if stock else "Approved: " + _clip(note, TEXT_LIMIT))
                add(e["created_at"], 25 + number[sid], "finished", card=sid, step=number[sid], role=s["role"], from_=who,
                    text=f"Step {number[sid]} finished and approved by you.")
            elif kind == "completed":
                answered = True
                summary = d.get("summary") or ""
                heirs = sorted({by_id[c]["assignee"] for c in children.get(sid, []) if c in by_id and by_id[c].get("assignee")})
                if summary:
                    add(e["created_at"], 20 + number[sid], "answer", from_=who, to=heirs or ["you"], card=sid,
                        step=number[sid], role=s["role"], text=_clip(summary, TEXT_LIMIT))
                has_result = bool(d.get("result_len") or s.get("result"))
                add(e["created_at"], 25 + number[sid], "finished", card=sid, step=number[sid], role=s["role"], from_=who,
                    text=f"Step {number[sid]} finished" + (", with its result attached." if has_result else ", with a summary only."))
            elif kind == "blocked" and d.get("reason") != "initial_status":
                add(e["created_at"], 20 + number[sid], "trouble", from_=who, to=["you"], card=sid,
                    step=number[sid], role=s["role"], text=_clip(d.get("reason") or "Stopped and needs your input.", TEXT_LIMIT))
            elif kind == "review_reopened":
                # The owner sent it back. The reason is the "CHANGES REQUESTED: ..." comment written with it.
                note = next((str(c.get("body") or "").split(":", 1)[-1].strip() for c in reversed(comments)
                             if c["task_id"] == sid and abs((c.get("created_at") or 0) - e["created_at"]) <= 5
                             and str(c.get("body") or "").startswith("CHANGES REQUESTED")), "")
                add(e["created_at"], 20 + number[sid], "answer", from_="you", to=[who], card=sid, step=number[sid],
                    role=s["role"], text="Sent back for changes" + (": " + _clip(note, TEXT_LIMIT) if note else "."))
            elif kind in ("changes_requested", "request_changes"):
                add(e["created_at"], 20 + number[sid], "answer", from_="you", to=[who], card=sid,
                    step=number[sid], role=s["role"], text=_clip(d.get("reason") or d.get("summary") or "Changes requested.", TEXT_LIMIT))
            elif kind == "archived":
                add(e["created_at"], 30 + number[sid], "event", from_="you", card=sid,
                    text=f"Step {number[sid]} was archived.")

        status = s.get("status")
        if status in ("done", "archived", "blocked"):
            continue
        claimed = next((e["created_at"] for e in reversed(evs) if e["kind"] == "claimed"), None)
        beats = [e["created_at"] for e in evs if e["kind"] == "heartbeat"]
        promoted = next((e["created_at"] for e in reversed(evs) if e["kind"] == "promoted"), None)
        if status == "review":
            # The hand-off itself is what waits on you: mark it rather than adding a second line under it.
            handoff = next((r for r in reversed(out) if r.get("card") == sid and r["kind"] == "answer"
                            and r.get("from_") == who), None)
            if handoff is not None:
                handoff["state"] = "you"
            else:
                add(s.get("created_at"), 40 + number[sid], "open", card=sid, step=number[sid], role=s["role"],
                    from_=who, state="you", text="is waiting for your review.")
            continue
        if status == "running" or (claimed and not answered):
            line = "is working on it"
            if claimed:
                line += ", picked it up at " + time.strftime("%H:%M", time.localtime(claimed))
            last = max(beats + ([claimed] if claimed else []), default=None)
            if last:
                age = max(0, round(now - last))
                line += " · last heard " + (f"{age}s" if age < 90 else f"{round(age / 60)}m") + " ago"
            add(claimed or s.get("created_at"), 40 + number[sid], "open", card=sid, step=number[sid], role=s["role"],
                from_=who, state="live", text=line + ".", picked_at=claimed,
                heard_ago=max(0, round(now - last)) if last else None)
            continue
        pending = [p for p in parents.get(sid, []) if p in by_id and by_id[p].get("status") not in ("done", "archived")]
        if pending:
            names = sorted({by_id[p].get("assignee") or "another agent" for p in pending})
            add(s.get("created_at"), 40 + number[sid], "open", card=sid, step=number[sid], role=s["role"], from_=who,
                state="idle", waiting_on=names, waiting_steps=sorted(number[p] for p in pending),
                text="is waiting for others to finish first.")
        else:
            add(promoted or s.get("created_at"), 40 + number[sid], "open", card=sid, step=number[sid], role=s["role"],
                from_=who, state="idle", text="has it on their desk. Nothing has picked it up yet.")

    for c in comments:
        if c["task_id"] != root.get("id") or c.get("created_at") == root.get("created_at"):
            continue  # the planner's opening topology note says nothing a person needs
        body = str(c.get("body") or "").strip()
        author = c.get("author") or "an agent"
        mine = author in ("owner", "user", "operator")
        add(c["created_at"], 15, "note", from_="you" if mine else author, to=["board"],
            text="Added a note to the shared board." if mine or author == "claude" else "Posted findings to the shared board.",
            detail=_clip(body, DETAIL_LIMIT))

    out.sort(key=lambda r: (int(r["at"]), r["rank"], r["at"]))
    # What is happening now: an agent at work, or a hand-off waiting on you. With neither, the cards sitting on
    # an agent's desk are next; only when there are none either does the newest row stand for "now".
    live = [r for r in out if r.get("state") in ("live", "you")] or [
        r for r in out if r["kind"] == "open" and r.get("state") == "idle" and not r.get("waiting_on")]
    for r in live:
        r["current"] = True
    if not live and out and any(s.get("status") not in ("done", "archived") for s in steps):
        out[-1]["current"] = True
    for r in out:  # `from` is a Python keyword, so it is built as from_ and renamed for the page
        r["from"] = r.pop("from_", None)

    done = sum(1 for s in steps if s.get("status") == "done")
    active = [s for s in steps if s.get("status") != "archived"]

    # The mission's answer, best first: the synthesis the summary agent posts on the shared board, then the card's
    # stored result, then what it handed on for review. A result that is only the owner's approval note
    # ("Approved") is skipped: approving used to overwrite the result, and that note showed as the answer.
    final = None
    for s in reversed([s for s in steps if s["role"] == "summary" and s.get("status") in ("review", "done")]):
        text = _synthesis(comments, root.get("id"), s.get("assignee"))
        if not text:
            result = str(s.get("result") or "").strip()
            text = result if result and not _approval_note(result) else ""
        if not text:
            for e in reversed(per_task.get(s["id"], [])):
                note = str(e["data"].get("summary") or "").strip()
                if e["kind"] == "review_requested" and note:
                    text = note
                    break
        if text:
            final = {"text": _clip(text, DETAIL_LIMIT), "card": s["id"], "status": s.get("status"),
                     "by": s.get("assignee")}
            break
    return {
        "mission": {"id": root.get("id"), "created_at": root.get("created_at"), "agents": agents,
                    "steps": len(active), "done": done,
                    "percent": round(100 * done / len(active)) if active else 0, "final": final},
        "entries": out,
    }
