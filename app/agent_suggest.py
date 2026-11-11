"""Which agents fit a mission goal: ranked from their role and from what is on their Library shelf.

GET /api/work/suggest?q=<goal> returns the best few crew members for the goal, each with the reasons (role words
that matched, how many of its documents match, the best of them). The mission form shows them as suggestions; the
owner still picks. Atlas is left out because every mission already has Atlas checking and summing up.

The shelf is what an agent can actually work from, so it counts for more than the role line: Trace's role says "AI
Product Security" and its shelf holds the AI register and assessments, so "chatbot" finds Trace through both.
Related words count too ("vuln" finds vulnerability records, "chatbot" finds LLM documents), at half weight.
"""
from __future__ import annotations

import re
import threading
from pathlib import Path

STOP = set("""a an and are as at be by can could do does for from get give how i in is it its list me my of on or our
please should show tell that the their them then there these this to us want was we what when where which who why will
with would you your about across all any each find into make over per some than up out
management review reviews security safe report reports summary check assess assessment""".split())
# The second line is words nearly every shelf uses: "management" matched Risk Management documents for a
# vulnerability-management goal, and "review" matched access reviews for an incident review.

# Words that mean the same thing for the purpose of picking an agent. A query word pulls in its group at half weight.
GROUPS = [
    "vulnerability vuln cve cvss patching remediation sla finding exploit exposure weakness",
    "ai llm chatbot model prompt gpt machine learning copilot genai gateway",
    "incident breach ransomware response postmortem compromise attack outage",
    "identity access iam mfa sso privileged account password login joiner leaver",
    "cloud azure aws posture storage subscription network firewall segmentation vpn",
    "compliance audit pci sox nist regulation evidence policy insurance control",
    "risk appetite exception register likelihood impact",
    "threat campaign intel intelligence ioc actor advisory",
    "detection alert siem monitoring telemetry logging triage",
    "code development pipeline sast pentest penetration devsecops release secret sbom",
    "phishing email bec invoice fraud payment",
]
TITLE_WEIGHT, BODY_WEIGHT, ROLE_WEIGHT, TOP_DOCS = 3.0, 1.0, 4.0, 5


def stem(word: str) -> str:
    w = word.lower()
    for suffix, repl in (("ies", "y"), ("ing", ""), ("ed", ""), ("es", ""), ("s", "")):
        if len(w) > len(suffix) + 3 and w.endswith(suffix):
            return w[: -len(suffix)] + repl
    return w


def words(text: str) -> list[str]:
    return [stem(w) for w in re.findall(r"[A-Za-z][A-Za-z0-9]+", text or "") if w.lower() not in STOP]


_GROUP_OF: dict[str, set[str]] = {}
for line in GROUPS:
    group = {stem(w) for w in line.split()}
    for w in group:
        _GROUP_OF.setdefault(w, set()).update(group)


def query_terms(query: str) -> dict[str, float]:
    """Each query word at weight 1, the other words of its group at 0.5."""
    terms: dict[str, float] = {}
    for w in words(query):
        terms[w] = 1.0
    for w in list(terms):
        for other in _GROUP_OF.get(w, ()):
            terms.setdefault(other, 0.5)
    return terms


_lock = threading.Lock()
_shelves: dict[str, tuple[tuple, list[dict]]] = {}


def shelf_index(folder: Path) -> list[dict]:
    """Title and word set of every document on one shelf, cached until a file changes."""
    try:
        files = sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ".md")
        key = tuple((p.name, p.stat().st_mtime_ns) for p in files)
    except OSError:
        return []
    with _lock:
        cached = _shelves.get(str(folder))
        if cached and cached[0] == key:
            return cached[1]
    docs = []
    for p in files:
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        title = next((line[2:].strip() for line in text.splitlines() if line.startswith("# ")), p.stem)
        docs.append({"title": title, "title_words": set(words(title)), "body_words": set(words(text))})
    with _lock:
        _shelves[str(folder)] = (key, docs)
    return docs


def suggest(query: str, crew: list[dict], content_dir: Path, limit: int = 4) -> list[dict]:
    terms = query_terms(query)
    if not terms:
        return []
    ranked = []
    for member in crew:
        if member.get("key") == "default":
            continue
        role_text = " ".join(str(member.get(k) or "") for k in ("name", "role", "tagline"))
        role_words = set(words(role_text))
        role_hits = [t for t in terms if t in role_words]
        role_score = sum(ROLE_WEIGHT * terms[t] for t in role_hits)
        scored = []
        for doc in shelf_index(Path(content_dir) / member["key"]):
            s = sum(w * (TITLE_WEIGHT if t in doc["title_words"] else BODY_WEIGHT if t in doc["body_words"] else 0)
                    for t, w in terms.items())
            if s > 0:
                scored.append((s, doc["title"]))
        scored.sort(key=lambda x: -x[0])
        shelf_score = sum(s for s, _ in scored[:TOP_DOCS])
        total = role_score + shelf_score
        if total <= 0:
            continue
        reasons = []
        if role_hits:
            reasons.append(f"Role: {member.get('role') or member.get('tagline') or member.get('name')}")
        if scored:
            reasons.append(f"{len(scored)} matching document{'s' if len(scored) != 1 else ''}, such as {scored[0][1]}")
        ranked.append({"key": member["key"], "name": member.get("name") or member["key"], "role": member.get("role") or "",
                       "score": round(total, 1), "reasons": reasons, "documents": [t for _, t in scored[:3]]})
    ranked.sort(key=lambda r: -r["score"])
    if not ranked:
        return []
    # Keep the clear matches: anything at least a third as strong as the best one.
    floor = ranked[0]["score"] / 3
    return [r for r in ranked if r["score"] >= floor][:limit]
