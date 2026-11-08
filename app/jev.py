#!/usr/bin/env python3
"""Jev routing (ported from Alfred's server/jev.py).

Jev 1.13 from TypeSafe does not write, it decides. With the owner's Jev key (TypeSafe or OpenRouter) and two
models chosen in Settings > Jev routing, every dashboard turn asks Jev one question first: is this light work
or strong work? Light runs on the owner's light model, strong on the strong one, for that turn only; the
agent, its memory and its conversation stay the same. When Jev is unsure (under 80%) the strong model is
used, so hard work never lands on the cheaper model.

A chat keeps one model while it is active, so the model's prompt cache keeps being reused: a light chat moves
to the strong model once when Jev is fairly sure a message needs it and stays there, and the owner can move it
by hand. After ROUTE_IDLE of quiet the cache is cold anyway, so Jev chooses again.

Jarvis differences from Alfred, and only these:
  * State lives in app/data/jev.db (settings, routes, decision log) instead of Alfred's shared store.
  * The key lives in ~/.jarvis-secrets/jev.key, beside the ElevenLabs key, mode 600.
  * The crew comes from server.py through set_roster(); a conversation is the agent's newest Hermes session.
  * The chosen model reaches Hermes as `hermes chat -m <model> --provider <provider>` for that turn only;
    the agent's config.yaml is never touched.
"""
import json
import math
import os
import pwd
import sqlite3
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

SERVICES = {
    "openrouter": {"url": "https://openrouter.ai/api/alpha/decisions", "model": "typesafe/jev-1.13", "name": "OpenRouter",
                   "check": "https://openrouter.ai/api/v1/key"},
    "typesafe": {"url": "https://api.typesafe.ai/v1/systemone", "model": "jev-latest", "name": "TypeSafe",
                 "check": "https://api.typesafe.ai/v1/models"},
}
PRICE_PER_INPUT_TOKEN = 0.042 / 1_000_000      # TypeSafe; answers are free
ROUTE_IDLE = 30 * 60
SOURCE = "dashboard"                            # the owner's chat: sticky routing
SKIP_SOURCES = ("probe", "polish")              # a probe tests the agent's OWN model
CATALOG_TTL = 15 * 60
DECISION_TIMEOUT_S = 3

DATA_DIR = Path(os.environ.get("JMC_DATA_DIR") or (Path(__file__).resolve().parent / "data"))
DB_PATH = DATA_DIR / "jev.db"
KEY = Path(os.environ.get("JMC_JEV_KEY") or (Path(pwd.getpwuid(os.getuid()).pw_dir) / ".jarvis-secrets" / "jev.key"))

_catalog = {"at": 0, "models": {}}
_catalog_lock = threading.Lock()
_db_lock = threading.RLock()
_roster = lambda: []                            # replaced by server.py via set_roster()
_current_conv = lambda agent: None              # replaced by server.py via set_roster()

SCHEMA = """
CREATE TABLE IF NOT EXISTS jev_settings (
    k TEXT PRIMARY KEY,
    v TEXT
);
CREATE TABLE IF NOT EXISTS jev_routes (
    agent    TEXT NOT NULL,
    conv     TEXT NOT NULL,
    tier     TEXT NOT NULL,
    model    TEXT NOT NULL,
    provider TEXT,
    by       TEXT NOT NULL,
    last     REAL NOT NULL,
    PRIMARY KEY (agent, conv)
);
CREATE TABLE IF NOT EXISTS jev_log (
    id         INTEGER PRIMARY KEY,
    at         REAL NOT NULL,
    agent      TEXT,
    tier       TEXT,
    conf       REAL,
    cost       REAL,
    latency_ms REAL
);
CREATE INDEX IF NOT EXISTS idx_jev_log_at ON jev_log(at);
"""


class JevError(Exception):
    pass


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


# --------------------------------------------------------------------------- storage

def _connect():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA)
    return conn


def _execute(sql, params=()):
    with _db_lock:
        conn = _connect()
        try:
            conn.execute(sql, params)
            conn.commit()
        finally:
            conn.close()


def _query(sql, params=()):
    with _db_lock:
        conn = _connect()
        try:
            return [dict(r) for r in conn.execute(sql, params).fetchall()]
        finally:
            conn.close()


def _one(sql, params=()):
    rows = _query(sql, params)
    return rows[0] if rows else None


def _settings():
    return {r["k"]: r["v"] for r in _query("SELECT k, v FROM jev_settings")}


def _save_settings(values):
    with _db_lock:
        conn = _connect()
        try:
            conn.executemany("INSERT OR REPLACE INTO jev_settings(k, v) VALUES(?, ?)", list(values.items()))
            conn.commit()
        finally:
            conn.close()


def _audit(action, detail):
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        with open(DATA_DIR / "jev-audit.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"at": time.time(), "actor": "operator", "action": action, "detail": detail}) + "\n")
    except OSError:
        pass


# --------------------------------------------------------------------------- roster

def set_roster(agents, current_conv):
    """agents() -> [{key, provider, model}] for the active crew; current_conv(key) -> the live session id."""
    global _roster, _current_conv
    _roster, _current_conv = agents, current_conv


def _assigned():
    out = set()
    for a in _roster() or []:
        model = str(a.get("model") or "").strip()
        if model:
            out.add((a.get("provider") or None, model))
    return out


# --------------------------------------------------------------------------- config

def key():
    try:
        with open(KEY, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def _cfg():
    s = _settings()

    def obj(k):
        try:
            v = json.loads(s.get(k) or "{}")
            return v if isinstance(v, dict) else {}
        except ValueError:
            return {}
    prov = s.get("jev_provider") or "openrouter"
    light, strong = obj("jev_light"), obj("jev_strong")
    auto = s.get("jev_auto") == "1" or ("jev_auto" not in s and not light and not strong)
    return {"enabled": s.get("jev_enabled") == "1", "provider": prov if prov in SERVICES else "openrouter",
            "light": light, "strong": strong, "auto": auto}


def discover(refresh=False):
    """Compare models actually assigned to active agents using OpenRouter benchmark and price data.

    Models without Artificial Analysis intelligence scores and both token prices remain unclassified.
    The catalog is public, cached, and never used to alter an agent's own model configuration.
    """
    assigned = sorted(_assigned(), key=lambda row: (row[0] or "", row[1]))
    openrouter_ids = {name for provider, name in assigned if provider == "openrouter" and name}
    catalog = {}
    error = None
    if openrouter_ids:
        with _catalog_lock:
            if refresh or time.time() - _catalog["at"] >= CATALOG_TTL:
                try:
                    req = urllib.request.Request("https://openrouter.ai/api/v1/models",
                                                 headers={"Accept": "application/json", "User-Agent": "SCYLAX/1.0"})
                    with urllib.request.urlopen(req, timeout=20) as response:
                        data = json.loads(response.read().decode("utf-8"))
                    _catalog["models"] = {str(item.get("id")): item for item in data.get("data", [])
                                          if isinstance(item, dict) and item.get("id")}
                    _catalog["at"] = time.time()
                except (urllib.error.URLError, OSError, ValueError, TimeoutError):
                    error = "OpenRouter model metadata is temporarily unavailable."
                    _catalog["at"] = time.time() - (CATALOG_TTL - 60)
            catalog = _catalog["models"]

    candidates = []
    for provider, name in assigned:
        if not name:
            continue
        item = catalog.get(name) if provider == "openrouter" else None
        bench = ((item or {}).get("benchmarks") or {}).get("artificial_analysis") or {}
        pricing = (item or {}).get("pricing") or {}
        try:
            score = float(bench["intelligence_index"])
            input_price, output_price = float(pricing["prompt"]), float(pricing["completion"])
            classified = all(math.isfinite(v) and v >= 0 for v in (score, input_price, output_price))
        except (KeyError, TypeError, ValueError):
            score, input_price, output_price, classified = None, None, None, False
        candidates.append({"name": name, "provider": provider, "classified": classified,
                           "intelligence": score if classified else None,
                           "inputPrice": input_price if classified else None,
                           "outputPrice": output_price if classified else None})

    measured = [c for c in candidates if c["classified"]]
    pair = None
    if len(measured) >= 2:
        strong = max(measured, key=lambda c: c["intelligence"])
        cheaper = [c for c in measured if c["name"] != strong["name"]
                   and c["provider"] == strong["provider"] and c["intelligence"] < strong["intelligence"]
                   and c["inputPrice"] <= strong["inputPrice"]
                   and c["outputPrice"] <= strong["outputPrice"]
                   and (c["inputPrice"] < strong["inputPrice"] or c["outputPrice"] < strong["outputPrice"])]
        if cheaper:
            light = min(cheaper, key=lambda c: (c["inputPrice"] + c["outputPrice"]) / 2)
            pair = {"light": {"name": light["name"], "provider": light["provider"]},
                    "strong": {"name": strong["name"], "provider": strong["provider"]},
                    "basis": "OpenRouter Artificial Analysis intelligence score and published token prices"}
    return {"candidates": candidates, "suggested": pair, "error": error,
            "reason": None if pair else ("Assign two distinct OpenRouter models with benchmark and price metadata to active agents." if not error else error)}


def _sync_auto_pair(discovery):
    """Keep the automatically derived pair aligned with active assignments."""
    c = _cfg()
    pair = discovery.get("suggested")
    if not c["auto"]:
        return
    if pair:
        if c["light"] != pair["light"] or c["strong"] != pair["strong"]:
            _save_settings({"jev_light": json.dumps(pair["light"]), "jev_strong": json.dumps(pair["strong"])})
    elif c["light"] or c["strong"] or c["enabled"]:
        _save_settings({"jev_light": "{}", "jev_strong": "{}", "jev_enabled": "0"})


def ready():
    c = _cfg()
    return c if (c["enabled"] and key() and c["light"].get("name") and c["strong"].get("name")) else None


def _pair_is_assigned(c, provider):
    """Use a pair only while both models remain assigned to active agents on that provider."""
    if not provider or c["light"].get("provider") != provider or c["strong"].get("provider") != provider:
        return False
    try:
        assigned = _assigned()
        return all((provider, c[t]["name"]) in assigned for t in ("light", "strong"))
    except Exception:
        return False


def save_key(k):
    """Check the key with the service it belongs to, then keep it (mode 600). An empty key removes it."""
    k = (k or "").strip()
    if not k:
        try:
            os.remove(KEY)
        except OSError:
            pass
        _save_settings({"jev_enabled": "0"})
        return None
    tries = ["openrouter", "typesafe"] if k.startswith("sk-or-") else ["typesafe", "openrouter"]
    unreachable = False
    for p in tries:
        try:
            urllib.request.urlopen(urllib.request.Request(SERVICES[p]["check"], headers={"Authorization": "Bearer " + k}),
                                   timeout=10).read()
        except urllib.error.HTTPError as e:
            if e.code not in (401, 403):
                unreachable = True
            continue
        except (urllib.error.URLError, OSError):
            unreachable = True
            continue
        KEY.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(KEY.parent, 0o700)
        except OSError:
            pass
        fd = os.open(str(KEY), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(k)
        try:
            os.chmod(KEY, 0o600)
        except OSError:
            pass
        _save_settings({"jev_provider": p})
        return p
    if unreachable:
        raise JevError("Could not reach OpenRouter or TypeSafe to check the key. Try again.")
    raise JevError("Neither OpenRouter nor TypeSafe accepted that key.")


def decide(state, questions, timeout=10, tries=1):
    """One Jev request: (answers, cost in dollars)."""
    k = key()
    if not k:
        raise JevError("Add your Jev key first.")
    svc = SERVICES[_cfg()["provider"]]
    body = json.dumps({"model": svc["model"], "state": state, "questions": questions}).encode()
    req = urllib.request.Request(svc["url"], data=body, method="POST",
                                 headers={"Authorization": "Bearer " + k, "Content-Type": "application/json"})
    for attempt in range(tries):
        try:
            d = json.loads(urllib.request.urlopen(req, timeout=timeout).read())
            usage = d.get("usage") or {}
            cost = usage.get("cost")
            if cost is None:
                cost = int(usage.get("input_tokens") or 0) * PRICE_PER_INPUT_TOKEN
            return d["answers"], float(cost)
        except urllib.error.HTTPError as e:
            if e.code in (401, 402, 403):
                raise JevError("%s refused the Jev key (or the account is out of credit)." % svc["name"])
            if attempt == tries - 1:
                raise JevError("%s answered %d." % (svc["name"], e.code))
            time.sleep(1.5 * (attempt + 1))
        except (urllib.error.URLError, OSError, ValueError, KeyError):
            if attempt == tries - 1:
                raise JevError("%s could not be reached." % svc["name"])
            time.sleep(2)


QUESTION = {"tier": {
    "type": "choice", "instructions": "How demanding is this task for an AI agent?",
    "criteria": {"light": "Short, routine and low stakes: summaries, formatting, sorting, simple replies, looking something up.",
                 "strong": "Hard thinking or high stakes: code, plans with several steps, anything about money, contracts "
                           "or clients, long writing."}}}


def tier(task, agent=None):
    """('light'|'strong', confidence) or None when Jev is off or unreachable. Never raises."""
    if not ready():
        return None
    started = time.monotonic()
    try:
        answers, cost = decide(task[:6000], QUESTION, timeout=DECISION_TIMEOUT_S)
        a = answers["tier"]
        got = (a.get("choice"), float(a.get("confidence") or 0))
        outcome = got[0] if got[0] in ("light", "strong") else "unavailable"
        confidence = got[1] if outcome != "unavailable" else None
    except Exception:
        got, cost, outcome, confidence = None, 0.0, "unavailable", None
    latency_ms = round((time.monotonic() - started) * 1000, 1)
    try:
        _execute("INSERT INTO jev_log(at, agent, tier, conf, cost, latency_ms) VALUES(?,?,?,?,?,?)",
                 (time.time(), agent, outcome, confidence, cost, latency_ms))
    except Exception:
        pass
    if got and outcome != "unavailable":
        return got
    return None


def _model(c, t, by):
    m = c[t]
    return {"tier": t, "name": m["name"], "provider": m.get("provider") or None, "by": by}


def _fresh(c, task, agent):
    got = tier(task, agent)
    if not got:
        return None
    t, conf = got
    return _model(c, "light" if (t == "light" and conf >= 0.8) else "strong", "jev")


def route_for(agent, conv, task, source=None, provider=None):
    """Which model this turn runs on: {tier, name, provider, by}, or None for the agent's own model."""
    c = ready()
    if (not c or source in SKIP_SOURCES or agent == "__probe__"
            or not _pair_is_assigned(c, provider)):
        return None
    if not conv or (source and source != SOURCE):
        return _fresh(c, task, agent)
    r = _one("SELECT * FROM jev_routes WHERE agent=? AND conv=?", (agent, conv))
    if r and r["by"] == "you" and r["last"] == 0:      # the owner chose strong for the next turn
        return _model(c, "strong", "you")
    if not r or time.time() - r["last"] > ROUTE_IDLE:
        return _fresh(c, task, agent)
    if r["tier"] == "strong":
        return _model(c, "strong", r["by"])
    got = tier(task, agent)
    if got and got[0] == "strong" and got[1] >= 0.7:
        return _model(c, "strong", "escalated")
    return _model(c, "light", r["by"])


def record(agent, conv, route):
    if conv and route:
        _execute("INSERT OR REPLACE INTO jev_routes(agent, conv, tier, model, provider, by, last) VALUES(?,?,?,?,?,?,?)",
                 (agent, conv, route["tier"], route["name"], route.get("provider"), route["by"], time.time()))


def state():
    c = _cfg()
    discovery = discover()
    _sync_auto_pair(discovery)
    c = _cfg()
    routes = {}
    for r in _query("SELECT * FROM jev_routes"):
        try:
            current = _current_conv(r["agent"])
        except Exception:
            current = None
        if r["conv"] == current:
            routes[r["agent"]] = {"tier": r["tier"], "model": r["model"], "by": r["by"]}
    since = time.time() - 30 * 86400
    rows = _query("SELECT tier, cost, latency_ms FROM jev_log WHERE at > ?", (since,))
    successful = [r for r in rows if r["tier"] in ("light", "strong")]
    latencies = [float(r["latency_ms"]) for r in rows if r["latency_ms"] is not None]
    return {"ok": True, "keySet": bool(key()), "provider": SERVICES[c["provider"]]["name"] if key() else None,
            "enabled": c["enabled"], "light": c["light"], "strong": c["strong"], "auto": c["auto"],
            "ready": bool(ready()), "discovery": discovery,
            "routes": routes, "month": {"decisions": len(successful),
                                        "unavailable": sum(1 for r in rows if r["tier"] == "unavailable"),
                                        "light": sum(1 for r in successful if r["tier"] == "light"),
                                        "cost": round(sum(r["cost"] or 0 for r in successful), 5),
                                        "avg_latency_ms": round(sum(latencies) / len(latencies), 1) if latencies else None}}


def _pick(v):
    if not isinstance(v, dict):
        return {}
    name = str(v.get("name") or "").strip()[:120]
    prov = str(v.get("provider") or "").strip()[:60]
    return {"name": name, "provider": prov} if name else {}


# --------------------------------------------------------------------------- HTTP

def post_key(body):
    try:
        save_key(str((body or {}).get("key") or ""))
    except JevError as e:
        raise ApiError(400, str(e))
    return state()


def post_settings(body):
    b = body or {}
    light, strong = _pick(b.get("light")), _pick(b.get("strong"))
    enabled = bool(b.get("enabled"))
    if enabled and not key():
        raise ApiError(400, "Add your Jev key first.")
    if enabled and not (light and strong):
        raise ApiError(400, "Choose a light model and a strong model for Jev to pick between.")
    if enabled and (light["name"] == strong["name"] or light.get("provider") != strong.get("provider")):
        raise ApiError(400, "Jev needs two different models from the same provider.")
    if enabled and (not light.get("provider") or not strong.get("provider")):
        raise ApiError(400, "Both Jev models must include a provider.")
    auto = bool(b.get("auto"))
    _save_settings({"jev_enabled": "1" if enabled else "0", "jev_light": json.dumps(light),
                    "jev_strong": json.dumps(strong), "jev_auto": "1" if auto else "0"})
    _audit("jev.settings", {"enabled": enabled, "light": light.get("name"), "strong": strong.get("name")})
    return state()


def post_discover(body):
    return {"ok": True, "discovery": discover(refresh=True)}


def post_strong(body, agent_key, conv):
    """The owner moves this chat to the strong model from the next message on."""
    c = ready()
    if not c:
        raise ApiError(400, "Turn on Jev routing in Settings, Jev routing first.")
    if not agent_key:
        raise ApiError(404, "no such agent")
    _execute("INSERT OR REPLACE INTO jev_routes(agent, conv, tier, model, provider, by, last) VALUES(?,?,?,?,?,?,0)",
             (agent_key, conv or "", "strong", c["strong"]["name"], c["strong"].get("provider"), "you"))
    return state()


POST_ROUTES = ("/api/jev/key", "/api/jev/settings", "/api/jev/discover", "/api/jev/strong")


def handle(req, method, path, resolve_agent=None):
    """Serve /api/jev* on server.py's handler. resolve_agent(key) -> (agent_key, current_conv) or None."""
    try:
        if method == "GET":
            if path != "/api/jev":
                raise ApiError(404, "Unknown Jev route.")
            req._send(200, state())
            return
        if method != "POST" or path not in POST_ROUTES:
            raise ApiError(404 if method == "POST" else 405, "Unknown Jev route.")
        origin = req.headers.get("Origin")
        host = req.headers.get("Host", "")
        if req.headers.get("Sec-Fetch-Site") == "cross-site" or (origin and origin not in ("http://" + host, "https://" + host)):
            raise ApiError(403, "Cross-origin changes are not allowed")
        raw, problem = req._read_body()
        if problem and problem != "empty body":
            raise ApiError(400, problem)
        try:
            body = json.loads((raw or b"{}").decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "Body must be JSON.")
        if not isinstance(body, dict):
            raise ApiError(400, "Body must be an object.")
        if path == "/api/jev/key":
            result = post_key(body)
        elif path == "/api/jev/settings":
            result = post_settings(body)
        elif path == "/api/jev/discover":
            result = post_discover(body)
        else:
            found = resolve_agent(body.get("agent")) if resolve_agent else None
            result = post_strong(body, found[0] if found else None, found[1] if found else None)
        req._send(200, result)
    except ApiError as e:
        req._send(e.status, {"ok": False, "error": str(e)})
