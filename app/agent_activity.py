"""Read-only activity across every session of one crew member's Hermes profile.

Ported from Alfred (server/agent_activity.py) for the office's "Watch" button
(agent-watch.js). Route: GET /api/agents/activity?agent=<crew key>&after=<cursor>.

Watch follows the runtime, not a mission/card. Message IDs are the incremental
cursor (timestamps can tie). Never return system prompts or reasoning columns.
"""
import json
import re
import sqlite3
import time
from pathlib import Path

MAX_TEXT = 4000
SENSITIVE = re.compile(r"password|passwd|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key", re.I)


def _redact_text(text):
    """Scrub raw strings before JSON serialization can escape shell quotes."""
    text = re.sub(r"-----BEGIN [^-]*PRIVATE KEY-----.*?(?:-----END [^-]*PRIVATE KEY-----|$)", "[redacted]", text, flags=re.S)
    # Headers can contain multiple words or cookie pairs. Mask the entire value,
    # rather than only its first token (e.g. leaving Basic credentials behind).
    text = re.sub(r"(\b(?:proxy-authorization|authorization|set-cookie|cookie)\s*:\s*)[^\r\n]*",
                  r"\1[redacted]", text, flags=re.I)
    text = re.sub(r"((?:^|\s)(?:--(?:proxy-)?user(?:=|\s+)|-u\s*))(?:\"[^\"]*\"|'[^']*'|[^\s]+)",
                  r"\1[redacted]", text, flags=re.I)
    text = re.sub(r"\bBearer\s+[^\s\"'<>]+", "Bearer [redacted]", text, flags=re.I)
    text = re.sub(r"\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]+)", "[redacted]", text)
    text = re.sub(r"(https?://)[^\s/@]+:[^\s/@]+@", r"\1[redacted]@", text)
    text = re.sub(r"((?:[\w-]*(?:password|passwd|secret|token|api[_-]?key|authorization|cookie|credential)[\w-]*)[\"']?\s*(?:=|:|\s)\s*)(?:\"[^\"]*\"|'[^']*'|[^\s,;&}\]]+)", r"\1[redacted]", text, flags=re.I)
    text = re.sub(r"\x1b\][^\x07]*(?:\x07|$)|\x1b\[[0-?]*[ -/]*[@-~]", "", text)
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", text)
    return text


def safe_text(value):
    """Remove common credentials and terminal controls before browser delivery."""
    text = str(value or "")
    try:
        parsed = json.loads(text)
        if isinstance(parsed, (dict, list)):
            def scrub(item):
                if isinstance(item, dict):
                    return {k: "[redacted]" if SENSITIVE.search(k) else scrub(v) for k, v in item.items()}
                if isinstance(item, list):
                    return [scrub(v) for v in item]
                return _redact_text(item) if isinstance(item, str) else item
            text = json.dumps(scrub(parsed), ensure_ascii=False)
        elif isinstance(parsed, str):
            text = json.dumps(_redact_text(parsed), ensure_ascii=False)
        else:
            text = _redact_text(text)
    except (ValueError, TypeError):
        text = _redact_text(text)
    except RecursionError:
        return "[nested activity omitted]"
    return text[:MAX_TEXT] + ("\n[truncated]" if len(text) > MAX_TEXT else "")


def _events(row):
    base = {"at": row["timestamp"], "session_id": row["session_id"],
            "source": safe_text(row["source"] or "runtime"), "session_title": safe_text(row["title"])}
    prefix = "%s:%s" % (row["session_id"], row["id"])
    if row["role"] == "tool":
        failed = False
        try:
            result = json.loads(row["content"] or "null")
            if isinstance(result, dict):
                failed = bool(result.get("is_error") or result.get("error") or
                              result.get("success") is False or result.get("exit_code") not in (None, 0))
        except (ValueError, TypeError, RecursionError):
            pass
        return [{**base, "id": prefix, "kind": "tool.failed" if failed else "tool.finished",
                 "tool": safe_text(row["tool_name"] or "tool"), "call_id": safe_text(row["tool_call_id"]),
                 "text": safe_text(row["content"])}]
    out = []
    if row["content"]:
        out.append({**base, "id": prefix, "kind": "message", "role": row["role"],
                    "text": safe_text(row["content"])})
    try:
        calls = json.loads(row["tool_calls"] or "[]")
    except (ValueError, TypeError, RecursionError):
        calls = []
    if row["role"] == "assistant" and isinstance(calls, list):
        for i, call in enumerate(calls[:32]):
            if not isinstance(call, dict):
                continue
            function = call.get("function") or call
            if not isinstance(function, dict):
                continue
            args = function.get("arguments") or ""
            out.append({**base, "id": prefix + ":tool:" + str(i), "kind": "tool.started",
                        "tool": safe_text(function.get("name") or "tool"),
                        "call_id": safe_text(call.get("id")),
                        "text": safe_text(json.dumps(args) if not isinstance(args, str) else args)})
    return out


def snapshot(agent, after=None, limit=100):
    result = {"agent": agent["code"], "events": [], "cursor": after or 0,
              "available": False, "more": False, "checked_at": time.time()}
    path = agent["home"] / "state.db"
    if not path.is_file():
        result["notice"] = "Runtime activity is not available for this agent yet."
        return result
    con = None
    try:
        # Never create a missing DB (checked above). An idle WAL database has no -shm
        # sidecar and mode=ro may not recreate it, so fall back to mode=rw like
        # server.ro_connect does; every statement below is a SELECT.
        uri = path.resolve().as_uri()
        try:
            con = sqlite3.connect(uri + "?mode=ro", uri=True, timeout=1)
            con.execute("SELECT 1").fetchone()
        except sqlite3.Error:
            if con is not None:
                con.close()
            con = sqlite3.connect(uri + "?mode=rw", uri=True, timeout=1)
        con.row_factory = sqlite3.Row
        columns = {r[1] for r in con.execute("PRAGMA table_info(messages)")}
        if not {"id", "session_id", "role", "content", "timestamp"} <= columns:
            result["notice"] = "This runtime does not provide message activity yet."
            return result
        session_columns = {r[1] for r in con.execute("PRAGMA table_info(sessions)")}
        if "id" not in session_columns:
            result["notice"] = "This runtime does not provide session activity yet."
            return result
        optional = ", ".join("substr(m.%s,1,32768) AS %s" % (name, name) if name in columns else "NULL AS " + name
                             for name in ("tool_calls", "tool_name", "tool_call_id"))
        source = "substr(s.source,1,32768)" if "source" in session_columns else "NULL"
        title = "substr(s.title,1,32768)" if "title" in session_columns else "NULL"
        # Compaction may insert older timestamps under new IDs. IDs preserve delivery.
        maximum = con.execute("SELECT COALESCE(MAX(id),0) FROM messages").fetchone()[0]
        if after is not None and after > maximum:
            after = None  # Runtime DB was reset/replaced; resume with its recent tail.
            result["reset"] = True
        where = "m.role IN ('user','assistant','tool')"
        params = []
        if after is not None:
            where += " AND m.id > ?"
            params.append(after)
        direction = "ASC" if after is not None else "DESC"
        rows = list(con.execute(
            "SELECT m.id, m.session_id, m.role, substr(m.content,1,32768) AS content, m.timestamp, " + optional +
            ", " + source + " AS source, " + title + " AS title FROM messages m "
            "LEFT JOIN sessions s ON s.id=m.session_id WHERE " + where + " ORDER BY m.id " + direction + " LIMIT ?",
            (*params, limit + 1)))
        result["more"] = after is not None and len(rows) > limit
        rows = rows[:limit]
        if after is None:
            rows.reverse()
        result["events"] = [event for row in rows for event in _events(row)]
        # Newer runtimes also record progress while waiting on a model/tool or
        # approval. This is independent of new chat rows and of the cursor.
        if {"last_activity_at", "last_activity_description"} <= session_columns:
            progress = con.execute(
                "SELECT s.id, s.last_activity_at AS at, substr(s.last_activity_description,1,32768) AS text, " +
                source + " AS source, " + title + " AS title FROM sessions s "
                "WHERE s.last_activity_at IS NOT NULL AND s.last_activity_description IS NOT NULL "
                "ORDER BY s.last_activity_at DESC LIMIT 8").fetchall()
            for item in reversed(progress):
                result["events"].append({"id": "%s:activity:%s" % (item["id"], item["at"]),
                    "at": item["at"], "session_id": item["id"], "kind": "runtime.activity",
                    "source": safe_text(item["source"] or "runtime"),
                    "session_title": safe_text(item["title"]), "text": safe_text(item["text"])})
            result["events"].sort(key=lambda event: event["at"])
        result["cursor"] = rows[-1]["id"] if rows else (after if after is not None else maximum)
        result["available"] = True
    except (sqlite3.Error, OSError, ValueError):
        result["notice"] = "Runtime activity could not be read. Retrying shortly."
    finally:
        if con is not None:
            con.close()
    return result


def handle(req, crew):
    """GET /api/agents/activity for the server: resolve the crew key, validate, reply."""
    query = {k: v[0] for k, v in req._query().items()}
    key = str(query.get("agent") or "").lower()
    member = next((m for m in crew if str(m.get("key", "")).lower() == key), None)
    if member is None:
        return req._send(404, {"error": "No such agent"})
    try:
        after = int(query["after"]) if "after" in query else None
        limit = int(query.get("limit", 100))
        if after is not None and not 0 <= after <= 2**63 - 1 or not 1 <= limit <= 100:
            raise ValueError()
    except (ValueError, TypeError):
        return req._send(400, {"error": "Use a nonnegative activity cursor and a limit from 1 to 100"})
    req._send(200, snapshot({"code": member["key"], "home": Path(member["home"])}, after, limit))
