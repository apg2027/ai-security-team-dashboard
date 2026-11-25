"""Browser layout regression tests for the Agents view (Immersive orbital/dossier + Calm feed + Home spot check).

Uses isolated temporary JMC_DATA_DIR with synthetic 512x512 square PNG avatars so no real Hermes
state or external services are touched. Run with:
  python3 -m unittest test_agents_layout_ui -v
"""
import http.server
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


class AgentsLayoutUiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright

        cls.tmp = tempfile.TemporaryDirectory(prefix="mpa-agents-ui-")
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
                "configuredModel": "google/gemini-3.5-flash-lite",
                "configuredProvider": "vertex",
                "runtimeModel": {"model": "google/gemini-3.5-flash-lite", "provider": "vertex", "status": "matching"},
                "channel": "dashboard", "telegram": False, "reachable": True,
                "share": 100 if k == "default" else 0,
                "sessions": 12 if k == "default" else 0,
                "messages": 98 if k == "default" else 0,
                "tokens": 1120000 if k == "default" else 0,
                "tasks": 45 if k == "default" else 0,
                "failed": 0, "events": 45 if k == "default" else 0,
                "mix": {"completed": 45 if k == "default" else 0, "running": 0, "failed": 0},
                "hourly": [0] * 12 + ([4] if k == "default" else [0]),
            } for k, n, c, r, _ in AGENTS],
            "ops": [
                {"t": "21:20:07", "agent": "Atlas", "op": "Comms: I think she is ready", "state": "ok"},
                {"t": "20:35:54", "agent": "Atlas", "op": "Comms: What model are you using", "state": "ok"},
                {"t": "20:35:42", "agent": "Atlas", "op": "Comms: hello mugs", "state": "ok"},
                {"t": "20:35:36", "agent": "Atlas", "op": "Comms: Hello", "state": "ok"},
            ],
            "heatmap": {
                "rows": [
                    {"key": k, "name": n, "counts": [0] * 20 + ([4] if k == "default" else [0]) + [0] * 3,
                     "total": 4 if k == "default" else 0}
                    for k, n, _, _, _ in AGENTS
                ],
                "max": 4, "total_events": 4, "peak_hour": 20,
            },
            "sessions": {"recent": [{
                "agent": "default", "title": "Identify current AI model", "source": "api_server",
                "model": "google/gemini-3.5-flash-lite", "messages": 9, "tokens": 26654,
                "id": "api_17952933333_2a745d4e",
            }]},
            "totals": {"sessions": 12, "messages": 98, "tokens": 1120000, "tool_calls": 20,
                       "input": 800000, "output": 320000, "cache_read": 0, "reasoning": 0},
            "gateway": {"state": "running", "pid": 1, "platforms": ["api_server", "teams"]},
            "alerts": [], "events": [], "hourly": [0] * 13, "models": [],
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

    def _open_page(self, width, height, *, immersive, route_hash="agents", sidebar_open=False):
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
                    "/api/chat/history": {"messages": [{"role": "assistant", "text": "Atlas ready for briefing."}]},
                }
                route.fulfill(json=responses.get(url.path, {"ok": True}))
            else:
                route.continue_()

        page.route("**/*", intercept)
        page.add_init_script(f"""
          localStorage.setItem('scylax-appearance', JSON.stringify({{
            v: 3, accent: 'cyan', size: 100, mode: 'dark', theme: 'wn-original',
            immersive: {'true' if immersive else 'false'}
          }}));
          localStorage.setItem('scylax-wn-panel', '{"open" if sidebar_open else "closed"}');
          localStorage.setItem('scylax-sub-agents-v', '2');
          localStorage.setItem('scylax-sub-agents', 'profiles');
        """)
        page.goto(f"{self.base_url}/?nosse=1#{route_hash}", wait_until="load")
        return context, page, errors

    def test_immersive_orbital_dossier_and_portrait_rail_across_viewports(self):
        shot_dir = os.environ.get("SAVE_SCREENSHOTS_DIR")
        cases = [
            # Side-by-side dossiers must fit the actual stage; font metrics can
            # change their height without hiding any content or action.
            ("wide1512", 1512, 860, None),
            ("mid1400", 1400, 900, None),
            ("laptop1280", 1280, 800, None),
            ("laptop1280-arial", 1280, 800, None),
            ("tall1200x1600", 1200, 1600, 640),
            ("narrow814", 814, 900, 660),
            ("phone390", 390, 844, 1500),
        ]
        for label, width, height, max_dossier_h in cases:
            with self.subTest(viewport=f"{label}-{width}x{height}"):
                context, page, errors = self._open_page(width, height, immersive=True)
                try:
                    if label == "laptop1280-arial":
                        # External fonts are blocked by the fixture. Also exercise a
                        # common local fallback instead of relying only on this OS's UI font.
                        page.add_style_tag(content="""
                          #roster-dossier, #roster-dossier * {
                            font-family: Arial, sans-serif !important;
                          }
                        """)
                    page.wait_for_selector("#agent-dots .agent-dot-face")
                    page.wait_for_selector("#roster-dossier .dos-portrait img")
                    # On stacked viewports (#agent-dots sits below the fold), scroll the rail
                    # into view briefly so loading="lazy" images decode deterministically, then
                    # restore scroll to top before measuring above-the-fold bounds.
                    page.evaluate("""() => {
                      document.querySelectorAll('#agent-dots img').forEach(i => { i.loading = 'eager'; });
                      document.querySelector('#agent-dots')?.scrollIntoView({ block: 'center', behavior: 'instant' });
                    }""")
                    page.wait_for_function("""() => {
                      const imgs = [...document.querySelectorAll('#agent-dots .agent-dot-face, #roster-dossier .dos-portrait img')];
                      imgs.forEach(i => { if (i.loading === 'lazy') i.loading = 'eager'; });
                      return imgs.length === 18 && imgs.every(i => i.complete && i.naturalWidth === 512);
                    }""")
                    page.evaluate("""() => {
                      window.scrollTo(0, 0);
                      const stage = document.querySelector('.stage');
                      if (stage) stage.scrollTop = 0;
                    }""")
                    page.wait_for_timeout(120)
                    metrics = page.evaluate("""() => {
                      const r = el => el.getBoundingClientRect();
                      const faces = [...document.querySelectorAll('#agent-dots .agent-dot-face')];
                      const roles = [...document.querySelectorAll('#agent-dots .agent-dot-role')];
                      const figs = [...document.querySelectorAll('#roster-dossier .dos-fig')];
                      const portrait = document.querySelector('#roster-dossier .dos-portrait');
                      const dossier = document.querySelector('#roster-dossier');
                      const dots = document.querySelector('#agent-dots');
                      const stage = document.querySelector('.stage');
                      const chatBtn = document.querySelector('#roster-dossier button[data-flip="comms"]');
                      const btnRect = chatBtn ? r(chatBtn) : null;
                      const hitEl = btnRect
                        ? document.elementFromPoint(btnRect.left + btnRect.width / 2, btnRect.top + btnRect.height / 2)
                        : null;
                      const stageStyle = stage ? getComputedStyle(stage) : null;
                      const truncatedFigs = figs
                        .filter(el => el.scrollWidth > el.clientWidth + 1)
                        .map(el => ({ text: el.textContent, scrollW: el.scrollWidth, clientW: el.clientWidth }));
                      return {
                        innerWidth: window.innerWidth,
                        innerHeight: window.innerHeight,
                        scrollWidth: document.documentElement.scrollWidth,
                        faceCount: faces.length,
                        maxFaceW: Math.round(Math.max(...faces.map(f => r(f).width))),
                        maxFaceH: Math.round(Math.max(...faces.map(f => r(f).height))),
                        minFaceW: Math.round(Math.min(...faces.map(f => r(f).width))),
                        maxFaceRight: Math.round(Math.max(...faces.map(f => r(f).right))),
                        minFaceLeft: Math.round(Math.min(...faces.map(f => r(f).left))),
                        visibleRoles: roles.filter(el => getComputedStyle(el).display !== 'none').length,
                        portraitW: Math.round(r(portrait).width),
                        portraitH: Math.round(r(portrait).height),
                        dossierW: Math.round(r(dossier).width),
                        dossierH: Math.round(r(dossier).height),
                        dossierTop: Math.round(r(dossier).top),
                        dossierBottom: Math.round(r(dossier).bottom),
                        dossierRight: Math.round(r(dossier).right),
                        dotsH: Math.round(r(dots).height),
                        dotsRight: Math.round(r(dots).right),
                        stageBottom: stage ? Math.round(r(stage).bottom) : 0,
                        stageTop: stage ? Math.round(r(stage).top) : 0,
                        stageMask: stageStyle ? (stageStyle.maskImage || stageStyle.webkitMaskImage || 'none') : '',
                        chatBtnBottom: btnRect ? Math.round(btnRect.bottom) : 0,
                        chatBtnHit: !!(chatBtn && hitEl && (hitEl === chatBtn || chatBtn.contains(hitEl))),
                        figTexts: figs.map(el => el.textContent),
                        truncatedFigs,
                      };
                    }""")
                    self.assertEqual(errors, [])
                    self.assertLessEqual(metrics["scrollWidth"], width, metrics)
                    self.assertEqual(metrics["faceCount"], 17)
                    self.assertEqual(metrics["visibleRoles"], 0)
                    self.assertIn("1.12M", metrics["figTexts"])
                    self.assertEqual(metrics["truncatedFigs"], [], f"{label} truncated figures: {metrics}")
                    self.assertGreaterEqual(metrics["minFaceW"], 28, metrics)
                    self.assertLessEqual(metrics["maxFaceW"], 44, metrics)
                    self.assertLessEqual(metrics["maxFaceH"], 44, metrics)
                    self.assertGreaterEqual(metrics["minFaceLeft"], 0, metrics)
                    self.assertLessEqual(metrics["maxFaceRight"], width, metrics)
                    self.assertLessEqual(metrics["dotsRight"], width, metrics)
                    self.assertLessEqual(metrics["dossierRight"], width, metrics)
                    self.assertGreaterEqual(metrics["portraitW"], 120, metrics)
                    self.assertLessEqual(metrics["portraitH"], 275, metrics)
                    if max_dossier_h is not None:
                        self.assertLessEqual(metrics["dossierH"], max_dossier_h, metrics)
                    if width >= 1200:
                        self.assertLessEqual(metrics["dotsH"], 440, metrics)
                    if max_dossier_h is None:
                        # Lower dossier rows and "Chat with Atlas" must sit visibly above #city,
                        # unclipped by .stage and not faded by a bottom mask. Check the entire
                        # card against the viewport, not a height calibrated to one OS font.
                        self.assertGreaterEqual(metrics["dossierTop"], max(0, metrics["stageTop"]), metrics)
                        self.assertLessEqual(metrics["dossierBottom"], min(height, metrics["stageBottom"]), metrics)
                        self.assertEqual(metrics["stageMask"], "none", metrics)
                        self.assertLessEqual(metrics["chatBtnBottom"], height, metrics)
                        self.assertLessEqual(metrics["chatBtnBottom"], metrics["stageBottom"], metrics)
                        self.assertTrue(metrics["chatBtnHit"], f"{label} Chat button obstructed: {metrics}")

                    if shot_dir:
                        page.screenshot(path=str(Path(shot_dir) / f"agents-verified-immersive-{label}.png"))

                    if label == "laptop1280":
                        # Verify "Chat with Atlas" is genuinely clickable without scrolling at 1280x800.
                        page.locator('#roster-dossier button[data-flip="comms"]').click()
                        page.wait_for_function("document.querySelector('#roster-dossier .dos-flip')?.getAttribute('data-flipped') === 'true'")
                        page.locator('#roster-dossier button[data-flip="stats"]').click()
                        page.wait_for_function("document.querySelector('#roster-dossier .dos-flip')?.getAttribute('data-flipped') === 'false'")

                    if label == "wide1512":
                        # Verify dossier flip to chat back-face is unclipped and fits within card bounds.
                        before_flip_h = metrics["dossierH"]
                        page.locator('#roster-dossier button[data-flip="comms"]').click()
                        page.wait_for_function("document.querySelector('#roster-dossier .dos-flip')?.getAttribute('data-flipped') === 'true'")
                        page.wait_for_timeout(120)
                        flip_metrics = page.evaluate("""() => {
                          const r = el => el.getBoundingClientRect();
                          const flip = document.querySelector('#roster-dossier .dos-flip');
                          const back = document.querySelector('#roster-dossier .dos-face-back');
                          const input = document.querySelector('#dchat-text');
                          const send = document.querySelector('#dchat-send');
                          const dossier = document.querySelector('#roster-dossier');
                          return {
                            dossierH: Math.round(r(dossier).height),
                            flipBottom: Math.round(r(flip).bottom),
                            backBottom: Math.round(r(back).bottom),
                            backScrollH: back.scrollHeight,
                            backClientH: back.clientHeight,
                            inputBottom: Math.round(r(input).bottom),
                            sendRight: Math.round(r(send).right),
                            backRight: Math.round(r(back).right),
                          };
                        }""")
                        self.assertLessEqual(abs(flip_metrics["dossierH"] - before_flip_h), 4, flip_metrics)
                        self.assertLessEqual(flip_metrics["inputBottom"], flip_metrics["flipBottom"] + 2, flip_metrics)
                        self.assertLessEqual(flip_metrics["sendRight"], flip_metrics["backRight"] + 2, flip_metrics)
                        self.assertLessEqual(flip_metrics["backScrollH"], flip_metrics["backClientH"] + 2, flip_metrics)
                        if shot_dir:
                            page.screenshot(path=str(Path(shot_dir) / "agents-verified-immersive-wide1512-flipped.png"))
                        page.locator('#roster-dossier button[data-flip="stats"]').click()
                        page.wait_for_function("document.querySelector('#roster-dossier .dos-flip')?.getAttribute('data-flipped') === 'false'")

                        # Clicking a specialist avatar in the rail updates the dossier cleanly.
                        page.locator('#agent-dots .agent-dot[data-pick="gate"]').click()
                        page.wait_for_function("document.querySelector('#roster-dossier .dos-name')?.textContent === 'Gate'")
                        self.assertEqual(
                            page.locator("#roster-dossier .dos-portrait img").get_attribute("src").split("?")[0],
                            "/avatars/agents/gate.png",
                        )
                finally:
                    context.close()

    def test_calm_profiles_feed_keeps_portraits_and_rail_bounded(self):
        shot_dir = os.environ.get("SAVE_SCREENSHOTS_DIR")
        for label, width, height in (("wide", 1512, 860), ("phone", 390, 844)):
            with self.subTest(viewport=f"{label}-{width}x{height}"):
                context, page, errors = self._open_page(width, height, immersive=False)
                try:
                    page.wait_for_selector("#pf-feed .pf-portrait img", state="attached")
                    page.wait_for_function("""() => {
                      const portrait = document.querySelector('#pf-feed .pf-page .pf-portrait img');
                      if (!portrait || !portrait.complete || portrait.naturalWidth !== 512) return false;
                      const rail = document.querySelector('#pf-rail');
                      if (!rail || getComputedStyle(rail).display === 'none') return true;
                      const railImgs = [...rail.querySelectorAll('.pf-dot img')];
                      railImgs.forEach(i => { if (i.loading === 'lazy') i.loading = 'eager'; });
                      return railImgs.length === 17 && railImgs.every(i => i.complete && i.naturalWidth === 512);
                    }""")
                    page.wait_for_timeout(120)
                    metrics = page.evaluate("""() => {
                      const r = el => el.getBoundingClientRect();
                      const railFrames = [...document.querySelectorAll('#pf-rail .pf-dot > .face-crop')];
                      const railVisible = getComputedStyle(document.querySelector('#pf-rail')).display !== 'none';
                      const portrait = document.querySelector('#pf-feed .pf-page .pf-portrait');
                      return {
                        scrollWidth: document.documentElement.scrollWidth,
                        portraitW: Math.round(r(portrait).width),
                        portraitH: Math.round(r(portrait).height),
                        portraitRight: Math.round(r(portrait).right),
                        railVisible,
                        maxRailFrameW: railVisible && railFrames.length ? Math.round(Math.max(...railFrames.map(i => r(i).width))) : 0,
                        maxRailFrameRight: railVisible && railFrames.length ? Math.round(Math.max(...railFrames.map(i => r(i).right))) : 0,
                      };
                    }""")
                    self.assertEqual(errors, [])
                    self.assertLessEqual(metrics["scrollWidth"], width, metrics)
                    self.assertGreater(metrics["portraitW"], 0, metrics)
                    self.assertGreater(metrics["portraitH"], 0, metrics)
                    self.assertLessEqual(metrics["portraitRight"], width, metrics)
                    if metrics["railVisible"]:
                        self.assertLessEqual(metrics["maxRailFrameW"], 44, metrics)
                        self.assertLessEqual(metrics["maxRailFrameRight"], width, metrics)
                    if shot_dir:
                        page.screenshot(path=str(Path(shot_dir) / f"agents-verified-calm-{label}.png"))
                finally:
                    context.close()

    def test_profiles_remain_readable_with_secondary_sidebar_open(self):
        for width in (1280, 1512):
            with self.subTest(width=width):
                context, page, errors = self._open_page(width, 800, immersive=True, sidebar_open=True)
                try:
                    page.wait_for_selector('#roster-dossier .dos-name')
                    metrics = page.evaluate("""() => {
                      const rect = s => document.querySelector(s).getBoundingClientRect();
                      const dossier = rect('#roster-dossier');
                      const stage = rect('#roster-orbit');
                      const col = rect('#roster-dossier .dos-col');
                      return {scroll: document.documentElement.scrollWidth,
                        dossierWidth: dossier.width, columnWidth: col.width,
                        stacked: dossier.top >= stage.bottom - 1};
                    }""")
                    self.assertEqual(errors, [])
                    self.assertLessEqual(metrics['scroll'], width, metrics)
                    self.assertTrue(metrics['stacked'], metrics)
                    self.assertGreaterEqual(metrics['columnWidth'], 200, metrics)
                finally:
                    context.close()

    def test_home_view_unaffected_by_agents_layout_rules(self):
        context, page, errors = self._open_page(1512, 860, immersive=False, route_hash="home")
        try:
            page.wait_for_selector('[data-view="home"]:not([hidden])')
            page.wait_for_timeout(150)
            metrics = page.evaluate("""() => ({
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
              homeVisible: !document.querySelector('[data-view="home"]').hidden,
            })""")
            self.assertEqual(errors, [])
            self.assertTrue(metrics["homeVisible"])
            self.assertLessEqual(metrics["scrollWidth"], 1512, metrics)
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
