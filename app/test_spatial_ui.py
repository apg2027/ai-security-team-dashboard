"""Spatial mode in the browser: it mounts from Jarvis-shaped data, every card shows real board /
library / machine data, the actions write what they say, chat goes through Jarvis's chat route, the
camera starts with the self-hosted MediaPipe bundle, and nothing leaves for another host.

Run: python3 app/test_spatial_ui.py   (needs Playwright Chromium)
"""
import functools
import http.server
import json
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).parent


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_a):
        pass

    def guess_type(self, path):
        return {".mjs": "application/javascript", ".wasm": "application/wasm"}.get(Path(path).suffix) or super().guess_type(path)


class QuietServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128


def hand_lm(shape):
    """21 MediaPipe-style landmarks for an upright hand in the middle of the frame: each finger straight
    or curled into the palm, the thumb out or tucked across"""
    pts = [None] * 21
    pts[0] = {"x": .5, "y": .8, "z": 0}
    knuck = {5: .45, 9: .5, 13: .55, 17: .6}
    up = {"open": (1, 1, 1, 1), "peace": (1, 1, 0, 0), "fist": (0, 0, 0, 0)}[shape]
    for f, (k, x) in enumerate(knuck.items()):
        y0 = .6 + (.03 if k == 17 else 0)
        pts[k] = {"x": x, "y": y0, "z": 0}
        if up[f]:
            pts[k + 1], pts[k + 2], pts[k + 3] = ({"x": x - .01, "y": y0 - d, "z": 0} for d in (.1, .16, .21))
        else:
            pts[k + 1], pts[k + 2], pts[k + 3] = {"x": x, "y": y0 - .06, "z": 0}, {"x": x, "y": y0 + .02, "z": 0}, {"x": x, "y": y0 + .06, "z": 0}
    thumb = [(.42, .75), (.38, .7), (.35, .66), (.33, .62)] if shape == "open" else [(.44, .74), (.46, .7), (.5, .68), (.54, .66)]
    for i, (x, y) in enumerate(thumb):
        pts[1 + i] = {"x": x, "y": y, "z": 0}
    return pts


def run():
    tasks = [
        {"id": "m1-a", "title": "Find suppliers", "status": "done", "assignee": "research", "created_at": 300, "mission_id": "m1", "body": "Goal:\nShortlist three suppliers"},
        {"id": "m1-b", "title": "Verify swarm outputs", "status": "review", "assignee": "default", "created_at": 301, "mission_id": "m1"},
        {"id": "solo-1", "title": "Confirm the launch date", "status": "blocked", "assignee": "default", "created_at": 200},
    ]
    missions = [{"id": "m1", "created_at": 300, "goal": "Shortlist three suppliers", "steps": [
        {"id": "m1-a", "role": "work", "status": "done", "assignee": "research", "title": "Find suppliers"},
        {"id": "m1-b", "role": "check", "status": "review", "assignee": "default", "title": "Verify swarm outputs"}]}]
    crew = [{"key": k, "name": n, "role": r, "state": "idle", "reachable": True, "share": 25, "sessions": 3, "messages": 9, "last_seen": "2026-11-08T09:00:00+00:00"}
            for k, n, r in [("default", "Scylax", "Chief of staff"), ("dev", "DEV", "Engineering"), ("research", "RESEARCH", "Intelligence"), ("assistant", "ASSISTANT", "Comms")]]
    docs = {"total": 1, "shelves": [{"agent": "research", "count": 1, "docs": [
        {"file": "brief.md", "title": "Supplier brief", "excerpt": "# Supplier brief\nThree options.", "status": "Saved", "words": 120, "read_min": 1, "sections": 1,
         "modified": "2026-11-08T08:00:00+00:00", "created": "2026-11-08T08:00:00+00:00"}]}]}
    health = {"sampled_at": 1, "age_s": 1, "interval_s": 3, "host": {"hostname": "test-host", "os": "macOS", "cores": 8, "uptime": "1d", "load": [0.5, 0.4, 0.3], "disk_kind": "ssd"},
              "cpu": {"pct": 12.5, "cores": []}, "memory": {"pct": 40.0, "total_gb": 16, "used_gb": 6.4, "available_gb": 9.6},
              "disk": {"mount": "/", "kind": "ssd", "total_gb": 500, "used_gb": 200, "free_gb": 300, "pct": 40.0}, "network": {"mb_s": 0.1},
              "processes": {"count": 2, "top": [{"pid": 1, "name": "hermes", "what": "hermes chat", "cpu": 3.0, "state": "S", "threads": 4, "mem_gb": 0.2, "agent": "dev"}]},
              "volumes": [], "connections": 3, "gateway": {"running": True, "uptime_s": 10, "pid": 1},
              "diagnostics": {"items": [{"name": "Memory", "ok": True, "detail": "fine"}], "checks": 1, "passed": 1, "warnings": [], "status": "ok"},
              "history": {"cpu": [10, 12], "ram": [40, 40], "disk": [40, 40], "network": [0, 0.1]}, "server": {"uptime_s": 10}}
    state = {"crew": crew, "gateway": {"state": "running"}, "capabilities": {}, "alerts": [], "github": {}}
    seen = {"posts": [], "external": [], "chat": []}

    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = QuietServer(("127.0.0.1", 0), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"

    def api(route):
        req = route.request
        path = req.url.split("/api/", 1)[1].split("?", 1)[0]
        if req.method == "POST":
            body = req.post_data or ""
            seen["posts"].append((path, body))
            if path == "work":
                route.fulfill(json={"ok": True}); return
            if path == "content/save":
                route.fulfill(json={"ok": True, "agent": "you", "file": "2026-11-08_note.md", "id": "you::2026-11-08_note.md"}); return
            if path == "chat/send":
                seen["chat"].append(json.loads(body))
                route.fulfill(status=200, content_type="text/plain; charset=utf-8", body="On it, boss."); return
            route.fulfill(json={"ok": True}); return
        data = {
            "state": state, "work": {"tasks": tasks, "missions": missions}, "content": docs, "health": health,
            "content/read": {"title": "Supplier brief", "text": "# Supplier brief\nThree options.", "file": "brief.md", "agent": "research"},
            "chat/history": {"session": "s", "messages": [{"role": "user", "text": "hello", "ts": 1}, {"role": "agent", "text": "hi there", "ts": 2}]},
            "owner": {"name": "", "greetings": {"default": "Hey, Scylax here."}},
            "voice/config": {"scenario": 4, "local_engine": "kokoro", "cast": {"default": {}, "dev": {}}, "input_mode": "browser"},
            "motion": {"all": True}, "cron": {"jobs": []}, "agents/activity": {},
        }
        route.fulfill(json=data.get(path, {"ok": True}))

    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
        ctx = browser.new_context(viewport={"width": 1440, "height": 900}, permissions=["camera"], reduced_motion="reduce")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script("window.EventSource = class { constructor() { setTimeout(() => this.onopen?.(), 10); } addEventListener() {} close() {} };")
        page.route("**/api/**", api)
        page.route("**/events", lambda r: r.fulfill(content_type="text/event-stream", body="data: " + json.dumps(state) + "\n\n"))
        page.on("request", lambda r: seen["external"].append(r.url) if not r.url.startswith(base) and not r.url.startswith(("data:", "blob:")) and "fonts.g" not in r.url else None)

        # --- nothing Spatial loads until it is asked for
        loaded = []
        page.on("request", lambda r: loaded.append(r.url) if "/spatial/" in r.url or "/lib/mediapipe" in r.url else None)
        page.goto(base, wait_until="domcontentloaded")
        page.evaluate("document.getElementById('boot')?.remove()")
        page.wait_for_timeout(800)
        assert [u for u in loaded if "loader.js" not in u and "spatial.css" not in u] == [], f"Spatial loaded eagerly: {loaded}"
        assert not any("mediapipe" in u for u in loaded)

        # Jarvis opens its approval centre on Home when a card is waiting in review; that is not what is under test
        page.wait_for_timeout(1500)
        if page.locator("#approval-center[open]").count():
            page.locator("#approval-center [data-approval-close]").first.click()

        # --- reachable from the Tools menu, and it mounts
        page.locator("#nav-tools-toggle").click()
        page.locator('.nav-tools-item[data-nav="spatial"]').click()
        page.locator(".olv-page").wait_for(timeout=15000)
        page.wait_for_function("document.querySelector('.olv-page')?.dataset.olvBound === '1'")
        assert page.locator('[data-view="spatial"]').is_visible()
        # the first screen: the camera or the mouse, and calibration comes with the camera
        assert page.locator('.olv-gate [data-olv="calibrate"]').count() == 0
        assert "calibration" in page.locator(".olv-gate").inner_text().lower()
        page.locator('[data-olv="mouse"]').click()
        page.locator(".olv-carousel").wait_for(state="visible")

        # --- the ring's own numbers come from Jarvis's data
        page.wait_for_function("(window.__olvMissions && __olvMissions.state) && true")
        page.wait_for_timeout(600)
        ring = page.locator(".olv-carousel").inner_text().lower()
        for word in ("crew", "missions", "docs", "health"):
            assert word in ring, (word, ring)

        # --- Missions: swarm + loose card, grouped and counted, then the actions write to /api/work
        page.evaluate("__olvMissions.open()")
        page.wait_for_function("(__olvMissions.state() || {}).counts && __olvMissions.state().counts.review === 1")
        counts = page.evaluate("__olvMissions.state().counts")
        assert counts == {"flight": 0, "review": 1, "blocked": 1, "done": 0}, counts
        assert page.evaluate("__olvMissions.state().waiting") == 2
        assert "Reading the board" not in page.locator("[data-fb-h]").inner_text()
        page.evaluate("__olvMissions.close()")
        before = len(seen["posts"])
        out = page.evaluate("SPX.post('/api/missions/action', {id: 'm1', action: 'accept'})")
        assert out.get("ok"), out
        work_posts = [json.loads(b) for p, b in seen["posts"][before:] if p == "work"]
        assert work_posts == [{"action": "complete", "id": "m1-b"}], work_posts
        before = len(seen["posts"])
        assert page.evaluate("SPX.post('/api/missions/action', {id: 'solo-1', action: 'replan'})").get("ok")
        assert [json.loads(b) for p, b in seen["posts"][before:] if p == "work"] == [{"action": "unblock", "id": "solo-1"}]

        # --- Documents: library shelves become documents, readable by id
        d = page.evaluate("SPX.get('/api/docs')")
        assert d["total"] == 1 and d["docs"][0]["id"] == "research::brief.md" and d["docs"][0]["title"] == "Supplier brief", d
        r = page.evaluate("SPX.get('/api/docs/read?id=' + encodeURIComponent('research::brief.md'))")
        assert "Three options" in r["text"], r
        page.evaluate("__olvDocs.open()")
        page.wait_for_function("document.querySelectorAll('.olv-dk-sheet').length === 1")
        page.evaluate("__olvDocs.close()")
        # filing a note goes to the owner's shelf
        before = len(seen["posts"])
        res = page.evaluate("SPX.post('/api/docs/save', {title: 'Note', text: 'body'})")
        assert res["ok"] and res["agent"] == "you", res
        assert json.loads([b for p, b in seen["posts"][before:] if p == "content/save"][0]) == {"title": "Note", "text": "body"}

        # --- Vitals: the machine's real shape draws
        page.evaluate("__olvVitals.open()")
        page.wait_for_function("document.querySelector('.olv-page')?.innerText.includes('test-host')")
        text = page.locator(".olv-page").inner_text()
        assert "test-host" in text and "PROCESSOR" in text and "8 cores" in text and "13" in text, text[:300]   # 12.5% draws as 13
        page.evaluate("__olvVitals.close()")

        # --- Chat: Talk to an agent goes through Jarvis's /api/chat/send with Jarvis's key
        page.evaluate("__olvTalk.open()")
        page.wait_for_function("document.querySelectorAll('.olv-tk-person').length === 4")
        page.locator('.olv-tk-person[data-code="dev"]').click()
        page.wait_for_function("document.querySelector('[data-tk-log]')?.innerText.includes('hi there')")
        page.locator("[data-tk-input]").fill("status?")
        page.locator("[data-tk-send]").click()
        page.wait_for_function("document.querySelector('[data-tk-log]')?.innerText.includes('On it, boss.')")
        assert seen["chat"] == [{"agent": "dev", "text": "status?"}], seen["chat"]
        page.evaluate("__olvTalk.close()")

        # --- the Game and Breathe cards open and close cleanly
        for g in ("__olvArcade", "__olvBreathe"):
            page.evaluate(f"{g}.open()")
            page.wait_for_timeout(300)
            assert page.evaluate(f"{g}.isOpen()"), g
            page.evaluate(f"{g}.close()")

        # --- Dashboard card: Jarvis itself, embedded, with no header or intro, switched by the pills
        page.evaluate("__olvBoard.open()")
        page.locator(".olv-panel-frame").wait_for(timeout=15000)
        frame = next(f for f in page.frames if "holo=1" in f.url)
        frame.wait_for_function("document.documentElement.classList.contains('holo-embed') && document.querySelector('[data-view=home]')")
        assert frame.evaluate("getComputedStyle(document.querySelector('.topbar')).display") == "none"
        assert frame.evaluate("getComputedStyle(document.getElementById('conversation-shell')).display") == "none", "no duplicate Talk/Chat bar inside embedded frame"
        assert frame.evaluate("!document.getElementById('boot')"), "the intro must not replay inside the card"
        back_metrics = page.evaluate("""() => {
            const b = document.querySelector('.olv-panel-back');
            return {clientWidth: b.clientWidth, scrollWidth: b.scrollWidth};
        }""")
        assert back_metrics["clientWidth"] > 90 and back_metrics["scrollWidth"] <= back_metrics["clientWidth"] + 1, f"Back button clipped: {back_metrics}"
        assert [t.strip() for t in page.locator(".olv-panel-tab").all_inner_texts()] == ["Home", "Agents", "Comms", "Work", "Automations", "Library", "Knowledge", "Settings"]
        page.locator('.olv-panel-tab[data-tab="work"]').click()
        frame.wait_for_function("!document.querySelector('[data-view=work]').hidden")
        frame.wait_for_function("!!window.NXHands", timeout=15000)      # the parent hands its finger to the frame
        page.screenshot(path=str(ROOT / "logs" / "spatial-dashboard.png")) if (ROOT / "logs").is_dir() else None
        page.evaluate("document.querySelector('.olv-panel-back').click()")
        page.wait_for_function("!document.querySelector('.olv-panel')")

        # --- Pop, a gym for your hands: every gesture has an object, and a practice mode calibrates them
        assert "pop" in page.locator(".olv-carousel").inner_text().lower()
        page.evaluate("__olvPop.open()")
        page.locator(".olv-pp-overlay [data-pp-start]").wait_for()
        intro = page.locator(".olv-pp-overlay").inner_text()
        for word in ("Touch", "Pinch", "Slice", "Grab", "Push", "Stretch", "Fist", "Peace"):
            assert word in intro, word
        assert page.locator(".olv-pp-overlay [data-pp-gym]").is_visible()
        page.locator(".olv-pp-overlay [data-pp-start]").click()
        page.wait_for_function("__olvPop.state().running")
        CV = "document.querySelector('.olv-pp-canvas').getBoundingClientRect()"

        def orb(kind):
            pick = f"o.type === '{kind}' && o.y > 160 && o.y < __olvPop.state().size.h - 140"
            page.wait_for_function(f"__olvPop.state().orbs.some(o => {pick})", timeout=20000)
            return page.evaluate(f"(() => {{ const r = {CV}; const o = __olvPop.state().orbs.find(o => {pick}); return {{x: r.left + o.x, y: r.top + o.y}}; }})()")

        def frame(*hands):
            """one hands-frame: each hand a dict with x, y and any of pinch, fist, open, peace, pinchRatio"""
            hs = [{"present": True, "pinch": False, **h} for h in hands] + [dict(present=False, x=0, y=0, pinch=False)] * (2 - len(hands))
            page.evaluate("(hs) => document.dispatchEvent(new CustomEvent('nexora:hands-frame', {detail: {now: performance.now(), hands: hs}}))", hs)

        def no_hands():
            frame()
            page.wait_for_timeout(450)

        def spawn(kind, fx, fy):
            """an object, still, at a fraction of the stage; returns its viewport centre"""
            return page.evaluate(f"(() => {{ const r = {CV}, s = __olvPop.state().size; const x = s.w * {fx}, y = s.h * {fy}; __olvPop.spawn('{kind}', x, y); return {{x: r.left + x, y: r.top + y}}; }})()")

        # touch: a fingertip on a cyan orb pops it
        p0 = page.evaluate("__olvPop.state().pops")
        frame(orb("tap")); page.wait_for_function(f"__olvPop.state().pops > {p0}")
        # pinch: a fingertip on a gold orb does NOT pop it; a pinch on it does
        g = orb("pinch")
        for _ in range(4):
            frame(g); page.wait_for_timeout(60)
        assert page.evaluate("__olvPop.state().orbs.some(o => o.gold)"), "touching a gold orb must not pop it"
        g = orb("pinch"); before = page.evaluate("__olvPop.state().score")
        frame(dict(g, pinch=True)); page.wait_for_function(f"__olvPop.state().score >= {before} + 3")
        no_hands()

        # slice: a slow touch only nudges a crystal, a fast swipe through it cuts it
        c = spawn("slice", .3, .5)
        for i in range(5):
            frame(dict(x=c["x"] - 60 + i * 12, y=c["y"])); page.wait_for_timeout(120)
        assert page.evaluate("__olvPop.state().orbs.some(o => o.type === 'slice')"), "a slow touch must not cut a crystal"
        assert page.evaluate("__olvPop.state().count.slice") == 0
        no_hands()
        c = page.evaluate(f"(() => {{ const r = {CV}; const o = __olvPop.state().orbs.find(o => o.type === 'slice'); return {{x: r.left + o.x, y: r.top + o.y}}; }})()")
        frame(dict(x=c["x"] - 220, y=c["y"] - 10)); page.wait_for_timeout(16)
        frame(dict(x=c["x"] + 220, y=c["y"] + 10))
        page.wait_for_function("__olvPop.state().count.slice >= 1")
        no_hands()

        # grab & throw with a closed hand: grab a seed, carry it over the well, open
        s = spawn("grab", .2, .7)
        well = page.evaluate(f"(() => {{ const r = {CV}, w = __olvPop.state().well; return {{x: r.left + w.x, y: r.top + w.y}}; }})()")
        frame(dict(s, grab=True, palm=s)); page.wait_for_timeout(80)
        for k in range(1, 9):
            p = dict(x=s["x"] + (well["x"] - s["x"]) * k / 8, y=s["y"] + (well["y"] - s["y"]) * k / 8)
            frame(dict(p, grab=True, palm=p)); page.wait_for_timeout(50)
        for _ in range(4):
            frame(dict(p, grab=True, palm=p)); page.wait_for_timeout(50)
        page.wait_for_function("__olvPop.state().count.grab >= 1")
        no_hands()
        # and with a pinch: pinch a seed, carry it over the well, let go
        s = spawn("grab", .2, .7)
        well = page.evaluate(f"(() => {{ const r = {CV}, w = __olvPop.state().well; return {{x: r.left + w.x, y: r.top + w.y}}; }})()")
        frame(dict(s, pinch=True)); page.wait_for_timeout(80)
        for k in range(1, 9):
            frame(dict(x=s["x"] + (well["x"] - s["x"]) * k / 8, y=s["y"] + (well["y"] - s["y"]) * k / 8, pinch=True)); page.wait_for_timeout(50)
        for _ in range(4):
            frame(dict(well, pinch=True)); page.wait_for_timeout(50)
        page.wait_for_function("__olvPop.state().count.grab >= 2")
        no_hands()

        # push together: one hand on one half only lets the other slip away; both hands fuse them
        spawn("twin", .5, .55)
        tw = page.evaluate(f"(() => {{ const r = {CV}, o = __olvPop.state().orbs.find(o => o.type === 'twin'); return {{ax: r.left + o.a.x, ay: r.top + o.a.y, bx: r.left + o.b.x, by: r.top + o.b.y}}; }})()")
        a, b = dict(x=tw["ax"], y=tw["ay"]), dict(x=tw["bx"], y=tw["by"])
        for k in range(1, 7):
            frame(dict(x=a["x"] + (b["x"] - a["x"]) * k / 7, y=a["y"])); page.wait_for_timeout(50)
        assert page.evaluate("__olvPop.state().count.push") == 0, "one hand alone must not fuse the twins"
        no_hands()
        page.wait_for_timeout(600)
        tw = page.evaluate(f"(() => {{ const r = {CV}, o = __olvPop.state().orbs.find(o => o.type === 'twin'); return {{ax: r.left + o.a.x, ay: r.top + o.a.y, bx: r.left + o.b.x, by: r.top + o.b.y}}; }})()")
        mx, my = (tw["ax"] + tw["bx"]) / 2, (tw["ay"] + tw["by"]) / 2
        for k in range(0, 7):
            f = k / 8
            frame(dict(x=tw["ax"] + (mx - tw["ax"]) * f, y=tw["ay"] + (my - tw["ay"]) * f), dict(x=tw["bx"] + (mx - tw["bx"]) * f, y=tw["by"] + (my - tw["by"]) * f)); page.wait_for_timeout(50)
        for k in range(7, 9):                       # the second hand drops out of tracking right as they meet
            f = k / 8
            frame(dict(x=tw["ax"] + (mx - tw["ax"]) * f, y=tw["ay"] + (my - tw["ay"]) * f)); page.wait_for_timeout(50)
        page.wait_for_function("__olvPop.state().count.push >= 1")
        no_hands()

        # stretch: two pinches beside the star, pulled apart, burst it
        st = spawn("star", .5, .5)
        for k in range(0, 14):
            d = 50 + k * 28
            frame(dict(x=st["x"] - d, y=st["y"], grab=True), dict(x=st["x"] + d, y=st["y"], grab=True)); page.wait_for_timeout(50)
        page.wait_for_function("__olvPop.state().count.stretch >= 1")
        no_hands()

        # nova: once charged, a held fist then an open hand sends a shockwave that pops what is on the stage
        page.evaluate("__olvPop.fillNova()")
        spawn("tap", .25, .4); spawn("tap", .75, .4)
        pops = page.evaluate("__olvPop.state().pops")
        palm = dict(x=st["x"], y=st["y"])
        for _ in range(22):
            frame(dict(palm, fist=True, palm=palm)); page.wait_for_timeout(40)
        frame(dict(palm, open=True, palm=palm))
        page.wait_for_function("__olvPop.state().novas === 1")
        page.wait_for_function(f"__olvPop.state().pops >= {pops} + 2")
        assert page.evaluate("__olvPop.state().nova") < 14
        no_hands()

        # the tracker reads shapes from real landmarks by joint angles: a peace sign, a closed hand, an open hand
        assert page.evaluate("!!(window.NXHands && NXHands.injectRaw)"), "the hand layer is loaded with Spatial"
        def read(lm):
            return page.evaluate("""(lm) => new Promise(res => { let last = null; const f = e => { last = e.detail.hands[0]; };
                document.addEventListener('nexora:hands-frame', f);
                NXHands.injectRaw([lm], 300).then(() => { document.removeEventListener('nexora:hands-frame', f); res(last); }); })""", lm)
        h = read(hand_lm("peace")); assert h["peace"] and not h["grab"] and not h["open"], h
        h = read(hand_lm("fist")); assert h["grab"] and not h["peace"] and not h["open"], h
        h = read(hand_lm("open")); assert h["open"] and not h["grab"] and not h["peace"], h
        no_hands()
        # peace sign, from landmarks, held: it pauses the run; Resume goes on
        page.evaluate("(lm) => NXHands.injectRaw([lm], 900)", hand_lm("peace"))
        page.wait_for_function("__olvPop.state().paused")
        page.locator(".olv-pp-overlay [data-pp-resume]").wait_for()
        no_hands()
        page.locator(".olv-pp-overlay [data-pp-resume]").click()
        page.wait_for_function("!__olvPop.state().paused && __olvPop.state().running")

        # the mouse plays too: move over a cyan orb
        no_hands()
        c = orb("tap"); p0 = page.evaluate("__olvPop.state().pops")
        page.mouse.move(c["x"] - 40, c["y"] + 40); page.mouse.move(c["x"], c["y"])
        page.wait_for_function(f"__olvPop.state().pops > {p0}")
        # the run ends with a score screen, a tally per gesture, and remembers the best on this device
        page.evaluate("__olvPop.end()")
        page.locator(".olv-pp-overlay").wait_for(state="visible")
        over = page.locator(".olv-pp-overlay").inner_text()
        assert "points" in over and "best" in over.lower() and "sliced" in over.lower() and "novas" in over.lower()
        assert page.evaluate("__olvPop.stats().best") > 0 and page.evaluate("__olvPop.stats().plays") == 1

        # Practice & calibrate: the pinch station measures an open hand and a pinch, and keeps a threshold
        page.locator(".olv-pp-overlay [data-pp-gym]").click()
        page.wait_for_function("__olvPop.state().mode === 'gym' && __olvPop.state().gym.station === 'see'")
        assert page.locator(".olv-pp-gym").is_visible()
        page.locator(".olv-pp-gym [data-pp-gnext]").click()
        page.wait_for_function("__olvPop.state().gym.station === 'pinch'")
        for _ in range(40):
            frame(dict(x=300, y=300, pinchRatio=0.8)); page.wait_for_timeout(30)
        for _ in range(40):
            frame(dict(x=300, y=300, pinchRatio=0.12)); page.wait_for_timeout(30)
        page.wait_for_function("!!localStorage.getItem('nx.hands.cal')")
        cal = page.evaluate("JSON.parse(localStorage.getItem('nx.hands.cal'))")
        assert 0.3 < cal["pinchIn"] < 0.38 and cal["pinchOut"] > cal["pinchIn"], cal
        if page.evaluate("!!(window.NXHands && NXHands.calibration)"):
            assert abs(page.evaluate("NXHands.calibration().pinchIn") - cal["pinchIn"]) < 1e-6, "hands.js must pick up the calibration"
        # four pinches with the new threshold finish the station and move on
        for _ in range(4):
            frame(dict(x=300, y=300, pinch=True, pinchRatio=0.12)); page.wait_for_timeout(40)
            frame(dict(x=300, y=300, pinch=False, pinchRatio=0.8)); page.wait_for_timeout(40)
        page.wait_for_function("__olvPop.state().gym && __olvPop.state().gym.station === 'slice'", timeout=5000)
        no_hands()
        # the reset puts the default pinch back
        page.locator(".olv-pp-gym [data-pp-gprev]").click()
        page.wait_for_function("__olvPop.state().gym.station === 'pinch'")
        page.locator(".olv-pp-gym [data-pp-calreset]").click()
        assert page.evaluate("localStorage.getItem('nx.hands.cal')") is None
        if page.evaluate("!!(window.NXHands && NXHands.calibration)"):
            assert page.evaluate("NXHands.calibration().custom") is False
        page.screenshot(path=str(ROOT / "logs" / "spatial-pop-gym.png")) if (ROOT / "logs").is_dir() else None
        page.evaluate("__olvPop.close()")
        page.wait_for_function("document.querySelector('.olv-carousel') && !document.querySelector('.olv-carousel').hidden")

        # --- camera: the self-hosted tracker starts, on-device
        page.locator('[data-olv="camera"]').click()
        page.wait_for_function("/Hands live/.test(document.querySelector('.olv-status')?.textContent || '')", timeout=60000)
        # the first camera start goes straight on to Practice & calibrate
        page.wait_for_function("__olvPop.state() && __olvPop.state().mode === 'gym' && __olvPop.state().gym.station === 'see'")
        page.evaluate("__olvPop.close()")
        # and Calibrate hands, after Start the camera in the top bar, opens it again any time
        assert page.evaluate("(() => { const b = [...document.querySelectorAll('.olv-tools .olv-btn')].map(b => b.dataset.olv); return b.indexOf('calibrate') > b.indexOf('camera'); })()")
        page.locator('.olv-tools [data-olv="calibrate"]').click()
        page.wait_for_function("__olvPop.state() && __olvPop.state().mode === 'gym' && __olvPop.state().gym.station === 'see'")
        assert page.locator(".olv-pp-gym .olv-pp-skins").is_visible()
        page.evaluate("__olvPop.close()")
        assert page.evaluate("NXHands.active")
        assert page.evaluate("document.documentElement.classList.contains('has-hands-hud')")
        # with the hand panel up, Jarvis's chat widget moves over rather than sitting under it
        right = page.evaluate("parseFloat(getComputedStyle(document.getElementById('conversation-shell')).right)")
        assert right > 100, right

        # --- leaving the page releases everything
        page.evaluate("showView('home')")
        page.wait_for_function("!document.querySelector('.olv-page')")
        assert page.evaluate("__olvPeek()") is None, "the stage released its state"
        browser.close()

    assert not errors, errors
    assert not seen["external"], f"Spatial mode reached another host: {seen['external']}"
    print("PASS: Spatial mode loads on demand, mounts from Tools, ring/missions/docs/vitals/talk/game/pop/breathe run on Jarvis data, "
          "actions write the right Work board calls, notes file to the owner's shelf, chat uses /api/chat/send, the self-hosted camera "
          "tracker starts on-device, and nothing left for another host. No page errors.")


if __name__ == "__main__":
    run()
