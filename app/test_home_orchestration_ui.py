"""Browser UI regression tests for Immersive Home Global Orchestration Layer sizing and collapsible side rails.

Uses isolated temporary JMC_DATA_DIR with synthetic 512x512 PNG avatars and mocked /api/* responses
so no real Hermes state or external services are touched. Run with:
  python3 -m unittest test_home_orchestration_ui -v
"""
import http.server
import json
import mimetypes
import os
import struct
import tempfile
import threading
import unittest
import zlib
from pathlib import Path
from urllib.parse import urlsplit

import avatars


def _square_png(size, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * size for _ in range(size))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 1)) + chunk(b"IEND", b"")


AGENTS = [
    ("default", "Atlas", "J-00", "Chief of staff", (45, 70, 120)),
    ("dev", "DEV", "J-01", "Engineering", (30, 110, 90)),
    ("research", "RESEARCH", "J-02", "Intelligence", (120, 45, 95)),
    ("assistant", "ASSISTANT", "J-03", "Comms and calendar", (60, 45, 130)),
    ("gate", "Gate", "S-01", "Identity and access", (40, 120, 40)),
    ("ledger", "Ledger", "S-02", "Compliance and audit", (130, 115, 30)),
    ("patch", "Patch", "S-03", "Vulnerability management", (35, 65, 130)),
    ("proof", "Proof", "S-04", "Evidence verification", (95, 50, 135)),
    ("relay", "Relay", "S-05", "Incident coordination", (110, 125, 35)),
    ("scout", "Scout", "S-06", "Threat hunting", (45, 70, 135)),
    ("signal", "Signal", "S-07", "Threat advisories", (130, 85, 30)),
    ("steward", "Steward", "S-08", "Risk governance", (40, 115, 130)),
    ("trace", "Trace", "S-09", "AI product review", (130, 40, 60)),
    ("watch", "Watch", "S-10", "Detection engineering", (40, 120, 60)),
    ("headhunter", "Headhunter", "S-11", "Role sourcing", (115, 60, 40)),
    ("job-reader", "Job Reader", "S-12", "Spec analysis", (60, 95, 120)),
    ("cv-adapter", "CV Adapter", "S-13", "Resume tailoring", (95, 70, 115)),
]


class HomeOrchestrationUiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright

        cls.tmp = tempfile.TemporaryDirectory(prefix="mpa-home-ui-")
        cls.data_dir = Path(cls.tmp.name) / "data"
        (cls.data_dir / "avatars" / "agents").mkdir(parents=True)
        for key, _, _, _, rgb in AGENTS:
            (cls.data_dir / "avatars" / "agents" / f"{key}.png").write_bytes(_square_png(512, rgb))

        cls.state_payload = {
            "crew": [{
                "key": k, "name": n, "code": c, "initials": n[:2].upper(),
                "role": r, "tagline": "Routes work to the crew, verifies results, owns outcomes.",
                "state": "active" if k == "default" else "idle",
                "model": "google/gemini-3.5-flash-lite",
                "channel": "dashboard", "reachable": True,
                "share": 100 if k == "default" else 0,
                "sessions": 12 if k == "default" else 0,
                "messages": 98 if k == "default" else 0,
                "tokens": 1120000 if k == "default" else 0,
                "tasks": 45 if k == "default" else 0,
                "failed": 0, "events": 45 if k == "default" else 0,
                "hourly": [0] * 13,
            } for k, n, c, r, _ in AGENTS],
            "ops": [],
            "heatmap": {"rows": [], "max": 1, "total_events": 0, "peak_hour": 0},
            "sessions": {"recent": []},
            "totals": {"sessions": 12, "messages": 98, "tokens": 1120000},
            "gateway": {"state": "running", "pid": 1, "platforms": ["api_server", "teams"]},
            "capabilities": {
                "mail": {"connected": True, "count": 0, "items": []},
                "calendar": {"connected": True, "count": 0, "items": []},
                "github": {"connected": False, "state": "loading"},
            },
            "alerts": [
                {"id": "a1", "level": "warn", "text": "Staging alert 1"},
                {"id": "a2", "level": "warn", "text": "Staging alert 2"},
            ],
            "events": [], "hourly": [0] * 13, "models": [],
        }

        app_dir = str(Path(__file__).parent)
        cls.avatar_script = avatars.startup_script(cls.data_dir, [k for k, *_ in AGENTS])
        cls.avatar_bytes = {
            avatars.subject_from_image(f"/avatars/agents/{k}.png"): avatars.file_for(
                cls.data_dir, avatars.subject_from_image(f"/avatars/agents/{k}.png")
            ).read_bytes()
            for k, *_ in AGENTS
        }
        mimetypes.init()

        class QuietStaticHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=app_dir, **kwargs)

            def log_message(self, *_args):
                pass

            def do_GET(self):
                try:
                    super().do_GET()
                except (BrokenPipeError, ConnectionResetError):
                    pass

        class ThreadedStaticServer(http.server.ThreadingHTTPServer):
            request_queue_size = 128
            daemon_threads = True

        cls.http = ThreadedStaticServer(("127.0.0.1", 0), QuietStaticHandler)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.http.server_address[1]}"

        cls.playwright = sync_playwright().start()
        launch = {"headless": True}
        if os.environ.get("CHROMIUM_PATH"):
            launch["executable_path"] = os.environ["CHROMIUM_PATH"]
        cls.browser = cls.playwright.chromium.launch(**launch)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join(5)
        cls.tmp.cleanup()

    def _open_home(self, width, height, *, immersive, sidebar_closed=True, initial_sides="expanded"):
        context = self.browser.new_context(viewport={"width": width, "height": height}, reduced_motion="reduce")
        page = context.new_page()
        page.set_default_timeout(20000)
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        port = self.http.server_address[1]

        def on_req_failed(req):
            url = urlsplit(req.url)
            if url.hostname == "127.0.0.1" and url.port == port and url.path.endswith((".css", ".js")) and not url.path.startswith("/vendor/"):
                errors.append(f"requestfailed: {url.path} ({req.failure})")

        page.on("requestfailed", on_req_failed)

        def intercept(route):
            url = urlsplit(route.request.url)
            if url.hostname != "127.0.0.1" or url.port != port:
                route.abort()
            elif url.path.endswith(".mp4") or url.path.startswith("/vendor/"):
                route.abort()
            elif url.path == "/avatars-map.js":
                route.fulfill(content_type="application/javascript", body=self.avatar_script)
            elif url.path == "/sections-map.js":
                route.fulfill(content_type="application/javascript", body="")
            elif (subject := avatars.subject_from_image(url.path)) and subject in self.avatar_bytes:
                route.fulfill(content_type="image/png", body=self.avatar_bytes[subject])
            elif url.path == "/api/state":
                route.fulfill(json=self.state_payload)
            elif url.path.startswith("/api/"):
                responses = {
                    "/api/work": {"tasks": [], "boards": []},
                    "/api/connections": {"connections": [], "actions": []},
                    "/api/connections/actions": {"actions": []},
                    "/api/voice/config": {"scenario": 1, "engine_up": False, "engine_installed": False, "cast": {}},
                    "/api/voice/options": {"kokoro": [], "elevenlabs": [], "google": []},
                    "/api/models": {"models": []},
                    "/api/cron": {"jobs": []},
                    "/api/crew/telegram": {"available": False},
                    "/api/motion": {"saved": False, "state": {}},
                    "/api/greetings": {"name": "", "greetings": {}},
                    "/api/content": {"shelves": []},
                    "/api/knowledge": {"notes": []},
                    "/api/chat/history": {"messages": []},
                }
                route.fulfill(json=responses.get(url.path, {"ok": True}))
            else:
                route.continue_()

        page.route("**/*", intercept)
        sides_js = ""
        if initial_sides == "expanded":
            initial_sides = {"left": False, "right": False}
        if initial_sides is not None:
            sides_js = f"if (!localStorage.getItem('scylax-home-sides-v2')) localStorage.setItem('scylax-home-sides-v2', JSON.stringify({json.dumps(initial_sides)}));"
        page.add_init_script(f"""
          localStorage.setItem('scylax-appearance', JSON.stringify({{
            v: 3, accent: 'cyan', size: 100, mode: 'dark', theme: 'wn-original',
            immersive: {'true' if immersive else 'false'}
          }}));
          localStorage.setItem('scylax-wn-panel', '{'closed' if sidebar_closed else 'open'}');
          {sides_js}
        """)
        page.goto(f"{self.base_url}/?nosse=1#home", wait_until="load")
        page.wait_for_selector('[data-view="home"]:not([hidden])')
        if immersive:
            page.wait_for_selector("#home-crew .home-face")
        page.wait_for_timeout(150)
        return context, page, errors

    def _measure_immersive(self, page):
        measured = page.evaluate("""() => {
          const r = el => el.getBoundingClientRect();
          const mid = document.querySelector('[data-view="home"] .col-mid');
          const day = document.querySelector('[data-view="home"] .home-day');
          const right = document.querySelector('[data-view="home"] .col-right');
          const globe = document.querySelector('[data-view="home"] .globe-wrap');
          const kicker = document.querySelector('[data-view="home"] .col-mid .kicker');
          const expand = document.querySelector('#home-stage-expand');
          const faces = [...document.querySelectorAll('#home-crew .home-face')];
          const midRect = r(mid);
          const faceBoxes = faces.map(r);
          let avatarGap = Infinity;
          for (let i=0; i<faceBoxes.length; i++) for (let j=i+1; j<faceBoxes.length; j++) {
            const a=faceBoxes[i], b=faceBoxes[j];
            avatarGap = Math.min(avatarGap, Math.hypot(a.x+a.width/2-b.x-b.width/2, a.y+a.height/2-b.y-b.height/2) - (a.width+b.width)*.58);
          }
          const overflowFaces = faces.filter(f => {
            const fr = r(f);
            return fr.left < midRect.left - 2 || fr.right > midRect.right + 2;
          }).length;
          const chips = [...document.querySelectorAll('[data-view="home"] .col-mid > .chips .chip:not(.kpi-work)')];
          const clippedChips = chips.filter(c => {
            const label = c.querySelector('.chip-label');
            const val = c.querySelector('.chip-value');
            return (label && label.scrollWidth > label.clientWidth + 1) ||
                   (val && val.scrollWidth > val.clientWidth + 1);
          }).map(c => ({
            label: c.querySelector('.chip-label')?.textContent,
            val: c.querySelector('.chip-value')?.textContent,
          }));
          const kickerRect = r(kicker);
          const expandRect = r(expand);
          const expandOverlapsKicker = expandRect.width > 0 && !(
            expandRect.right <= kickerRect.left || expandRect.left >= kickerRect.right ||
            expandRect.bottom <= kickerRect.top || expandRect.top >= kickerRect.bottom
          );
          return {
            validControlTargets: [...document.querySelectorAll('[data-home-side],#home-stage-expand')].every(el =>
              (el.getAttribute('aria-controls') || '').split(' ').every(id => id && document.getElementById(id))),
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            midW: Math.round(midRect.width),
            stacked: r(day).top >= midRect.bottom - 2,
            offscreenColumns: [day,mid,right].filter(el => r(el).left < -1 || r(el).right > innerWidth + 1).length,
            dayW: Math.round(r(day).width),
            rightW: Math.round(r(right).width),
            globeW: Math.round(r(globe).width),
            avatarGap,
            faceCount: faces.length,
            overflowFaces,
            clippedChips,
            expandVisible: getComputedStyle(expand).display !== 'none',
            expandPressed: expand.getAttribute('aria-pressed'),
            expandOverlapsKicker,
          };
        }""")
        self.assertEqual(measured['offscreenColumns'], 0, measured)
        self.assertTrue(measured['validControlTargets'], measured)
        return measured

    def test_immersive_home_orchestration_spacing_and_collapsible_sides(self):
        shot_dir = os.environ.get("SAVE_SCREENSHOTS_DIR")
        for label, width, height, sidebar_closed in (
            ("breakpoint901", 901, 900, True),
            ("desktop1100-sidebar", 1100, 900, False),
            ("desktop1512", 1512, 860, True),
            ("desktop1440-tall", 1440, 1000, True),
            ("desktop1296-short", 1296, 700, True),
            ("desktop1400", 1400, 900, True),
            ("laptop1280", 1280, 800, True),
            ("laptop1280-sidebar", 1280, 800, False),
        ):
            with self.subTest(viewport=label):
                context, page, errors = self._open_home(width, height, immersive=True, sidebar_closed=sidebar_closed)
                try:
                    m_open = self._measure_immersive(page)
                    self.assertEqual(errors, [])
                    self.assertLessEqual(m_open["scrollWidth"], width, m_open)
                    self.assertGreaterEqual(m_open["midW"], 380, m_open)
                    self.assertEqual(m_open["overflowFaces"], 0, m_open)
                    self.assertEqual(m_open["clippedChips"], [], m_open)
                    self.assertTrue(m_open["expandVisible"], m_open)
                    self.assertFalse(m_open["expandOverlapsKicker"], m_open)
                    if shot_dir and label == "laptop1280":
                        page.screenshot(path=str(Path(shot_dir) / "home-immersive-1280-default.png"))

                    # Collapse left (Today) side only
                    page.locator('.home-side-toggle[data-home-side="left"]').focus()
                    page.keyboard.press('Enter')
                    page.wait_for_timeout(80)
                    m_left = self._measure_immersive(page)
                    if m_open['stacked']:
                        self.assertGreaterEqual(m_left['midW'], m_open['midW'] - 1)
                    else:
                        self.assertLessEqual(m_left["dayW"], 48, m_left)
                        self.assertGreater(m_left["midW"], m_open["midW"] + 90, (m_open, m_left))
                    self.assertTrue(page.locator('.home-day > .home-section').first.is_hidden())
                    self.assertTrue(page.locator('.home-side-rail[data-home-side="left"]').evaluate('el => el === document.activeElement'))
                    self.assertEqual(m_left["overflowFaces"], 0, m_left)
                    self.assertEqual(m_left["clippedChips"], [], m_left)

                    # Re-expand left via collapsed vertical rail
                    page.locator('.home-side-rail[data-home-side="left"]').click()
                    page.wait_for_timeout(80)
                    self.assertGreaterEqual(self._measure_immersive(page)["dayW"], 200)

                    # Collapse right (Act) side only
                    page.locator('.home-side-toggle[data-home-side="right"]').click()
                    page.wait_for_timeout(80)
                    m_right = self._measure_immersive(page)
                    if m_open['stacked']:
                        self.assertGreaterEqual(m_right['midW'], m_open['midW'] - 1)
                    else:
                        self.assertLessEqual(m_right["rightW"], 48, m_right)
                        self.assertGreater(m_right["midW"], m_open["midW"] + 90, (m_open, m_right))

                    # Focus button collapses both sides at once
                    page.locator("#home-stage-expand").click()
                    page.wait_for_timeout(80)
                    m_both = self._measure_immersive(page)
                    self.assertEqual(m_both["expandPressed"], "true", m_both)
                    if m_open['stacked']:
                        self.assertGreaterEqual(m_both['midW'], m_open['midW'] - 1)
                    else:
                        self.assertLessEqual(m_both["dayW"], 48, m_both)
                        self.assertLessEqual(m_both["rightW"], 48, m_both)
                        self.assertGreater(m_both["midW"], m_open["midW"] + 250, (m_open, m_both))
                    self.assertGreaterEqual(m_both["globeW"], min(400, height * .5), m_both)
                    self.assertGreater(m_both['avatarGap'], 2, m_both)
                    # Every orbiting avatar must fit without scrolling.
                    self.assertTrue(page.evaluate("[...document.querySelectorAll('#home-crew .home-face')].every(el => { const r=el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })"))
                    self.assertEqual(m_both["overflowFaces"], 0, m_both)
                    self.assertEqual(m_both["clippedChips"], [], m_both)
                    if shot_dir and label == "laptop1280":
                        page.screenshot(path=str(Path(shot_dir) / "home-immersive-1280-collapsed.png"))

                    if m_open['stacked']:
                        page.evaluate("document.body.classList.add('convo-open')")
                        m_convo = self._measure_immersive(page)
                        self.assertGreaterEqual(m_convo['rightW'], 260, m_convo)
                        self.assertTrue(page.evaluate("document.querySelector('.col-right').getBoundingClientRect().top < document.querySelector('.col-mid').getBoundingClientRect().top"))
                        page.evaluate("document.body.classList.remove('convo-open')")

                    if label == 'desktop1512':
                        page.evaluate("document.querySelectorAll('.no-motion').forEach(el => el.classList.remove('no-motion'))")
                        page.emulate_media(reduced_motion='no-preference')
                        page.wait_for_function("getComputedStyle(document.querySelector('.col-mid'), '::after').animationDuration === '18s'")
                        self.assertEqual(page.locator('.col-mid').evaluate("el => getComputedStyle(el, '::after').animationDuration"), '18s')
                        face = page.locator('#home-crew .home-face').first
                        face.hover(force=True)
                        page.wait_for_function("getComputedStyle(document.querySelector('#home-crew .home-face .face-crop')).filter === 'none'")
                        self.assertTrue(face.evaluate("el => el.matches(':hover')"))
                        self.assertGreater(face.locator('.face-crop').evaluate('el => new DOMMatrix(getComputedStyle(el).transform).a'), 1)
                        tip = face.locator('[role="tooltip"]')
                        self.assertTrue(tip.is_visible())
                        box = tip.bounding_box()
                        self.assertGreaterEqual(box['x'], 0)
                        self.assertLessEqual(box['x'] + box['width'], width)
                        self.assertGreaterEqual(box['y'], 0)
                        page.mouse.move(0, 0)
                        page.emulate_media(reduced_motion='reduce')
                        self.assertEqual(page.locator('.col-mid').evaluate("el => getComputedStyle(el, '::after').animationName"), 'none')

                    if label == "laptop1280":
                        # Live conversation must reopen right column so #convo-panel is never crushed
                        page.evaluate("document.body.classList.add('convo-open')")
                        page.wait_for_timeout(50)
                        m_convo = self._measure_immersive(page)
                        self.assertGreaterEqual(m_convo["rightW"], 260, m_convo)
                        page.evaluate("document.body.classList.remove('convo-open')")

                        # Persistence across reload
                        page.reload(wait_until="load")
                        page.wait_for_selector("#home-crew .home-face")
                        page.wait_for_timeout(120)
                        m_reloaded = self._measure_immersive(page)
                        self.assertEqual(m_reloaded["expandPressed"], "true", m_reloaded)
                        self.assertLessEqual(m_reloaded["dayW"], 48, m_reloaded)
                        self.assertLessEqual(m_reloaded["rightW"], 48, m_reloaded)

                        # Clicking Focus again restores both sides
                        page.locator("#home-stage-expand").click()
                        page.wait_for_timeout(80)
                        m_restored = self._measure_immersive(page)
                        self.assertEqual(m_restored["expandPressed"], "false", m_restored)
                        self.assertGreaterEqual(m_restored["dayW"], 200, m_restored)
                        self.assertGreaterEqual(m_restored["rightW"], 200, m_restored)
                finally:
                    context.close()

    def test_focus_is_default_and_show_sides_is_remembered(self):
        context, page, errors = self._open_home(1440, 1000, immersive=True, initial_sides=None)
        try:
            self.assertEqual(self._measure_immersive(page)['expandPressed'], 'true')
            page.locator('.home-launch').evaluate("el => el.style.minHeight = '1100px'")
            page.wait_for_function("[...document.querySelectorAll('#home-crew .home-face')].every(el => { const r=el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })")
            self.assertTrue(page.evaluate("[...document.querySelectorAll('#home-crew .home-face')].every(el => { const r=el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })"))
            page.locator('.home-launch').evaluate("el => el.style.minHeight = ''")
            page.locator('#home-stage-expand').click()
            self.assertEqual(self._measure_immersive(page)['expandPressed'], 'false')
            page.reload(wait_until='load')
            page.wait_for_selector('#home-crew .home-face')
            self.assertEqual(self._measure_immersive(page)['expandPressed'], 'false')
            self.assertEqual(errors, [])
        finally:
            context.close()

    def test_fresh_focus_stays_readable_on_short_windows(self):
        for width, sidebar_closed in ((1296, True), (1296, False), (1100, False)):
            with self.subTest(width=width, sidebar_closed=sidebar_closed):
                context, page, errors = self._open_home(width, 700, immersive=True, sidebar_closed=sidebar_closed, initial_sides=None)
                try:
                    page.wait_for_function("document.querySelector('.globe-wrap').getBoundingClientRect().width >= 350")
                    measured = self._measure_immersive(page)
                    self.assertEqual(measured['expandPressed'], 'true')
                    self.assertGreater(measured['avatarGap'], 2, measured)
                    self.assertTrue(page.evaluate("[...document.querySelectorAll('#home-crew .home-face')].every(el => { const r=el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })"))
                    self.assertEqual(errors, [])
                finally:
                    context.close()

    def test_narrow_and_calm_home_unaffected(self):
        for label, width, height, immersive in (
            ("immersive-narrow814", 814, 900, True),
            ("immersive-phone390", 390, 844, True),
            ("calm-desktop1512", 1512, 860, False),
        ):
            with self.subTest(case=label):
                context, page, errors = self._open_home(width, height, immersive=immersive)
                try:
                    info = page.evaluate("""() => {
                      const toggles = [...document.querySelectorAll('[data-view="home"] .home-side-toggle, [data-view="home"] .home-side-rail, #home-stage-expand')];
                      const visibleControls = toggles.filter(el => getComputedStyle(el).display !== 'none').length;
                      const mid = document.querySelector('[data-view="home"] .col-mid');
                      const faces = [...document.querySelectorAll('#home-crew .home-face')];
                      const midRect = mid ? mid.getBoundingClientRect() : null;
                      const overflowFaces = midRect ? faces.filter(f => {
                        const fr = f.getBoundingClientRect();
                        return fr.width > 0 && (fr.left < midRect.left - 2 || fr.right > midRect.right + 2);
                      }).length : 0;
                      return {
                        scrollWidth: document.documentElement.scrollWidth,
                        visibleControls,
                        overflowFaces,
                      };
                    }""")
                    self.assertEqual(errors, [])
                    self.assertLessEqual(info["scrollWidth"], width, info)
                    self.assertEqual(info["visibleControls"], 0, info)
                    self.assertEqual(info["overflowFaces"], 0, info)
                finally:
                    context.close()


if __name__ == "__main__":
    unittest.main()
