"""Open-in-app links: Home quick launch, link routing on Mac/iPhone/Android, fallback, Settings.

Run: python3 app/test_links_ui.py (requires Playwright Chromium). Mocked API; app launches and
new windows are recorded, never performed.
"""
import functools
import http.server
import json
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


IPHONE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
             "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
ANDROID_UA = ("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) "
              "Chrome/148.0.0.0 Mobile Safari/537.36")
MAIL_URL = "https://mail.google.com/mail/u/0/#inbox/18f0abc"
EVENT_URL = "https://www.google.com/calendar/event?eid=abc123"

RECORDER = """
window.__launches = []; window.__opened = [];
const install = () => {
  if (!window.ScylaxLinks) return setTimeout(install, 5);
  ScylaxLinks.FALLBACK_MS = 150;
  ScylaxLinks.navigate = url => window.__launches.push(url);
  ScylaxLinks.openWeb = url => { window.__opened.push(url); return window.__blockPopups ? null : {}; };
};
install();
window.EventSource = class { constructor() { setTimeout(() => this.onopen?.(), 10); } close() {} };
"""


def run():
    now = datetime.now(timezone.utc)
    state = {
        "crew": [], "gateway": {"state": "running"}, "alerts": [],
        "capabilities": {
            "mail": {"connected": True, "count": 7, "items": [
                {"subject": "Project update", "from": "Alex", "snippet": "Ready", "url": MAIL_URL}]},
            "calendar": {"connected": True, "count": 1, "today": 2, "timezone": "Europe/London", "items": [
                {"id": "r", "summary": "Review", "start": (now + timedelta(hours=1)).isoformat(),
                 "end": (now + timedelta(hours=2)).isoformat(), "event_url": EVENT_URL}]},
        },
    }
    document = {"title": "Links brief", "file": "links.md", "status": "Saved", "modified": now.isoformat(), "words": 9, "bytes": 99}
    doc_text = ("# Links brief\nSee [the spec](https://www.notion.so/team/Spec-0123456789abcdef0123456789abcdef), "
        "[my note](obsidian://open?vault=Brain&file=Plans%2FQ4.md), "
        "[bad](obsidian://new?vault=Brain&content=x) and [fake](https://mail.google.com.evil.test/x).")
    handler = functools.partial(QuietHandler, directory=str(Path(__file__).parent))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    errors, writes = [], []

    def api(route):
        path = route.request.url.split("/api/", 1)[1].split("?", 1)[0]
        if path == 'connections/read-action' and route.request.method == 'POST':
            assert route.request.post_data_json == {'provider':'microsoft_security','slug':'MICROSOFT_SECURITY_LIST_INCIDENTS','arguments':{'top':5,'include_alerts':False}}
            return route.fulfill(status=403,json={'error':'Defender is unavailable: no active licence.'})
        if route.request.method != "GET":
            writes.append(path)
            return route.fulfill(status=403, json={"error": "Writes forbidden in test"})
        responses = {"state": state, "work": {"tasks": []},
                     "chat/history": {"messages": []},
                     "content": {"total": 1, "shelves": [{"agent": "research", "docs": [document]}]},
                     "content/read": {**document, "agent": "research", "text": doc_text}, "voice/config": {"auto_greet": False, "scenario": 1, "cast": {}},
                     "motion": {"all": True}, "cron": {"jobs": []}, "owner": {"name": "Owner"}}
        route.fulfill(json=responses.get(path, {"ok": True}))

    def open_page(browser, **context):
        ctx = browser.new_context(reduced_motion="reduce", **context)
        page = ctx.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.add_init_script(RECORDER)
        page.route("**/api/**", api)
        page.route("**/events", lambda r: r.fulfill(content_type="text/event-stream", body=f"data: {json.dumps(state)}\n\n"))
        # Ordinary (unintercepted) links open real popups; keep them off the network.
        ctx.route(lambda url: not url.startswith(base), lambda r: r.fulfill(body="external"))
        page.goto(base, wait_until="domcontentloaded")
        page.keyboard.press("Escape")
        page.wait_for_function("window.ScylaxLinks && ScylaxLinks.navigate.toString().includes('__launches')")
        page.evaluate("showView('home')")
        page.locator(".home-launch").wait_for()
        return ctx, page

    def reset(page):
        page.evaluate("window.__launches = []; window.__opened = []; window.__blockPopups = false")

    def launches(page):
        return page.evaluate("window.__launches")

    def opened(page):
        return page.evaluate("window.__opened")

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()

            # ---------- Mac ----------
            ctx, page = open_page(browser, viewport={"width": 1440, "height": 1000})
            rules = page.evaluate("""() => ({
              gmail: ScylaxLinks.classify('https://mail.google.com/mail/u/0/#inbox'),
              cal: ScylaxLinks.classify('https://www.google.com/calendar/event?eid=x'),
              cal2: ScylaxLinks.classify('https://calendar.google.com/calendar/r'),
              notion: ScylaxLinks.classify('https://www.notion.so/p-1'),
              telegram: ScylaxLinks.classify('https://t.me/scylax_bot'),
              slackGone: ScylaxLinks.classify('https://acme.slack.com/archives/C1'),
              obs: ScylaxLinks.classify('obsidian://open?vault=a&file=b'),
              obsNew: ScylaxLinks.classify('obsidian://new?vault=a'),
              fake: ScylaxLinks.classify('https://mail.google.com.evil.test/'),
              plainGoogle: ScylaxLinks.classify('https://www.google.com/search?q=x'),
              http: ScylaxLinks.classify('http://mail.google.com/'),
              tgChat: ScylaxLinks.appTarget('telegram', 'https://t.me/scylax_bot', 'desktop'),
              tgPost: ScylaxLinks.appTarget('telegram', 'https://t.me/somechannel/42', 'ios'),
              notionApp: ScylaxLinks.appTarget('notion', 'https://www.notion.so/team/Spec-1', 'desktop'),
              macGmail: ScylaxLinks.appTarget('gmail', 'https://mail.google.com/', 'desktop'),
            })""")
            assert rules["gmail"] == "gmail" and rules["cal"] == "calendar" and rules["cal2"] == "calendar", rules
            assert rules["notion"] == "notion" and rules["telegram"] == "telegram" and rules["slackGone"] is None and rules["obs"] == "obsidian", rules
            assert rules["obsNew"] is None and rules["fake"] is None and rules["plainGoogle"] is None and rules["http"] is None, rules
            assert rules["tgChat"] == {"url": "tg://resolve?domain=scylax_bot", "exact": True}, rules
            assert rules["tgPost"] == {"url": "tg://resolve?domain=somechannel&post=42", "exact": True}, rules
            assert rules["notionApp"]["url"] == "notion://www.notion.so/team/Spec-1", rules
            assert rules["macGmail"] is None, rules

            # Six tiles, badges from live counts, accessible preview controls.
            tiles = page.locator(".home-launch-item")
            assert tiles.count() == 6
            assert [tiles.nth(i).get_attribute("data-launch") for i in range(6)] == ["gmail", "kanban", "tools", "azuresecurity", "comms", "github"]
            assert [tiles.nth(i).locator(".home-launch-name").text_content() for i in range(6)] == [
                "Security Team Inbox", "Kanban Board", "Security Tools", "Azure Security Monitoring", "Channels", "GitHub"]
            assert tiles.nth(5).get_attribute("data-home-chip") == "github" and tiles.nth(5).get_attribute("href") is None
            page.wait_for_function("document.getElementById('home-launch-mail').textContent === '7'")
            assert page.locator('[data-launch="gmail"]').get_attribute("aria-label") == "Security Team Inbox, 7 unread"
            assert page.locator("#home-launch-kanban").is_hidden(), "no open tasks, so no Kanban badge"
            assert page.locator('[data-launch="azuresecurity"]').get_attribute("data-home-chip") == "security"

            # Kanban Board is an in-app page, not a link: it opens the Work view.
            assert tiles.nth(1).evaluate("el => el.tagName") == "BUTTON"
            tiles.nth(1).click()
            page.wait_for_function("!document.querySelector('[data-view=\"work\"]').hidden")
            page.evaluate("showView('home')")

            # Dropdowns: Security Tools -> DevSecOps Tools, Comms Channels -> Telegram, Discord, Teams, Slack.
            menus = {
                "tools": ("DevSecOps Tools", [("wiz", "Wiz", "https://app.wiz.io/"), ("veracode", "Veracode", "https://web.analysiscenter.veracode.com/")]),
                "comms": ("Open a channel", [("telegram", "Telegram", "https://web.telegram.org/a/"), ("discord", "Discord", "https://discord.com/app"),
                                             ("teams", "Teams", "https://teams.microsoft.com/"), ("slack", "Slack", "https://app.slack.com/")]),
            }
            for key, (title, entries) in menus.items():
                group = page.locator(f'[data-launch-group="{key}"]')
                trigger, menu = group.locator(".home-launch-trigger"), group.locator(".home-launch-menu")
                assert menu.is_hidden() and trigger.get_attribute("aria-expanded") == "false"
                trigger.click()
                assert menu.is_visible() and trigger.get_attribute("aria-expanded") == "true"
                assert menu.locator(".home-launch-menu-title").text_content() == title   # text_content: CSS upper-cases what is shown
                items = menu.locator('[role="menuitem"]')
                assert [(items.nth(i).get_attribute("data-launch"), items.nth(i).locator("span").first.text_content(), items.nth(i).get_attribute("href")) for i in range(items.count())] == entries
                assert all(items.nth(i).get_attribute("target") == "_blank" and "noopener" in items.nth(i).get_attribute("rel") for i in range(items.count()))
                box, vw = menu.bounding_box(), page.evaluate("innerWidth")
                assert box["x"] >= 0 and box["x"] + box["width"] <= vw, (key, box)
                # The open menu is on top: its first item is what a click at its centre would hit.
                first = items.nth(0).bounding_box()
                assert page.evaluate("([x, y]) => !!document.elementFromPoint(x, y).closest('.home-launch-menu')", [first["x"] + first["width"] / 2, first["y"] + first["height"] / 2]), key
                # Escape closes it and returns focus to the tile; a click elsewhere closes it too.
                page.keyboard.press("Escape")
                assert menu.is_hidden() and page.evaluate("document.activeElement.dataset.launch") == key
                trigger.click(); assert menu.is_visible()
                page.mouse.click(2, 300)
                assert menu.is_hidden()
            # Only one menu is open at a time, and the arrow keys walk the items.
            page.locator('[data-launch-group="tools"] .home-launch-trigger').click()
            page.locator('[data-launch-group="comms"] .home-launch-trigger').dispatch_event("click")
            assert page.locator('[data-launch-group="tools"] .home-launch-menu').is_hidden()
            assert page.locator('[data-launch-group="comms"] .home-launch-menu').is_visible()
            page.locator('[data-launch-group="comms"] .home-launch-trigger').focus()
            page.keyboard.press("ArrowDown")
            assert page.evaluate("document.activeElement.dataset.launch") == "telegram"
            page.keyboard.press("ArrowDown"); assert page.evaluate("document.activeElement.dataset.launch") == "discord"
            page.keyboard.press("ArrowUp"); page.keyboard.press("ArrowUp"); assert page.evaluate("document.activeElement.dataset.launch") == "slack"
            page.keyboard.press("Escape")

            # Inbox opens actual email metadata in the dashboard without opening another page.
            reset(page)
            page.locator('[data-launch="gmail"]').click()
            detail = page.locator('#chip-detail')
            assert detail.is_visible() and detail.locator('.cd-what').text_content() == 'Project update'
            assert 'Alex' in detail.inner_text() and 'Ready' in detail.inner_text()
            assert len(ctx.pages) == 1 and launches(page) == [] and opened(page) == []
            assert page.locator('[data-launch="gmail"]').get_attribute('aria-expanded') == 'true'
            page.keyboard.press('Escape')
            assert detail.is_hidden() and page.evaluate('document.activeElement.dataset.launch') == 'gmail'
            page.locator('[data-launch="gmail"]').click()
            page.locator('[data-launch="github"]').click()
            assert detail.is_visible() and 'Builds' in detail.locator('.cd-title').inner_text()
            assert page.locator('[data-launch="gmail"]').get_attribute('aria-expanded') == 'false'
            page.locator('[data-launch="github"]').click()
            assert detail.is_hidden()
            page.locator('[data-launch="azuresecurity"]').click()
            detail.get_by_text('Defender is unavailable: no active licence.').wait_for()
            assert len(ctx.pages) == 1 and launches(page) == []
            page.keyboard.press('Escape')
            page.locator('[data-launch="gmail"]').click()
            with ctx.expect_page() as popup:
                detail.locator('.home-preview-link').click()
            assert popup.value.url.startswith("https://mail.google.com/"), popup.value.url
            popup.value.close()
            page.keyboard.press('Escape')

            # The same dropdown fits narrow windows and the animated layout.
            for immersive in (False, True):
                page.evaluate("value => { document.documentElement.classList.toggle('immersive',value); document.dispatchEvent(new Event('scylax:theme')); }", immersive)
                for width in (320, 768, 1024, 1440):
                    page.set_viewport_size({'width':width,'height':1000})
                    page.locator('[data-launch="gmail"]').click()
                    box = detail.bounding_box()
                    assert box['x'] >= -1 and box['x'] + box['width'] <= width + 1, (width,immersive,box)
                    assert box['y'] >= -1 and box['y'] + box['height'] <= 1001, (width,immersive,box)
                    if width == 1440 and not immersive:
                        page.screenshot(path='/private/tmp/mpa-inbox-dropdown-desktop.png')
                    if width == 320 and immersive:
                        page.screenshot(path='/private/tmp/mpa-inbox-dropdown-narrow.png')
                    page.keyboard.press('Escape')
            page.evaluate("document.documentElement.classList.remove('immersive'); document.dispatchEvent(new Event('scylax:theme'))")

            # Wiz is a plain web link (no app deep link), so it opens in the browser only.
            reset(page)
            assert page.evaluate("ScylaxLinks.classify('https://app.wiz.io/')") is None
            for host in ("discord.com", "teams.microsoft.com", "app.slack.com", "portal.azure.com"):
                assert page.evaluate(f"ScylaxLinks.classify('https://{host}/')") is None, host

            # Telegram, from the Comms Channels menu, is a launch tile: Mac app first, web when the app is absent.
            reset(page)
            page.locator('[data-launch-group="comms"] .home-launch-trigger').click()
            page.locator('[data-launch="telegram"]').click()
            assert launches(page) == ["tg://"]
            page.wait_for_function("window.__opened.length === 1")
            assert opened(page) == ["https://web.telegram.org/a/"]
            assert page.locator('[data-launch-group="comms"] .home-launch-menu').is_hidden(), "choosing a link closes the menu"

            # Cmd/Ctrl-click is never intercepted.
            reset(page)
            page.evaluate("""() => { window.__prevented = null;
              document.addEventListener('click', e => { window.__prevented = e.defaultPrevented; e.preventDefault(); }, {once: true}); }""")
            page.locator('[data-launch-group="tools"] .home-launch-trigger').click()
            page.locator('[data-launch="wiz"]').click(modifiers=["Meta"])
            assert launches(page) == []

            # Library document: Notion page and Obsidian note open in apps; obsidian://new is not a link;
            # a lookalike domain stays an ordinary link.
            # Saved documents are on Home's Workstreams sub-page.
            page.evaluate("ScylaxSubnav.pick('home', 'workstreams')")
            page.locator("[data-home-doc='links.md']").click()
            bubble = page.locator("[data-view=library] a[href^='https://www.notion.so/team/Spec']").first
            bubble.wait_for()
            assert page.locator("a[href^='obsidian://new']").count() == 0
            reset(page)
            bubble.click()
            assert launches(page) == ["notion://www.notion.so/team/Spec-0123456789abcdef0123456789abcdef"]
            reset(page)
            page.locator("[data-view=library] a[href^='obsidian://open']").first.click()
            assert launches(page) == ["obsidian://open?vault=Brain&file=Plans%2FQ4.md"]
            reset(page)
            with ctx.expect_page() as popup:
                page.locator("[data-view=library] a[href*='mail.google.com.evil.test']").first.click()
            popup.value.close()
            assert launches(page) == []

            # Settings > Open links: five services, per-device scope, impossible options disabled.
            page.evaluate("showView('settings')")
            page.locator('.set-rail-item[data-set="links"]').evaluate('el => el.click()')
            rows = page.locator("#set-links [data-link-service]")
            assert rows.count() == 5
            gmail_row = page.locator('#set-links [data-link-service="gmail"]')
            assert gmail_row.locator('[data-link-mode="app"]').is_disabled()
            assert "Install page as app" in gmail_row.inner_text()
            assert page.locator('#set-links [data-link-service="obsidian"] [data-link-mode="browser"]').is_disabled()
            page.locator('#set-links [data-link-service="notion"] [data-link-mode="browser"]').click()
            assert page.locator('#set-links [data-link-service="notion"] [data-link-mode="browser"]').get_attribute("aria-checked") == "true"
            assert page.evaluate("JSON.parse(localStorage.getItem('scylax.links.v1')).notion") == "browser"
            page.evaluate("showView('home')")
            reset(page)
            # The Home tile for Notion is gone, so add an ordinary Notion link to the page for this check.
            page.evaluate("""() => { const a = document.createElement('a');
              a.id = 'test-notion-link'; a.href = 'https://www.notion.so/'; a.target = '_blank';
              a.rel = 'noopener noreferrer'; a.setAttribute('data-link-tile', ''); a.textContent = 'Notion page';
              document.querySelector('[data-view="home"]').appendChild(a); }""")
            with ctx.expect_page() as popup:
                page.locator('#test-notion-link').click()
            popup.value.close()
            assert launches(page) == [], "browser preference ignored"
            page.reload(wait_until="domcontentloaded")
            page.wait_for_function("window.ScylaxLinks")
            assert page.evaluate("ScylaxLinks.mode('notion')") == "browser", "preference not kept after reload"
            ctx.close()

            # ---------- iPhone ----------
            ctx, page = open_page(browser, viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA,
                                  has_touch=True, is_mobile=True, device_scale_factor=3)
            assert page.evaluate("ScylaxLinks.platform()") == "ios"
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "launch row overflows on phone"
            boxes = [page.locator(".home-launch-item").nth(i).bounding_box() for i in range(6)]
            assert all(b["height"] >= 44 and b["x"] >= 0 and b["x"] + b["width"] <= 391 for b in boxes), boxes
            assert len({round(b["y"]) for b in boxes}) == 2 and [round(b["y"]) for b in boxes[:3]] == [round(boxes[0]["y"])] * 3, "tiles sit in two rows of three"
            page.screenshot(path='/private/tmp/mpa-links-iphone.png')
            reset(page)
            page.locator('[data-launch="gmail"]').tap()
            assert page.locator('#chip-detail').is_visible()
            assert 'Project update' in page.locator('#chip-detail').inner_text()
            assert launches(page) == [] and opened(page) == []
            box = page.locator('#chip-detail').bounding_box()
            assert box['x'] >= 0 and box['x'] + box['width'] <= 391 and box['y'] >= 0, box
            page.locator('#chip-detail [data-chip-close]').tap()
            reset(page)
            # Google Calendar is no longer a Home tile, but its launch rule still serves Calendar links elsewhere.
            page.evaluate("ScylaxLinks.open(ScylaxLinks.decide('https://calendar.google.com/calendar/u/0/r', {tile: true}))")
            page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")   # hidden=false: still in front
            assert launches(page) == ["googlecalendar://"]
            # A specific email: auto keeps it in the browser (the app cannot jump to that message) ...
            decision = page.evaluate(f"ScylaxLinks.decide({json.dumps(MAIL_URL)})")
            assert decision["kind"] == "web", decision
            # ... unless Gmail is set to always use the app.
            page.evaluate("ScylaxLinks.setMode('gmail', 'app')")
            decision = page.evaluate(f"ScylaxLinks.decide({json.dumps(MAIL_URL)})")
            assert decision == {"service": "gmail", "kind": "app", "web": MAIL_URL, "app": "googlegmail://", "selfFallback": False}, decision
            page.evaluate("showView('settings')")
            page.locator('.set-rail-item[data-set="links"]').evaluate('el => el.click()')
            assert page.locator('#set-links [data-link-service="gmail"] [data-link-mode="app"]').is_enabled()
            assert page.locator('#set-links [data-link-service="gmail"] [data-link-mode="app"]').get_attribute("aria-checked") == "true"
            ctx.close()

            # ---------- Android ----------
            ctx, page = open_page(browser, viewport={"width": 412, "height": 915}, user_agent=ANDROID_UA,
                                  has_touch=True, is_mobile=True)
            assert page.evaluate("ScylaxLinks.platform()") == "android"
            reset(page)
            page.evaluate("ScylaxLinks.open(ScylaxLinks.decide('https://calendar.google.com/calendar/u/0/r', {tile: true}))")
            page.wait_for_timeout(400)
            [intent] = launches(page)
            assert intent.startswith("intent://#Intent;package=com.google.android.calendar;S.browser_fallback_url="), intent
            assert opened(page) == [], "Android handles its own fallback"
            ctx.close()

            browser.close()
        assert not writes, writes
        assert not errors, errors
        print("PASS: link rules (exact hosts, obsidian open-only), six Home tiles with badges, Mac web/app/fallback/"
              "blur/blocked-popup notice, modifier-click, Library document links, Settings per-device preference kept after reload, "
              "iPhone inline inbox/Calendar app launch + phone layout, Kanban tile, both dropdowns (contents, stacking, Escape, arrows), Android intent fallback. No writes or page errors.")
    finally:
        server.shutdown()


if __name__ == "__main__":
    run()
