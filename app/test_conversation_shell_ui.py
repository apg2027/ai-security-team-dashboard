"""Cross-view voice and chat check with fake agent and speech services.

Self-hosting by default on an ephemeral port. Optionally set BASE_URL to test against an external server:
  BASE_URL=http://127.0.0.1:8900 python3 app/test_conversation_shell_ui.py
"""
import functools
import http.server
import json
import os
import threading
from pathlib import Path

from test_voice_ui import silent_wav

ROOT = Path(__file__).parent


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_a):
        pass

    def guess_type(self, path):
        return {".mjs": "application/javascript", ".wasm": "application/wasm"}.get(Path(path).suffix) or super().guess_type(path)


class QuietServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128


def run():
    from playwright.sync_api import sync_playwright

    srv = None
    base = os.environ.get("BASE_URL")
    patches = []
    if not base:
        # The real request handler on a temporary data folder. A plain file server has no /api/state,
        # so the page never finished loading and this test timed out waiting for the voice settings.
        import tempfile
        from unittest import mock
        import server
        folder = tempfile.TemporaryDirectory()
        patches = [mock.patch.object(server, "GATE_ON", False), mock.patch.object(server, "DATA_DIR", Path(folder.name))]
        for patch in patches:
            patch.start()
        handler = type("H", (server.Handler,), {"log_message": lambda *a: None})
        srv = QuietServer(("127.0.0.1", 0), handler)
        srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}"
    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(headless=True, args=[
            "--autoplay-policy=no-user-gesture-required",
            "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
        ])
        try:
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.set_default_timeout(10000)
            errors, voice_requests, typed_requests = [], [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.add_init_script("""
              window.__shellFixture = { recognisers: [] };
              window.SpeechRecognition = class {
                constructor() { this.running = false; window.__shellFixture.recognisers.push(this); }
                start() { this.running = true; }
                stop() { this.running = false; setTimeout(() => this.onend?.(), 0); }
                abort() { this.stop(); }
              };
              const play = HTMLMediaElement.prototype.play;
              HTMLMediaElement.prototype.play = function(...args) {
                window.__shellFixture.audio = this;
                return play.apply(this, args);
              };
            """)
            page.route("**/api/voice/config", lambda route: route.fulfill(json={
                "scenario": 1, "input_mode": "browser", "interaction_mode": "hands_free",
                "engine_up": True, "speed": 1, "auto_greet": False, "cast": {},
            }))
            page.route("**/api/connections/actions", lambda route: route.fulfill(json={"actions": []}))
            page.route("**/api/work*", lambda route: route.fulfill(json={
                "tasks": [], "boards": [{"slug": "default", "name": "Default board"}], "selected_board": "default",
            }))
            page.route("**/api/voice", lambda route: route.fulfill(
                content_type="audio/wav", body=silent_wav()))
            page.route("**/api/chat/history?**", lambda route: route.fulfill(json={
                "messages": [], "session": None, "telegram": None,
            }))

            def stream(route):
                voice_requests.append(route.request.post_data_json)
                reply = "This spoken answer continues while you move between Jarvis pages."
                route.fulfill(content_type="text/event-stream", body=(
                    "event: delta\ndata: " + json.dumps({"text": reply}) + "\n\n"
                    "event: done\ndata: " + json.dumps({"reply": reply}) + "\n\n"))

            page.route("**/api/chat/stream", stream)

            def typed(route):
                typed_requests.append(route.request.post_data_json)
                route.fulfill(content_type="text/plain", body="Typed reply from fixture")

            page.route("**/api/chat/send", typed)
            page.goto(base, wait_until="domcontentloaded")
            page.wait_for_function("VOICE_CFG.interaction_mode === 'hands_free'")
            page.locator("[data-conversation-voice]").click()
            page.wait_for_function("ptt.listening && ptt.latched")
            page.evaluate("window.__shellFixture.originalRec = ptt.rec")
            page.evaluate("showView('library')")
            assert page.locator('[data-view="library"]').is_visible()
            assert page.evaluate("ptt.listening && ptt.rec === window.__shellFixture.originalRec")
            assert page.locator("[data-conversation-status]").is_visible()
            assert page.locator("[data-conversation-panel]").is_visible(), "active chat opens across pages"

            page.evaluate("""() => {
              const result = [{ transcript: 'Keep answering across pages' }];
              result.isFinal = true;
              ptt.rec.onresult({ resultIndex: 0, results: [result] });
            }""")
            page.locator("[data-conversation-voice]").click()
            page.wait_for_function("ptt.speaking && __shellFixture.audio && !__shellFixture.audio.paused")
            assert len(voice_requests) == 1
            page.evaluate("showView('settings')")
            assert page.evaluate("ptt.speaking && !__shellFixture.audio.paused"), "audio keeps playing across views"
            assert page.locator("[data-conversation-panel]").is_visible(), "chat stays open during navigation"
            page.locator("[data-conversation-panel] textarea").focus()
            page.keyboard.press("Escape")
            assert not page.locator("[data-conversation-panel]").is_visible()
            assert page.evaluate("ptt.speaking"), "hiding chat leaves voice live"
            page.locator("[data-conversation-toggle]").click()
            page.wait_for_function("document.querySelector('[data-conversation-log]').textContent.includes('Keep answering across pages')")
            assert page.locator("[data-conversation-log]").is_visible()
            page.locator("[data-conversation-end]").click()
            page.wait_for_function("!ptt.convo && !ptt.speaking && !ptt.listening")
            assert page.evaluate("__shellFixture.audio.paused")

            page.locator("[data-conversation-panel] textarea").fill("Typed message across pages")
            page.locator("[data-conversation-send]").click()
            page.wait_for_function("document.querySelector('[data-conversation-log]').textContent.includes('Typed reply from fixture')")
            page.evaluate("showView('agents')")
            assert page.locator("[data-conversation-log]").get_by_text("Typed reply from fixture").is_visible()
            assert len(typed_requests) == 1
            assert typed_requests[0]["text"] == "Typed message across pages"
            page.evaluate("document.querySelector('[data-conversation-close]').click()")
            page.evaluate("showView('chat')")
            page.evaluate("showView('library')")
            assert page.locator("[data-conversation-panel]").is_visible(), "Comms hands its active chat to the popup"
            assert page.locator("[data-conversation-log]").get_by_text("Typed reply from fixture").is_visible()
            page.set_viewport_size({"width": 390, "height": 740})
            page.locator(".conversation-bar").wait_for(state="attached")
            panel = page.locator("[data-conversation-panel]").bounding_box()
            bar = page.locator(".conversation-bar").bounding_box()
            assert panel and bar and panel["x"] >= 0 and panel["x"] + panel["width"] <= 390
            assert bar["x"] >= 0 and bar["x"] + bar["width"] <= 390
            assert not errors, errors
            page.close()
            print("PASS cross-view voice, audio, popup, typed chat and End voice")
        finally:
            browser.close()
            if srv:
                srv.shutdown()
                srv.server_close()
            for patch in patches:
                patch.stop()


if __name__ == "__main__":
    run()
