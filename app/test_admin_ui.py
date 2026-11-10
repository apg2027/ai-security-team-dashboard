"""Admin view in a real page: switching a section off removes it from the menus and closes its links.

Run: python3 app/test_admin_ui.py (requires Playwright Chromium). Runs the real request handler on a
temporary data folder. Every other API call is refused, so nothing reads or changes real workspace data.
"""
import os
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from playwright.sync_api import sync_playwright

import server

SCREENSHOT = os.environ.get("ADMIN_UI_SCREENSHOT")
TOOLS = ("agent-setup", "jobsmgr", "spatial", "terminal")
ALL_TOOLS = ["Agent setup", "Jobs Manager", "Spatial mode", "Terminal"]
WITHOUT_JOBS = ["Agent setup", "Spatial mode", "Terminal"]


def visible(page, selector):
    return page.locator(selector).is_visible()


def tools_listed(page):
    """What the Tools menu shows when opened by hand, as the owner would see it."""
    page.locator("#nav-tools-toggle").click()
    page.locator("#nav-tools-menu").wait_for(state="visible")
    shown = [item.text_content().strip() for item in page.locator("#nav-tools-menu [data-nav]").all() if item.is_visible()]
    page.locator("#nav-tools-toggle").click()
    return shown


def open_admin(page):
    page.evaluate("location.hash = '#admin'")
    page.locator('[data-admin-section="jobsmgr"]').wait_for(state="attached")


def flip(page, section, expected_state):
    page.locator(f'label:has([data-admin-section="{section}"])').click()
    page.wait_for_function(
        "([s, on]) => { const i = document.querySelector(`[data-admin-section='${s}']`);"
        " return i && !i.disabled && i.checked === on; }", arg=[section, expected_state])


def main():
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as play, \
            mock.patch.object(server, "GATE_ON", False), \
            mock.patch.object(server, "DATA_DIR", Path(folder)):
        handler = type("H", (server.Handler,), {"log_message": lambda *a: None})
        http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{http.server_address[1]}"
        browser = play.chromium.launch()
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.route("**/api/**", lambda route: route.continue_() if "/api/admin/" in route.request.url else route.abort())
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            page.goto(base + "/#admin", wait_until="domcontentloaded")
            page.locator('[data-admin-section="jobsmgr"]').wait_for(state="attached")
            assert page.locator('[data-view="admin"]').is_visible(), "Admin view did not open"
            assert page.locator("[data-admin-section]").count() == 11
            shown = tools_listed(page)
            assert shown == ALL_TOOLS, f"Every tool should start visible, got {shown}"

            flip(page, "jobsmgr", False)
            assert tools_listed(page) == WITHOUT_JOBS, "Only Jobs Manager should leave the Tools menu"

            page.reload(wait_until="domcontentloaded")
            assert tools_listed(page) == WITHOUT_JOBS, "The choice did not survive a reload"

            page.evaluate("location.hash = '#jobsmgr'")
            page.wait_for_function("!document.querySelector('[data-view=\"jobsmgr\"]').offsetParent")
            assert page.locator('[data-view="home"]').evaluate("el => !el.hidden"), "A closed section's link should land on Home"
            assert page.evaluate("document.getElementById('jobsmgr-frame').src") == "", "Jobs Manager should not load"

            open_admin(page)
            for tool in TOOLS:
                if tool != "jobsmgr":
                    flip(page, tool, False)
            assert page.locator("#nav-tools-group").evaluate("el => el.hidden"), "Empty Tools menu should disappear"
            assert not visible(page, "#nav-tools-toggle")

            flip(page, "work", False)
            assert not visible(page, '#nav-tabs [data-nav="work"]'), "Top-level tabs should hide too"

            for tool in TOOLS:
                flip(page, tool, True)
            flip(page, "work", True)
            assert tools_listed(page) == ALL_TOOLS, "Every tool should return"
            assert not errors, f"Page errors: {errors}"
            page.screenshot(path=SCREENSHOT) if SCREENSHOT else None
            print("admin UI checks passed")
        finally:
            browser.close()
            http.shutdown()
            http.server_close()


if __name__ == "__main__":
    main()
