"""Calendar picker browser regression: real Settings > Integrations UI, mocked API, no Composio calls.

Run: python3 app/test_calendar_picker_ui.py (requires Playwright Chromium).
"""
import functools
import http.server
import json
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


PRIMARY_ID = "owner@example.test"
CALENDARS = [
    {"id": PRIMARY_ID, "name": "Owner", "primary": True, "timezone": "Europe/London"},
    {"id": "team@group.calendar.google.com", "name": "Team", "primary": False, "timezone": "Europe/London"},
    {"id": "family@group.calendar.google.com", "name": "Family <b>home</b>", "primary": False, "timezone": "Europe/London"},
    {"id": "holidays@group.v.calendar.google.com", "name": "UK holidays", "primary": False, "timezone": "Europe/London"},
    {"id": "gym@group.calendar.google.com", "name": "Gym", "primary": False, "timezone": "Europe/London"},
    {"id": "travel@group.calendar.google.com", "name": "Travel", "primary": False, "timezone": "Europe/London"},
]


def run():
    connection = {"id": "googlecalendar", "name": "Google Calendar", "description": "Meetings and events",
                  "connected": True, "paused": False, "removed": False, "status": "connected",
                  "accounts": [{"id": "fixture", "label": "Owner account", "status": "ACTIVE"}],
                  "account": "fixture", "agents": [], "vault": "", "access": "read_only"}
    connections = {"connections": [connection], "agents": [], "vaults": [], "cli": True, "error": "",
                   "install_error": "", "installing": False, "signed_in": True, "signing_in": False,
                   "wingman": {"paired": False, "status": "not_paired"}}
    fixture = {"selection": [{"id": "primary", "name": "Primary"}], "partial": False, "discover_status": 200}
    saves, errors, other_writes = [], [], []

    handler = functools.partial(QuietHandler, directory=str(Path(__file__).parent))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def api(route):
        request = route.request
        path = request.url.split("/api/", 1)[1].split("?", 1)[0]
        if path == "connections/calendars":
            if request.method == "POST":
                ids = request.post_data_json["ids"]
                saves.append(ids)
                if not 1 <= len(ids) <= 5:
                    return route.fulfill(status=400, json={"error": "Choose between one and five calendars."})
                fixture["selection"] = [{"id": i, "name": i} for i in ids]
                return route.fulfill(json={"account": "fixture", "revision": len(saves), "calendars": fixture["selection"]})
            if fixture["discover_status"] != 200:
                return route.fulfill(status=fixture["discover_status"],
                                     json={"error": "Calendar discovery is unavailable. Check the selected account."})
            return route.fulfill(json={"calendars": CALENDARS, "partial": fixture["partial"],
                                       "selection": {"account": "fixture", "revision": len(saves),
                                                     "calendars": fixture["selection"]}})
        if request.method != "GET":
            other_writes.append(path)
            return route.fulfill(status=403, json={"error": "Writes forbidden in test"})
        responses = {
            "connections": connections,
            "state": {"crew": [], "gateway": {"state": "running"}, "capabilities": {}, "alerts": []},
            "work": {"tasks": []}, "content": {"total": 0, "shelves": []}, "chat/history": {"messages": []},
            "voice/config": {"auto_greet": False, "scenario": 1, "cast": {}}, "motion": {"all": True},
            "cron": {"jobs": []}, "owner": {"name": "Owner"},
        }
        route.fulfill(json=responses.get(path, {"ok": True}))

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for width in (1440, 390):
                saves.clear()
                fixture.update(selection=[{"id": "primary", "name": "Primary"}], partial=False, discover_status=200)
                page = browser.new_page(viewport={"width": width, "height": 1000}, reduced_motion="reduce")
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on("dialog", lambda dialog: (errors.append("unexpected dialog: " + dialog.message), dialog.dismiss()))
                page.add_init_script("window.EventSource = class { constructor() { setTimeout(() => this.onopen?.(), 10); } close() {} };")
                page.route("**/api/**", api)
                page.goto(f"http://127.0.0.1:{server.server_port}", wait_until="domcontentloaded")
                page.keyboard.press("Escape")
                page.evaluate("showView('settings')")
                page.locator('.set-rail-item[data-set="integrations"]').click()
                page.locator('[data-connection="googlecalendar"]').click()
                section = page.locator(".connection-calendar-selection")
                section.wait_for()
                save = section.locator("[data-calendar-save]")
                status = section.locator("[data-calendar-status]")
                boxes = section.locator("[data-calendar-list] input[type=checkbox]")
                assert save.is_hidden()

                # Discovery failure is reported and nothing is saved.
                fixture["discover_status"] = 503
                section.locator("[data-calendar-discover]").click()
                page.locator("#connection-feedback").filter(has_text="Calendar discovery is unavailable").wait_for()
                assert save.is_hidden() and boxes.count() == 0
                fixture["discover_status"] = 200

                # Default "primary" alias pre-selects the calendar Google marks as primary.
                section.locator("[data-calendar-discover]").click()
                boxes.first.wait_for()
                assert boxes.count() == len(CALENDARS)
                checked = section.locator("[data-calendar-list] input:checked")
                assert [checked.nth(i).get_attribute("value") for i in range(checked.count())] == [PRIMARY_ID]
                assert "Owner · Primary" in section.locator("[data-calendar-list]").inner_text()
                assert "Family <b>home</b>" in section.locator("[data-calendar-list]").inner_text(), "name not escaped"
                assert save.is_visible() and save.is_enabled()
                assert status.inner_text() == f"1 of {len(CALENDARS)} selected."

                # Zero selected: save is blocked in the UI.
                boxes.first.uncheck()
                assert save.is_disabled() and status.inner_text() == "Choose at least one calendar."
                boxes.first.check()

                # Five is the limit: the sixth box is disabled, and re-enabled when one is cleared.
                for i in range(1, 5):
                    boxes.nth(i).check()
                assert checked.count() == 5
                assert boxes.nth(5).is_disabled()
                assert "maximum reached" in status.inner_text()
                boxes.nth(4).uncheck()
                assert boxes.nth(5).is_enabled()
                boxes.nth(4).check()

                # Keyboard can toggle a box.
                boxes.nth(4).focus()
                page.keyboard.press("Space")
                assert not boxes.nth(4).is_checked()
                page.keyboard.press("Space")
                assert boxes.nth(4).is_checked()

                save.click()
                status.filter(has_text="Selection saved").wait_for()
                assert saves == [[c["id"] for c in CALENDARS[:5]]], saves

                # Re-discovery reflects the saved selection, not the primary default.
                section.locator("[data-calendar-discover]").click()
                page.wait_for_function("document.querySelectorAll('.connection-calendar-selection [data-calendar-list] input:checked').length === 5")
                assert boxes.nth(5).is_disabled()

                # Incomplete discovery cannot be saved.
                fixture["partial"] = True
                section.locator("[data-calendar-discover]").click()
                save.wait_for(state="hidden")
                assert "cannot be saved" in status.inner_text()
                boxes.nth(0).uncheck()
                assert "cannot be saved" in status.inner_text()

                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), f"overflow at {width}px"
                section.screenshot(path=str(Path(tempfile.gettempdir()) / f"jarvis-calendar-picker-{width}.png"))
                assert saves == [[c["id"] for c in CALENDARS[:5]]], saves
                page.close()
            assert not other_writes, other_writes
            assert not errors, errors
            browser.close()
            print("PASS 1440px + 390px: primary default, discovery failure, escaped names, 1–5 limit, keyboard toggle, "
                  "save payload, saved selection reloads, partial discovery blocks save. No other writes or browser errors.")
    finally:
        server.shutdown()


if __name__ == "__main__":
    run()
