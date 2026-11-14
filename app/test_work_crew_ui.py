"""The Work page offers only the live crew, while old cards keep showing a former agent's name.

Run: python3 -m unittest test_work_crew_ui (requires Playwright Chromium). All API data is simulated and
every write is refused, so nothing reads or changes the real board.
"""
import functools
import http.server
import threading
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROLES = {"gate": "Identity and Access Security Specialist", "watch": "Detection Engineer"}
SPECIALISTS = ["gate", "ledger", "patch", "proof", "relay", "scout", "signal", "steward", "trace", "watch"]
LIVE = ["default", *SPECIALISTS]
FORMER = ["dev", "research", "assistant"]


def member(key):
    if key == "default":
        return {"key": key, "name": "Scylax", "role": "Chief of staff", "initials": "SC", "state": "idle",
                "share": 100, "reachable": True}
    return {"key": key, "name": key.title(), "role": ROLES.get(key, "Security specialist"),
            "initials": key[:2].upper(), "state": "standby", "share": 0, "reachable": True}


def crew(keys):
    return [member(key) for key in keys]


def state_for(keys):
    return {"crew": crew(keys), "gateway": {"state": "running", "telegram": "up"}, "sessions": {"totals": {}},
            "box": {}, "capabilities": {}, "ops": [], "alerts": [], "hourly": [], "heatmap": {"rows": [], "max": 1}}


def task(ident, assignee):
    return {"id": ident, "title": f"Card {ident}", "status": "ready", "assignee": assignee, "created_at": 100}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        try:
            super().do_GET()
        except (BrokenPipeError, ConnectionResetError):
            pass  # Closing the browser cancels outstanding media requests.


class WorkCrewUiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        handler = functools.partial(QuietHandler, directory=str(Path(__file__).parent))
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(5)

    def open_work(self, keys=LIVE, tasks=(), work_ready=True):
        """Open the Work page. With work_ready False the slow /api/work call never answers, as during a long snapshot."""
        page = self.browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
        self.addCleanup(page.close)
        snapshot = {"tasks": list(tasks), "missions": [], "boards": [{"slug": "default", "name": "Default board"}],
                    "selected_board": "default", "agents": [dict(m, profile=m["key"]) for m in crew(keys)]}
        state = state_for(keys)
        port = self.server.server_port
        held = []
        self.addCleanup(lambda: [route.abort() for route in held])

        def intercept(route):
            url = urlsplit(route.request.url)
            if url.hostname != "127.0.0.1" or url.port != port:
                route.abort()
            elif route.request.method != "GET":
                route.fulfill(status=403, json={"error": "Writes forbidden"})
            elif url.path == "/api/work":
                if work_ready:
                    route.fulfill(json=snapshot)
                else:
                    held.append(route)
            elif url.path.startswith("/api/"):
                responses = {"/api/state": state, "/api/content": {"shelves": []}, "/api/chat/history": {"messages": []},
                             "/api/voice/config": {"auto_greet": False}, "/api/motion": {"all": True},
                             "/api/cron": {"jobs": []}}
                route.fulfill(json=responses.get(url.path, {"ok": True}))
            elif url.path == "/avatars-map.js":
                route.fulfill(content_type="application/javascript",
                              body="window.__BUILTIN_PORTRAITS__=Object.assign({},window.__PORTRAITS__);window.__CUSTOM_PORTRAITS__={};")
            elif url.path == "/sections-map.js":
                route.fulfill(content_type="application/javascript", body="")
            else:
                route.continue_()

        page.route("**/*", intercept)
        page.goto(f"http://127.0.0.1:{port}/?nosse=1#work", wait_until="domcontentloaded")
        page.wait_for_function("window.ScylaxState !== undefined")
        if work_ready:
            page.wait_for_function("document.getElementById('work-sync').dataset.state === 'ok'")
        return page

    def choices(self, page, name):
        return page.evaluate("""name => [...document.querySelectorAll(`#work-new-dialog [name="${name}"]`)].map(i => i.value)""", name)

    def open_composer(self, page):
        page.locator("#work-new").click()
        page.locator("#work-new-dialog").wait_for(state="visible")

    def test_new_work_offers_the_live_crew_only(self):
        page = self.open_work()
        self.open_composer(page)
        self.assertEqual(self.choices(page, "assignee"), ["", *LIVE])
        self.assertEqual(self.choices(page, "workers"), LIVE)
        roles = page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('#work-new-dialog [data-pick="assignee"] label')]
          .map(l => [l.querySelector('input').value, l.querySelector('small')?.textContent || '']))""")
        self.assertEqual(roles["gate"], ROLES["gate"])
        self.assertEqual(roles["watch"], ROLES["watch"])

    def test_crew_shows_before_the_slow_board_snapshot_returns(self):
        page = self.open_work(work_ready=False)
        page.wait_for_function("window.ScylaxState.crew.length === 11")
        self.open_composer(page)
        self.assertEqual(self.choices(page, "assignee"), ["", *LIVE])

    def test_open_dialog_picks_up_a_crew_change_and_keeps_the_choice(self):
        page = self.open_work()
        self.open_composer(page)
        page.locator('#work-new-dialog [data-pick="assignee"] input[value="gate"]').check(force=True)
        page.evaluate("keys => applyState({...window.ScylaxState, crew: keys})", crew([*LIVE, "newcomer"]))
        page.wait_for_function("""document.querySelector('#work-new-dialog [data-pick="assignee"] input[value="newcomer"]')""")
        self.assertEqual(page.evaluate("""document.querySelector('#work-new-dialog [name="assignee"]:checked').value"""), "gate")

    def test_list_follows_a_crew_that_still_has_the_core_agents(self):
        keys = ["default", *FORMER, *SPECIALISTS]
        page = self.open_work(keys=keys)
        self.open_composer(page)
        self.assertEqual(self.choices(page, "assignee"), ["", *keys])

    def test_card_for_an_archived_agent_keeps_its_name_but_is_not_offered(self):
        page = self.open_work(tasks=[task("t1", "dev"), task("t2", "gate")])
        page.locator('[data-task-id="t1"]').first.wait_for()
        self.assertIn("Dev", page.locator('.wk-card[data-task-id="t1"] .wk-card-foot').text_content())
        self.assertNotIn("Unassigned", page.locator('.wk-card[data-task-id="t1"] .wk-card-foot').text_content())
        self.assertEqual(page.locator('.wk-chip[data-filter="dev"]').count(), 1)

        self.open_composer(page)
        self.assertNotIn("dev", self.choices(page, "assignee"))
        self.assertNotIn("dev", self.choices(page, "workers"))
        page.evaluate("document.getElementById('work-new-dialog').close()")

        page.locator('.wk-card[data-task-id="t1"] [data-select-id="t1"]').check()
        bulk = page.evaluate("[...document.querySelectorAll('#work-bulk-agent option')].map(o => o.value)")
        self.assertNotIn("dev", bulk)
        self.assertIn("gate", bulk)

    def test_archived_filter_does_not_preselect_the_archived_agent(self):
        page = self.open_work(tasks=[task("t1", "research")])
        page.locator('.wk-chip[data-filter="research"]').click()
        self.open_composer(page)
        self.assertEqual(page.evaluate("""document.querySelector('#work-new-dialog [name="assignee"]:checked').value"""), "")
        self.assertEqual(page.evaluate("""[...document.querySelectorAll('#work-new-dialog [name="workers"]:checked')].map(i => i.value)"""), ["default"])

    def test_specialist_without_a_picture_shows_initials(self):
        page = self.open_work(tasks=[task("t2", "gate")])
        # A portrait sits in a span frame too, so wait for the monogram itself.
        page.wait_for_function("""document.querySelector('.wk-card[data-task-id="t2"] .wk-card-foot .wk-avatar:not(.face-crop)')?.tagName === 'SPAN'""")
        self.assertEqual(page.locator('.wk-card[data-task-id="t2"] .wk-card-foot .wk-avatar').text_content(), "GA")


if __name__ == "__main__":
    unittest.main()
