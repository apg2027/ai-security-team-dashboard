"""Gateway status indicators share colors and accessible text; all API data is simulated.

Run: python3 app/test_gateway_status_ui.py
"""

import functools
import http.server
import threading
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        try:
            super().do_GET()
        except (BrokenPipeError, ConnectionResetError):
            pass  # Closing the browser cancels outstanding media requests.


def run():
    state = {
        "crew": [{"key": "default", "name": "Scylax", "role": "Specialist", "state": "idle",
                  "share": 100, "reachable": True}],
        "gateway": {"state": "stopped", "telegram": "up"},
        "sessions": {"totals": {}}, "box": {}, "capabilities": {}, "ops": [], "alerts": [],
        "hourly": [], "heatmap": {"rows": [], "max": 1},
    }
    handler = functools.partial(QuietHandler, directory=str(Path(__file__).parent))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def intercept(route):
        url = urlsplit(route.request.url)
        if url.hostname != "127.0.0.1" or url.port != server.server_port:
            route.abort()
        elif url.path.startswith("/api/"):
            responses = {
                "/api/state": state, "/api/work": {"tasks": []}, "/api/content": {"shelves": []},
                "/api/chat/history": {"messages": []}, "/api/voice/config": {"auto_greet": False},
                "/api/motion": {"all": True}, "/api/cron": {"jobs": []},
            }
            route.fulfill(json=responses.get(url.path, {"ok": True}))
        elif route.request.method != "GET":
            route.fulfill(status=403, json={"error": "Writes forbidden"})
        else:
            route.continue_()

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            try:
                page = browser.new_page(viewport={"width": 1440, "height": 1000}, reduced_motion="reduce")
                page.route("**/*", intercept)
                page.goto(f"http://127.0.0.1:{server.server_port}/?nosse=1", wait_until="networkidle")
                page.wait_for_function("window.ScylaxState !== undefined")
                cases = [
                    ({"state": "degraded", "unavailable_platforms": ["slack", "discord"]}, "partial", "Gateway degraded", None),
                    ({"state": "starting"}, "partial", "Gateway starting", None),
                    ({"state": "stopping"}, "partial", "Gateway stopping", None),
                    ({"state": "stopped", "telegram": "up"}, "down", "Gateway down", "rgb(255, 90, 77)"),
                    ({}, "down", "Gateway down", "rgb(255, 90, 77)"),
                    ({"state": "running", "telegram": "disabled"}, "healthy", "Gateway running", "rgb(60, 203, 139)"),
                    ({"state": "running", "telegram": "down"}, "partial", "Partial · Telegram not connected", None),
                    ({"state": "running", "telegram": "disconnected"}, "partial", "Partial · Telegram not connected", None),
                    ({"state": "running", "telegram": "unknown"}, "partial", "Partial · Telegram not connected", None),
                    ({"state": "running"}, "partial", "Partial · Telegram not connected", None),
                    ({"state": "running", "telegram": "up"}, "healthy", "Fully healthy", "rgb(60, 203, 139)"),
                    ({"state": "running", "telegram": "connected"}, "healthy", "Fully healthy", "rgb(60, 203, 139)"),
                    ({"state": "stopped", "telegram": "disabled"}, "down", "Gateway down", "rgb(255, 90, 77)"),
                    ({"state": "stopped", "telegram": "disabled", "local_only": True}, "healthy", "Gateway off by design", "rgb(60, 203, 139)"),
                ]
                for gateway, level, text, color in cases:
                    page.evaluate("gateway => applyState({...window.ScylaxState, gateway})", gateway)
                    displays = page.evaluate("""() => [...document.querySelectorAll('.uplink, #comms-sys')].map(el => ({
                      level: el.dataset.health, text: el.querySelector('.uplink-text, .comms-sys-sub').textContent,
                      title: el.title, label: el.getAttribute('aria-label'), role: el.getAttribute('role'),
                      color: getComputedStyle(el.querySelector('.core, .comms-sys-dot')).backgroundColor
                    }))""")
                    assert len(displays) == 2
                    assert displays[0] == displays[1], displays
                    display = displays[0]
                    assert display["level"] == level, (gateway, display)
                    assert display["text"] == text
                    assert text in display["label"] and display["title"] in display["label"]
                    assert display["role"] == "status"
                    if color is None:
                        color = page.evaluate("""() => {
                          const probe = document.createElement('span'); probe.style.background = 'var(--hud-amber)';
                          document.body.append(probe); const color = getComputedStyle(probe).backgroundColor;
                          probe.remove(); return color;
                        }""")
                    assert display["color"] == color, (gateway, display)
                print(f"PASS: both status indicators match colors, text, titles and accessible labels in {len(cases)} cases")
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(5)


if __name__ == "__main__":
    run()
