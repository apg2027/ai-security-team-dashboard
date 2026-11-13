"""Home browser regression: real page/assets, simulated API boundaries, no agent calls.

Run: python3 app/test_home_ui.py (requires Playwright Chromium).
"""
import functools
import http.server
import json
import tempfile
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


class QuietServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128


def run():
    now = datetime.now(timezone.utc)
    tasks = [
        {"id": "priority-1", "title": "Prepare the client proposal", "status": "running", "assignee": "dev", "body": "Full brief for the client proposal.", "priority": "high"},
        {"id": "review-1", "title": "Review the supplier shortlist", "status": "review", "assignee": "research", "body": "Review the verified supplier shortlist."},
        {"id": "blocked-1", "title": "Confirm the launch date", "status": "blocked", "assignee": "default"},
        {"id": "done-1", "title": "Competitor research delivered", "status": "done", "assignee": "research", "updated_at": now.isoformat()},
    ]
    # Anchor meetings to a fixed hour so both stay on one Europe/London day whenever the
    # test runs; offsets from `now` crossed midnight when run after 22:00.
    meeting_day = (now + timedelta(days=4)).replace(hour=10, minute=0, second=0, microsecond=0)
    document = {"title": "Your weekly brief", "file": "weekly.md", "status": "Saved", "modified": now.isoformat(), "words": 42, "bytes": 256}
    state = {
        "crew": [{"key": key, "name": name, "role": "Specialist", "state": "idle", "share": 25, "reachable": True} for key, name in [("default", "Scylax"), ("dev", "DEV"), ("research", "RESEARCH"), ("assistant", "ASSISTANT")]],
        "gateway": {"state": "running"},
        "capabilities": {
            "mail": {"connected": True, "count": 7, "items": [{"subject": "Project update", "from": "Alex", "snippet": "Ready for review", "url": "https://mail.google.com/mail/u/0/#inbox"}]},
            "calendar": {"connected": True, "count": 2, "timezone": "Europe/London", "items": [
                {"id": "review", "summary": "Product review", "start": meeting_day.isoformat(), "end": (meeting_day + timedelta(hours=1)).isoformat(), "location": "Conference room", "description": "Review roadmap details.", "event_url": "javascript:alert(1)"},
                {"id": "review-2", "summary": "Product review", "start": (meeting_day + timedelta(hours=2)).isoformat(), "end": (meeting_day + timedelta(hours=3)).isoformat(), "join_url": "https://meet.google.com/abc"}]},
        },
        "alerts": [{"level": "info", "text": "Technical telemetry note"}],
        "github": {
            "connected": True, "configured": True, "stale": False, "age_min": 3, "error": "", "login": "owner",
            "failures": 2, "failing_repos": ["AISWFACTORY/jarvis-source"], "missing": ["AISWFACTORY/private-thing"],
            "review_count": 1, "issue_count": 2, "notification_count": 1,
            "reviews": [{"repo": "AISWFACTORY/jarvis-source", "number": 21, "title": "Tidy the voice loop", "url": "https://github.com/AISWFACTORY/jarvis-source/pull/21", "author": "teammate", "agent": "", "created_at": now.isoformat()}],
            "prs": [{"repo": "AISWFACTORY/jarvis-source", "number": 18, "title": "Splash redesign", "url": "https://github.com/AISWFACTORY/jarvis-source/pull/18", "author": "owner", "agent": "Dev", "branch": "dev/splash", "checks": "failing", "review": "", "conflicts": False, "draft": False, "updated_at": now.isoformat()}],
            "repos": [{"repo": "AISWFACTORY/jarvis-source", "url": "https://github.com/AISWFACTORY/jarvis-source", "branch": "main", "state": "failing", "runs": [{"workflow": "CI", "status": "failing", "url": "https://github.com/AISWFACTORY/jarvis-source/actions/runs/1", "at": now.isoformat()}], "link": "https://github.com/AISWFACTORY/jarvis-source/actions/runs/1", "at": now.isoformat()},
                      {"repo": "owner/site", "url": "https://github.com/owner/site", "branch": "main", "state": "passing", "runs": [{"workflow": "Deploy", "status": "passing", "url": "https://github.com/owner/site/actions/runs/2", "at": now.isoformat()}], "link": "https://github.com/owner/site/actions/runs/2", "at": now.isoformat()}],
            "notifications": [{"repo": "AISWFACTORY/jarvis-source", "title": "CI workflow run failed for main branch", "reason": "ci_activity", "kind": "CheckSuite", "failed": True, "url": "https://github.com/AISWFACTORY/jarvis-source/actions", "at": now.isoformat()}],
        },
    }
    # One PR appears in review, PR and notification lists; all share its local dismissal.
    state["github"]["prs"].append({**state["github"]["reviews"][0], "checks": "passing", "updated_at": now.isoformat()})
    state["github"]["notifications"][0]["id"] = "notification-1"
    state["github"]["notifications"].append({
        "id": "notification-pr", "repo": "AISWFACTORY/jarvis-source", "kind": "PullRequest",
        "title": "Review mentioned", "url": state["github"]["reviews"][0]["url"], "at": now.isoformat(),
    })
    state["github"]["notification_count"] = 2
    fixture = {"mode": "populated"}
    mutations = []
    github_requests = []
    handler = functools.partial(QuietHandler, directory=str(Path(__file__).parent))
    server = QuietServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def api(route):
        path = route.request.url.split("/api/", 1)[1].split("?", 1)[0]
        if path == "comms/refresh" and route.request.method == "POST":
            mutations.append(path)
            route.fulfill(status=202, json={"ok": True, "state": "running"})
            return
        if route.request.method != "GET":
            mutations.append(path)
            route.fulfill(status=403, json={"error": "Writes forbidden in this test"})
            return
        if path in ("work", "content") and fixture["mode"] == "error":
            route.fulfill(status=503, json={"error": "Source unavailable"})
            return
        responses = {
            "state": state,
            "work": {"tasks": tasks if fixture["mode"] != "empty" else []},
            "content": {"total": 1 if fixture["mode"] != "empty" else 0, "shelves": [{"agent": "research", "docs": [document] if fixture["mode"] != "empty" else []}]},
            "content/read": {**document, "agent": "research", "text": "# Your weekly brief\nA verified research result."},
            "chat/history": {"messages": []},
            "voice/config": {"auto_greet": False, "scenario": 1, "cast": {}},
            "motion": {"all": True}, "cron": {"jobs": []}, "owner": {"name": "Mubz"},
        }
        route.fulfill(json=responses.get(path, {"ok": True}))

    try:
        with tempfile.TemporaryDirectory(prefix="jarvis-home-ui-") as screenshots, sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 1440, "height": 1050}, reduced_motion="reduce")
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.add_init_script("window.EventSource = class { constructor() { setTimeout(() => this.onopen?.(), 10); } addEventListener() {} close() {} };")
            page.route("**/api/**", api)
            def forbid_github(route):
                github_requests.append((route.request.method, route.request.url))
                route.abort()
            page.route("https://github.com/**", forbid_github)
            page.route("https://api.github.com/**", forbid_github)
            page.route("**/events", lambda route: route.fulfill(content_type="text/event-stream", body="data: " + json.dumps(state) + "\n\n"))
            page.goto(f"http://127.0.0.1:{server.server_port}", wait_until="networkidle")
            calendar_rules = page.evaluate("""() => {
              const cap = {timezone:'America/Los_Angeles', items:[
                {id:'overnight', start:'2026-11-07T07:30:00Z', end:'2026-11-07T09:30:00Z'},
                {id:'all-day', all_day:true, start:'2026-11-06', end:'2026-11-08'}]};
              const at = new Date('2026-11-07T08:00:00Z');
              const active = ScylaxCalendar.active(cap, at);
              return {count:active.length, states:active.map(e => e.state), days:active.map(e => e.group_ymd)};
            }""")
            assert calendar_rules == {'count': 2, 'states': ['in_progress', 'in_progress'], 'days': ['2026-11-07', '2026-11-07']}
            # UK clocks: back at 01:00Z on 25 Oct 2026, forward at 01:00Z on 28 Mar 2027.
            dst_rules = page.evaluate("""() => {
              const tz = 'Europe/London';
              const autumn = {timezone:tz, items:[
                {id:'bst-midnight', start:'2026-10-24T23:30:00Z', end:'2026-10-25T00:15:00Z'},
                {id:'after-change', start:'2026-10-25T23:30:00Z', end:'2026-10-26T00:30:00Z'}]};
              const before = ScylaxCalendar.active(autumn, new Date('2026-10-24T20:00:00Z'));
              const spring = {timezone:tz, items:[
                {id:'overnight', start:'2027-03-28T00:30:00+00:00', end:'2027-03-28T03:30:00+01:00'}]};
              const during = ScylaxCalendar.active(spring, new Date('2027-03-28T02:15:00Z'));
              // Expected London wall-clock times, formatted the way this browser formats times.
              const wall = hm => new Intl.DateTimeFormat([], {timeZone:'UTC', hour:'2-digit', minute:'2-digit'})
                .format(new Date(`2000-01-01T${hm}:00Z`));
              const span = (a, b) => `${wall(a)}–${wall(b)}`;
              return {
                expected: {times:[span('00:30','01:15'), span('23:30','00:30')], spring:span('00:30','03:30')},
                days: before.map(e => e.group_ymd),
                labels: before.map(e => ScylaxCalendar.dayLabel(e.group_ymd, tz, new Date('2026-10-24T20:00:00Z'))),
                times: before.map(e => ScylaxCalendar.timeLabel(e)),
                spring: during.map(e => [e.state, e.group_ymd, ScylaxCalendar.timeLabel(e)]),
                ended: ScylaxCalendar.active(spring, new Date('2027-03-28T02:30:00Z')).length,
              };
            }""")
            assert dst_rules["days"] == ["2026-10-25", "2026-10-25"], dst_rules
            assert dst_rules["labels"] == ["Tomorrow", "Tomorrow"], dst_rules
            assert dst_rules["times"] == dst_rules["expected"]["times"], dst_rules
            assert dst_rules["spring"] == [["in_progress", "2027-03-28", dst_rules["expected"]["spring"]]], dst_rules
            assert dst_rules["ended"] == 0, dst_rules
            page.keyboard.press("Escape")
            page.wait_for_function("document.querySelector('#home-updated').textContent.startsWith('Updated')")
            assert page.locator("#home-attention-count").inner_text() == "2"
            assert "Technical telemetry note" not in page.locator("#home-attention").inner_text()
            assert "7 unread emails" in page.locator("#home-brief").inner_text()
            assert "2 upcoming meetings in the next 7 days" in page.locator("#home-brief").inner_text()
            # Home is split into sub-pages: Overview first, with Today and Workstreams behind tabs.
            def tab(name):
                page.locator(f'[data-subnav="home"] [data-sub="{name}"]').click()
            assert page.locator('[data-subnav="home"] [data-sub="overview"]').get_attribute("aria-selected") == "true"
            assert page.locator(".home-attention").is_visible() and page.locator("#home-deck").is_hidden() and page.locator(".home-day").is_hidden()
            # Overview: one sentence of focus, a context line on the tiles, owners' faces and actions on
            # the rows, today at a glance under the queue, and the app links in the right-hand rail.
            assert page.locator("#home-focus").inner_text().startswith("2 things need you.")
            assert page.locator("#home-brief").is_hidden(), "the tiles carry the figures in the calm layout"
            assert page.locator("#home-kpi-work").inner_text().isdigit()
            assert page.locator('[data-kpi-sub="mail"]').inner_text().startswith("unread")
            assert page.locator("#home-attention .home-item-face").count() == 2
            assert page.locator("#home-attention [data-home-task='review-1'] .home-item-cta").inner_text() == "Review"
            assert page.locator(".home-attention > .home-glance").is_visible() and page.locator("#home-glance [data-home-task]").count() >= 1
            assert page.locator(".home-rail > .home-launch").is_visible() and page.locator(".home-rail > .home-shortcuts").is_visible()
            page.locator('[data-home-sub="today"]').click()
            assert page.locator('[data-subnav="home"] [data-sub="today"]').get_attribute("aria-selected") == "true"
            tab("overview")
            tab("today")
            assert page.locator(".home-day").is_visible() and page.locator(".home-attention").is_hidden()
            assert page.locator("#home-agenda .home-day-heading").count() == 1
            page.locator("#home-agenda [data-home-event]").first.click()
            assert page.locator("#home-event-dialog").is_visible()
            assert "Conference room" in page.locator("#home-event-dialog").inner_text()
            assert page.locator("#home-event-link").is_hidden()
            page.locator("#home-event-dialog .home-dialog-close").click()
            assert page.locator("#home-event-dialog").is_hidden()
            focused_event = "document.activeElement?.dataset?.homeEvent || null"
            first_uid = page.locator("#home-agenda [data-home-event]").first.get_attribute("data-home-event")
            assert page.evaluate(focused_event) == first_uid, "focus did not return after Close"
            # Keyboard only: open the second event with Enter, close with Escape.
            second = page.locator("#home-agenda [data-home-event]").nth(1)
            second_uid = second.get_attribute("data-home-event")
            second.focus()
            page.keyboard.press("Enter")
            assert page.locator("#home-event-dialog").is_visible()
            assert page.locator("#home-event-join").get_attribute("href") == "https://meet.google.com/abc"
            assert "Conference room" not in page.locator("#home-event-dialog").inner_text()
            page.keyboard.press("Escape")
            assert page.locator("#home-event-dialog").is_hidden()
            assert page.evaluate(focused_event) == second_uid, "focus did not return after Escape"
            # Focus must also come back if Home re-rendered while the dialog was open.
            second.click()
            page.evaluate("document.getElementById('home-agenda').innerHTML = document.getElementById('home-agenda').innerHTML")
            page.locator("#home-event-dialog .home-dialog-close").click()
            page.wait_for_function(f"({focused_event}) === {json.dumps(second_uid)}", timeout=2000)
            assert page.locator("#home-priorities [data-home-task='priority-1']").count() == 1
            # GitHub: reviews, agent PRs, failing Actions, notifications, missing-repo help, Builds chip.
            tab("workstreams")
            assert page.locator("#home-deck").is_visible() and page.locator(".home-day").is_hidden()
            gh = page.locator("#home-github")
            for text in ("2 failing builds", "Tidy the voice loop", "Splash redesign", "by Dev", "CI failed",
                         "Build failed", "private-thing", "2 issues assigned to you"):
                assert text in gh.inner_text(), (text, gh.inner_text())
            assert gh.locator("a[href='https://github.com/AISWFACTORY/jarvis-source/actions/runs/1']").count() == 1
            assert gh.locator("a[href^='javascript:']").count() == 0
            assert gh.locator("a").evaluate_all("links => links.every(a => a.target === '_blank' && a.rel.includes('noopener'))")
            assert "2 failing builds on GitHub" in page.locator("#home-brief").inner_text()
            tab("overview")
            builds = page.locator('[data-cap="github"]')
            assert builds.inner_text() == "2"
            assert "failing" in builds.locator("xpath=..").get_attribute("class")
            builds.locator("xpath=..").click()
            assert page.locator("#chip-detail").is_visible()
            assert "aiswfactory/jarvis-source #18 · by dev" in page.locator("#chip-detail").inner_text().lower()
            assert "CI failing" in page.locator("#chip-detail").inner_text()
            builds.locator("xpath=..").click()
            for width in (1440, 1024, 768, 320):
                page.set_viewport_size({"width": width, "height": 1050})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"Overflow at {width}px"
                for name, selectors in (("today", (".home-day",)), ("workstreams", (".home-results", "#home-github")),
                                        ("overview", (".home-attention", "[data-view=home] .chips"))):
                    tab(name)
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"Overflow at {width}px on {name}"
                    for selector in selectors:
                        box = page.locator(selector).bounding_box()
                        assert box and box["x"] >= 0 and box["x"] + box["width"] <= width + 1, (selector, width, box)
                page.screenshot(path=str(Path(screenshots) / f"jarvis-home-{width}.png"), full_page=True, animations="disabled")

            page.set_viewport_size({"width": 1440, "height": 1050})
            tab("workstreams")
            # Close controls are siblings of links; the existing status X is never a dismiss control.
            rows = gh.locator(".home-gh-row")
            assert rows.count() == 7
            assert gh.locator("a button, button a").count() == 0
            assert rows.locator("button.home-gh-dismiss").count() == rows.count()
            assert rows.locator(".home-gh-dismiss").evaluate_all("buttons => buttons.every(b => b.textContent === '×' && b.title.includes('locally from this view') && b.getAttribute('aria-label').includes('locally from this view'))")
            assert gh.locator('[data-gh-state="failing"] .home-gh-state').first.inner_text() == "✗"
            summary = gh.locator(".home-gh-summary").inner_text()
            assert "2 open PRs" in summary and "2 notifications" in summary
            original_url = page.url
            pr_url = "https://github.com/AISWFACTORY/jarvis-source/pull/21"
            assert gh.locator(f'a[href="{pr_url}"]').count() == 3
            gh.get_by_role("button", name="Dismiss Tidy the voice loop locally from this view", exact=True).first.click()
            assert gh.locator(f'a[href="{pr_url}"]').count() == 0
            assert gh.locator('a[href="https://github.com/AISWFACTORY/jarvis-source/pull/18"]').count() == 1
            gh.locator('.home-gh-row:has(a[href="https://github.com/AISWFACTORY/jarvis-source/actions/runs/1"]) button').click()
            assert gh.locator('a[href="https://github.com/AISWFACTORY/jarvis-source/actions/runs/1"]').count() == 0
            assert gh.locator('a[href="https://github.com/owner/site/actions/runs/2"]').count() == 1
            gh.get_by_role("button", name="Dismiss CI workflow run failed for main branch locally from this view", exact=True).click()
            assert gh.locator(".home-item-title", has_text="CI workflow run failed").count() == 0
            assert page.url == original_url and len(page.context.pages) == 1
            assert gh.locator(".home-gh-summary").inner_text() == summary
            assert page.evaluate("JSON.parse(localStorage.getItem('jarvis.home.github.dismissed.v1')).length") == 3
            assert not github_requests and not mutations
            page.reload(wait_until="networkidle")
            gh = page.locator("#home-github")
            page.wait_for_function("document.querySelector('#home-github .home-gh-summary') !== null")
            assert gh.locator(f'a[href="{pr_url}"]').count() == 0
            assert gh.locator('a[href="https://github.com/AISWFACTORY/jarvis-source/actions/runs/1"]').count() == 0
            assert gh.locator(".home-item-title", has_text="CI workflow run failed").count() == 0
            assert gh.locator(".home-gh-summary").inner_text() == summary
            # A new run and a newer notification in the same thread must remain visible.
            new_run = "https://github.com/AISWFACTORY/jarvis-source/actions/runs/3"
            state["github"]["repos"][0]["link"] = new_run
            state["github"]["repos"][0]["runs"][0]["url"] = new_run
            state["github"]["notifications"][0]["at"] = (now + timedelta(minutes=1)).isoformat()
            page.evaluate("state => applyState(state)", state)
            assert gh.locator(f'a[href="{new_run}"]').count() == 1
            assert gh.locator(".home-item-title", has_text="CI workflow run failed").count() == 1
            assert gh.locator(f'a[href="{pr_url}"]').count() == 0
            assert not github_requests and page.url == original_url and len(page.context.pages) == 1
            page.evaluate("document.documentElement.dataset.resolvedMode = 'light'")
            page.screenshot(path=str(Path(tempfile.gettempdir()) / 'jarvis-home-light.png'), animations="disabled")
            page.evaluate("document.documentElement.dataset.resolvedMode = 'dark'")
            tab("overview")
            page.locator("#home-attention [data-home-task='review-1']").click()
            assert page.locator("#home-task-dialog").is_visible()
            assert page.locator("#home-task-body").inner_text() == tasks[1]["body"]
            page.locator("#home-task-open").click()
            page.wait_for_function("document.getElementById('work-sheet').open && document.querySelector('[data-task-id=\"review-1\"]')?.classList.contains('is-open')")
            assert page.locator("[data-view=work]").is_visible()
            assert page.locator("#work-sheet-title").inner_text() == tasks[1]["title"]
            page.keyboard.press("Escape")
            page.evaluate("showView('home')")
            page.locator("[data-home-action=capture]").click()
            assert page.locator("#work-task-form [name=title]").evaluate("e => e === document.activeElement")
            page.evaluate("showView('home')")
            tab("workstreams")
            page.locator("[data-home-doc='weekly.md']").click()
            page.wait_for_function("document.querySelector('#lib-doc').textContent.includes('verified research result')")
            assert page.locator("[data-view=library]").is_visible()
            page.evaluate("showView('home')")
            tab("overview")
            page.locator("[data-home-action=prepare]").click()
            assert "Product review" in page.locator("#chat-text").input_value()
            assert page.evaluate("CHAT_AGENT") == "assistant"
            page.locator("#chat-text").fill("Keep my draft")
            page.evaluate("showView('home')")
            page.locator("[data-home-action=brief]").click()
            assert page.locator("#chat-text").input_value() == "Keep my draft"
            assert page.evaluate("CHAT_AGENT") == "assistant"
            page.evaluate("showView('home')")
            tab("today")
            page.locator("[data-home-action=calendar]").first.click()
            # "View agenda" opens the Meets tile, which lives on Overview, so Home switches back to it.
            assert page.locator('[data-subnav="home"] [data-sub="overview"]').get_attribute("aria-selected") == "true"
            assert page.locator("#chip-detail").is_visible()
            assert "Product review" in page.locator("#chip-detail").inner_text()
            page.keyboard.press("Escape")
            page.evaluate("showView('agents')")
            assert page.locator(".agent-overview-grid > .panel").count() == 6
            page.evaluate("showView('home')")

            fixture["mode"] = "error"
            page.locator("#home-refresh").click()
            page.wait_for_function("document.querySelector('#home-updated').textContent === 'Some sources unavailable'")
            assert "unavailable" in page.locator("#home-priorities").inner_text()
            assert page.locator("#home-attention-count").inner_text() == "—"
            fixture["mode"] = "empty"
            page.locator("#home-refresh").click()
            page.wait_for_function("document.querySelector('#home-updated').textContent.includes('Refreshing mail & calendar')")
            assert "No open priorities" in page.locator("#home-priorities").inner_text()
            assert "Nothing waiting on you" in page.locator("#home-attention").inner_text()
            assert "Finished tasks and saved documents" in page.locator("#home-results").inner_text()
            assert mutations == ["comms/refresh", "comms/refresh"], mutations
            assert not github_requests, github_requests
            assert not errors, errors
            browser.close()
            print("PASS: local GitHub dismissals (PR across lists, action, notification), reload persistence, new activity visibility, unchanged live counts, no GitHub requests/navigation, four responsive layouts and existing Home interactions. No unexpected writes or browser errors.")
    finally:
        server.shutdown()


if __name__ == "__main__":
    run()
