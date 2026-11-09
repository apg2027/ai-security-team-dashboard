#!/usr/bin/env python3
"""Poll GitHub through Composio and cache what Home needs: reviews, PRs, builds, notifications.

Same shape as comms-poll.py, for the same reasons: the dashboard refreshes every 3 seconds,
Composio bills per call (20,000/month on the free tier, shared with mail and calendar), and a
plain script costs no model tokens. This does TWO calls per refresh, at most once every
15 minutes, and only between 07:00 and 23:00 local:

    POST https://api.github.com/graphql     one fixed, read-only query (no mutations)
    GET  https://api.github.com/notifications   unread notifications

READ-ONLY BY DESIGN. The GraphQL text below is a constant `query`; repo names travel as
variables, never as text spliced into the query. Do not add a mutation or a write call here.

Repos: the ones picked in Connections > GitHub (`home_repos`), then the account's most recently
pushed repos, up to MAX_REPOS. A picked repo the token cannot see (an org that restricts OAuth
apps, a typo, a deleted repo) is reported by name so Home can say why, not silently dropped.

Usage:  github-poll.py [--force]      (--force ignores the 15-minute floor and the hours)
Writes: github-cache.json next to this script. Never raises into the caller.
"""
import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ["JMC_DATA_DIR"]) if os.environ.get("JMC_DATA_DIR") else HERE.parent / "app" / "data"
# The packaged app's bundle is sealed, so its state goes to the data folder, never beside this script.
STATE_DIR = DATA_DIR / "personal" if os.environ.get("MPA_RUNTIME") == "packaged" else HERE
STATE_DIR.mkdir(parents=True, exist_ok=True)
CACHE = STATE_DIR / "github-cache.json"
LOCKFILE = STATE_DIR / "github-poll.lock"
CONNECTIONS = DATA_DIR / "connections.json"
def find_composio():
    for candidate in [
        shutil.which("composio"),
        "/usr/local/bin/composio",
        Path.home() / ".local" / "bin" / "composio",
        Path.home() / ".composio" / "composio",
        "/root/.composio/composio",
    ]:
        if candidate:
            try:
                p = Path(candidate)
                if p.is_file():
                    return p
            except OSError:
                pass
    return Path.home() / ".composio" / "composio"

COMPOSIO = find_composio()

MIN_INTERVAL_MIN = 15
ACTIVE_HOURS = (7, 23)
CALL_TIMEOUT = 90
MAX_REPOS = 8          # tracked repos (picked + recently pushed)
MAX_PICKED = 8
RECENT_REPOS = 6       # recently pushed repos fetched alongside the picked ones
MAX_ROWS = 8           # rows kept per list
REPO_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}$")

# Crew members by the branch prefix their pull requests use (dev/fix-x, research/notes, ...).
AGENT_BRANCHES = {"dev": "Dev", "research": "Research", "assistant": "Assistant",
                  "scylax": "Scylax", "jarvis": "Scylax", "agent": "Agent",
                  "claude": "Agent", "bot": "Agent"}
# Text agent-written PR descriptions carry (Claude Code adds the first; crews often the rest).
AGENT_MARKERS = ("generated with [claude code]", "generated with claude code",
                 "co-authored-by: claude", "\U0001F916")

PR_FIELDS = """
  number title url isDraft createdAt updatedAt headRefName reviewDecision mergeable
  body
  author { __typename login }
  repository { nameWithOwner }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
"""
REPO_FIELDS = """
  nameWithOwner url pushedAt isArchived
  defaultBranchRef { name target { ... on Commit {
    oid committedDate url
    statusCheckRollup { state }
    checkSuites(last: 8) { nodes { status conclusion updatedAt app { slug }
      workflowRun { url runNumber event workflow { name } } } }
  } } }
  pullRequests(states: OPEN, first: 6, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { ...PR } }
"""


def build_query(picked):
    """A fixed read-only query. Picked repos become aliased lookups bound to variables."""
    params, lookups, variables = [], [], {}
    for i, full in enumerate(picked):
        owner, name = full.split("/", 1)
        params += [f"$o{i}: String!", f"$n{i}: String!"]
        variables[f"o{i}"], variables[f"n{i}"] = owner, name
        lookups.append(f"  r{i}: repository(owner: $o{i}, name: $n{i}) {{ ...Repo }}")
    head = f"query({', '.join(params)})" if params else "query"
    text = f"""{head} {{
  viewer {{ login
    repositories(first: {RECENT_REPOS}, orderBy: {{field: PUSHED_AT, direction: DESC}},
                 ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER], isArchived: false) {{
      nodes {{ ...Repo }} }} }}
{chr(10).join(lookups)}
  reviews: search(query: "is:open is:pr review-requested:@me archived:false sort:updated-desc", type: ISSUE, first: {MAX_ROWS}) {{ issueCount nodes {{ ...PR }} }}
  mine: search(query: "is:open is:pr author:@me archived:false sort:updated-desc", type: ISSUE, first: 10) {{ issueCount nodes {{ ...PR }} }}
  issues: search(query: "is:open is:issue assignee:@me archived:false sort:updated-desc", type: ISSUE, first: 4) {{
    issueCount nodes {{ ... on Issue {{ number title url updatedAt repository {{ nameWithOwner }} }} }} }}
}}
fragment Repo on Repository {{{REPO_FIELDS}}}
fragment PR on PullRequest {{{PR_FIELDS}}}
"""
    assert "mutation" not in text.lower()
    return text, variables


# ---------------------------------------------------------------- settings and calls
def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(value, indent=2))
    os.replace(tmp, path)


def settings():
    """(account, picked repos) from Connections > GitHub."""
    try:
        data = json.loads(CONNECTIONS.read_text())
        row = data.get("github") if isinstance(data, dict) else None
        row = row if isinstance(row, dict) else {}
    except (OSError, json.JSONDecodeError):
        row = {}
    account = row.get("account") if isinstance(row.get("account"), str) and len(row["account"]) <= 256 else ""
    picked = row.get("home_repos") if isinstance(row.get("home_repos"), list) else []
    picked = [r for r in dict.fromkeys(picked) if isinstance(r, str) and REPO_RE.match(r)][:MAX_PICKED]
    off = bool(row.get("paused") or row.get("removed"))
    return account, picked, off


def proxy(url, account, method="GET", body=None):
    """One Composio proxy call. Returns (parsed_json, error_string)."""
    composio_bin = find_composio()
    try:
        if not composio_bin.is_file():
            return None, "composio CLI not found"
    except OSError:
        return None, "composio CLI not found"
    command = [str(composio_bin), "proxy", url, "--toolkit", "github", "--method", method]
    if account:
        command += ["--account", account]
    tmp = None
    try:
        if body is not None:
            tmp = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False)
            json.dump(body, tmp)
            tmp.close()
            command += ["-H", "content-type: application/json", "-d", "@" + tmp.name]
        r = subprocess.run(command, capture_output=True, text=True, timeout=CALL_TIMEOUT,
                           stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return None, f"GitHub timed out after {CALL_TIMEOUT}s"
    except (subprocess.SubprocessError, OSError) as e:
        return None, f"GitHub call failed to start: {e}"
    finally:
        if tmp is not None:
            try:
                os.unlink(tmp.name)
            except OSError:
                pass
    text = (r.stdout or "").strip()
    if not text:
        return None, f"GitHub returned nothing ({(r.stderr or '').strip()[:120]})"
    try:
        out = json.loads(text)
    except json.JSONDecodeError:
        return None, "GitHub returned an unreadable response"
    # The CLI sometimes wraps the provider response.
    if isinstance(out, dict) and "body" in out and ("status" in out or "status_code" in out):
        out = out["body"]
        if isinstance(out, str):
            try:
                out = json.loads(out)
            except json.JSONDecodeError:
                return None, "GitHub returned an unreadable response"
    if isinstance(out, dict) and out.get("message") and str(out.get("status", "")).startswith(("4", "5")):
        return None, str(out["message"])[:200]
    return out, None


# ---------------------------------------------------------------- normalising
def _s(value, limit=200):
    return value[:limit] if isinstance(value, str) else ""


def _rollup(pr):
    try:
        return (pr["commits"]["nodes"][0]["commit"]["statusCheckRollup"] or {}).get("state")
    except (KeyError, IndexError, TypeError):
        return None


def checks_state(state):
    """GitHub rollup -> 'passing' | 'failing' | 'running' | None."""
    return {"SUCCESS": "passing", "FAILURE": "failing", "ERROR": "failing",
            "PENDING": "running", "EXPECTED": "running"}.get(state or "")


def agent_of(pr):
    """Which crew member (or bot) opened this PR, or '' for a person."""
    author = pr.get("author") or {}
    branch = _s(pr.get("headRefName")).lower()
    prefix = re.split(r"[/_-]", branch, maxsplit=1)[0] if branch else ""
    if prefix in AGENT_BRANCHES:
        return AGENT_BRANCHES[prefix]
    if author.get("__typename") == "Bot" or _s(author.get("login")).endswith("[bot]"):
        return _s(author.get("login")).replace("[bot]", "") or "Bot"
    body = _s(pr.get("body"), 20000).lower()
    if any(marker in body for marker in AGENT_MARKERS):
        return "Agent"
    return ""


def normalise_pr(pr):
    if not isinstance(pr, dict) or not pr.get("url"):
        return None
    decision = {"APPROVED": "approved", "CHANGES_REQUESTED": "changes requested",
                "REVIEW_REQUIRED": "review required"}.get(pr.get("reviewDecision") or "", "")
    return {
        "repo": _s((pr.get("repository") or {}).get("nameWithOwner"), 140),
        "number": pr.get("number") if isinstance(pr.get("number"), int) else None,
        "title": _s(pr.get("title")) or "Untitled pull request",
        "url": _s(pr.get("url"), 300),
        "author": _s((pr.get("author") or {}).get("login"), 60),
        "branch": _s(pr.get("headRefName"), 120),
        "draft": bool(pr.get("isDraft")),
        "checks": checks_state(_rollup(pr)),
        "review": decision,
        "conflicts": pr.get("mergeable") == "CONFLICTING",
        "agent": agent_of(pr),
        "updated_at": _s(pr.get("updatedAt"), 40),
        "created_at": _s(pr.get("createdAt"), 40),
    }


def normalise_repo(repo):
    """Latest default-branch build for one repo."""
    if not isinstance(repo, dict) or not repo.get("nameWithOwner"):
        return None
    ref = repo.get("defaultBranchRef") or {}
    target = ref.get("target") or {}
    suites = [s for s in ((target.get("checkSuites") or {}).get("nodes") or []) if isinstance(s, dict)]
    runs = []
    for suite in suites:
        run = suite.get("workflowRun") or {}
        if not run:
            continue  # app checks without an Actions run (deploy previews etc.) are in the rollup
        conclusion = (suite.get("conclusion") or "").upper()
        status = "failing" if conclusion in ("FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED") else \
                 "passing" if conclusion in ("SUCCESS", "NEUTRAL", "SKIPPED") else \
                 "cancelled" if conclusion == "CANCELLED" else "running"
        runs.append({"workflow": _s(((run.get("workflow") or {}).get("name")), 80) or "Workflow",
                     "status": status, "url": _s(run.get("url"), 300),
                     "at": _s(suite.get("updatedAt"), 40)})
    state = checks_state((target.get("statusCheckRollup") or {}).get("state"))
    if state is None and runs:
        state = "failing" if any(r["status"] == "failing" for r in runs) else \
                "running" if any(r["status"] == "running" for r in runs) else "passing"
    url = _s(repo.get("url"), 300)
    failing = next((r for r in runs if r["status"] == "failing"), None)
    return {
        "repo": _s(repo["nameWithOwner"], 140),
        "url": url,
        "branch": _s(ref.get("name"), 80),
        "pushed_at": _s(repo.get("pushedAt"), 40),
        "state": state,                      # None: this repo has no checks at all
        "runs": runs[-4:],
        "link": (failing or {}).get("url") or (url + "/actions" if url else ""),
        "at": _s(target.get("committedDate"), 40),
    }


def html_url(api_url, repo, kind):
    """Notification subject API URL -> the page a person opens."""
    if kind in ("CheckSuite", "WorkflowRun") or not api_url:
        return f"https://github.com/{repo}/actions" if repo else "https://github.com/notifications"
    m = re.match(r"^https://api\.github\.com/repos/([^/]+/[^/]+)/(pulls|issues|commits|releases)/([^/?#]+)", api_url)
    if not m:
        return f"https://github.com/{repo}" if repo else "https://github.com/notifications"
    section = {"pulls": "pull", "issues": "issues", "commits": "commit", "releases": "releases"}[m.group(2)]
    return f"https://github.com/{m.group(1)}/{section}/{m.group(3)}"


def normalise_notification(n):
    if not isinstance(n, dict) or not n.get("unread", True):
        return None
    subject = n.get("subject") or {}
    repo = _s((n.get("repository") or {}).get("full_name"), 140)
    kind = _s(subject.get("type"), 40)
    title = _s(subject.get("title")) or "GitHub notification"
    reason = _s(n.get("reason"), 40)
    failed = reason == "ci_activity" and bool(re.search(r"\b(fail|failed|failure|cancelled|timed out)\b", title, re.I))
    return {"repo": repo, "title": title, "reason": reason, "kind": kind,
            "failed": failed, "url": html_url(_s(subject.get("url"), 300), repo, kind),
            "at": _s(n.get("updated_at"), 40)}


def failed_branch(title):
    """'CI workflow run failed for feature/x branch' -> 'feature/x' ('' if not in that form)."""
    match = re.search(r"\bfor (\S+) branch\b", title or "")
    return match.group(1) if match else ""


def summarise(graph, notifications, picked):
    """Raw GraphQL + REST payloads -> the cache document Home reads."""
    data = (graph or {}).get("data") or {}
    viewer = data.get("viewer") or {}
    login = _s(viewer.get("login"), 60)

    # Picked repos are a filter: once the owner chooses any, Home shows only those repos
    # (their builds, PRs, reviews, issues and notifications). With none picked, Home falls
    # back to the most recently pushed repos and everything account-wide.
    allowed = {p.lower() for p in picked}
    keep = (lambda repo: (repo or "").lower() in allowed) if allowed else (lambda repo: True)

    # Repos: picked first (in the owner's order), then recently pushed, de-duplicated.
    repos, seen, missing = [], set(), []
    for i, full in enumerate(picked):
        node = data.get(f"r{i}")
        if not node:
            missing.append(full)
            continue
        row = normalise_repo(node)
        if row and row["repo"].lower() not in seen:
            seen.add(row["repo"].lower()); row["picked"] = True; repos.append(row)
    recent_nodes = [] if allowed else ((viewer.get("repositories") or {}).get("nodes") or [])
    for node in recent_nodes:
        row = normalise_repo(node)
        if row and row["repo"].lower() not in seen and len(repos) < MAX_REPOS:
            seen.add(row["repo"].lower()); row["picked"] = False; repos.append(row)

    # Pull requests: dedupe by URL. "mine" = authored by the owner OR an agent PR in a tracked repo.
    reviews = [p for p in map(normalise_pr, ((data.get("reviews") or {}).get("nodes") or [])) if p and keep(p["repo"])]
    by_url = {}
    for pr in map(normalise_pr, ((data.get("mine") or {}).get("nodes") or [])):
        if pr and keep(pr["repo"]):
            by_url[pr["url"]] = pr
    tracked_nodes = list(recent_nodes) + [data.get(f"r{i}") for i in range(len(picked))]
    for node in tracked_nodes:
        for pr in map(normalise_pr, (((node or {}).get("pullRequests") or {}).get("nodes") or [])):
            if pr and (pr["agent"] or pr["author"] == login) and pr["url"] not in by_url:
                by_url[pr["url"]] = pr
    review_urls = {p["url"] for p in reviews}
    mine = [p for p in by_url.values() if p["url"] not in review_urls]
    # Newest first, then anything blocked (failing checks, conflicts, changes requested) on top.
    mine.sort(key=lambda p: p["updated_at"], reverse=True)
    mine.sort(key=lambda p: 0 if (p["checks"] == "failing" or p["conflicts"] or p["review"] == "changes requested") else 1)

    issues_block = data.get("issues") or {}
    issues = [{"repo": _s((i.get("repository") or {}).get("nameWithOwner"), 140), "number": i.get("number"),
               "title": _s(i.get("title")) or "Untitled issue", "url": _s(i.get("url"), 300),
               "updated_at": _s(i.get("updatedAt"), 40)}
              for i in (issues_block.get("nodes") or []) if isinstance(i, dict) and i.get("url")]
    issues = [i for i in issues if keep(i["repo"])]

    # Latest known checks per (repo, branch): open PR heads plus each repo's default branch.
    branch_state = {}
    for node in tracked_nodes:
        for pr in map(normalise_pr, (((node or {}).get("pullRequests") or {}).get("nodes") or [])):
            if pr and pr["branch"]:
                branch_state[(pr["repo"].lower(), pr["branch"])] = pr["checks"]
    for pr in list(by_url.values()) + reviews:
        if pr["branch"]:
            branch_state[(pr["repo"].lower(), pr["branch"])] = pr["checks"]
    for r in repos:
        if r["branch"] and r["state"]:
            branch_state[(r["repo"].lower(), r["branch"])] = r["state"]

    notes, seen_notes = [], set()
    raw_notes = sorted((n for n in map(normalise_notification, notifications if isinstance(notifications, list) else [])
                        if n and keep(n["repo"])), key=lambda n: n["at"], reverse=True)
    for n in raw_notes:
        # GitHub leaves a build-failed notification unread forever. Once that branch's latest
        # checks pass, it is fixed and there is nothing to act on, so drop it.
        if n["failed"] and branch_state.get((n["repo"].lower(), failed_branch(n["title"]))) == "passing":
            continue
        # Repeated runs of the same failure arrive as identical notifications; keep the newest.
        key = (n["repo"].lower(), n["title"])
        if key in seen_notes:
            continue
        seen_notes.add(key)
        notes.append(n)
    notes.sort(key=lambda n: n["at"], reverse=True)
    notes.sort(key=lambda n: 0 if n["failed"] else 1)

    failing_builds = [r for r in repos if r["state"] == "failing"]
    failing_prs = [p for p in mine if p["checks"] == "failing"]
    return {
        "login": login,
        "repos": repos,
        "missing": missing,
        # Recently pushed repo names, unfiltered: only for the Settings picker's suggestions.
        "recent": [_s(n.get("nameWithOwner"), 140) for n in ((viewer.get("repositories") or {}).get("nodes") or [])
                   if isinstance(n, dict) and n.get("nameWithOwner")],
        "reviews": reviews[:MAX_ROWS],
        # Search totals are account-wide; when filtering, count only what was kept.
        "review_count": len(reviews) if allowed else (data.get("reviews") or {}).get("issueCount", len(reviews)),
        "prs": mine[:MAX_ROWS],
        "issues": issues,
        "issue_count": len(issues) if allowed else issues_block.get("issueCount", len(issues)),
        "notifications": notes[:MAX_ROWS],
        "notification_count": len(notes),
        "failures": len(failing_builds) + len(failing_prs),
        "failing_repos": [r["repo"] for r in failing_builds],
    }


# ---------------------------------------------------------------- run
def load_cache():
    try:
        value = json.loads(CACHE.read_text())
        return value if isinstance(value, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def should_poll(force):
    if force:
        return True, ""
    prev = load_cache().get("checked_at")
    if not prev:
        return True, "initial reading"
    now = datetime.now().astimezone()
    if not (ACTIVE_HOURS[0] <= now.hour < ACTIVE_HOURS[1]):
        return False, f"outside active hours {ACTIVE_HOURS[0]}-{ACTIVE_HOURS[1]}"
    try:
        age = (datetime.now(timezone.utc) - datetime.fromisoformat(prev)).total_seconds() / 60
        if age < MIN_INTERVAL_MIN:
            return False, f"cache is only {age:.1f} min old"
    except ValueError:
        pass
    return True, ""


def poll(account, picked):
    query, variables = build_query(picked)
    graph, err = proxy("https://api.github.com/graphql", account, "POST", {"query": query, "variables": variables})
    if err:
        return None, err
    if not isinstance(graph, dict) or not isinstance(graph.get("data"), dict):
        errors = (graph or {}).get("errors") if isinstance(graph, dict) else None
        return None, _s((errors or [{}])[0].get("message") if errors else "", 200) or "GitHub returned no data"
    notes, note_err = proxy("https://api.github.com/notifications?per_page=30", account)
    result = summarise(graph, notes if not note_err else [], picked)
    if note_err:
        result["notifications_error"] = note_err
    return result, None


def main():
    force = "--force" in sys.argv
    lock = LOCKFILE.open("a+")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("skipped: another GitHub refresh is running")
        return 0
    ok, why = should_poll(force)
    if not ok:
        print(f"skipped: {why}")
        return 0
    account, picked, off = settings()
    now = datetime.now(timezone.utc).isoformat()
    previous = load_cache()
    if off:
        atomic_json(CACHE, {"schema_version": 1, "checked_at": now, "connected": False,
                            "error": "GitHub is paused or removed in Connections", "picked": picked})
        return 0
    result, err = poll(account, picked)
    if err:
        # Keep the last good reading, say it failed and when.
        out = dict(previous) if previous.get("account_id") == account else {}
        out.update({"schema_version": 1, "checked_at": now, "last_attempt_at": now,
                    "connected": bool(out.get("last_success_at")), "error": err,
                    "account_id": account, "picked": picked})
        atomic_json(CACHE, out)
        print(f"github: {err}")
        return 0
    atomic_json(CACHE, {"schema_version": 1, "checked_at": now, "last_attempt_at": now,
                        "last_success_at": now, "connected": True, "error": "",
                        "account_id": account, "picked": picked, "calls_made": 2, **result})
    print(f"github: {len(result['repos'])} repos, {result['failures']} failing, "
          f"{result['review_count']} reviews, {result['notification_count']} notifications")
    return 0


if __name__ == "__main__":
    sys.exit(main())
