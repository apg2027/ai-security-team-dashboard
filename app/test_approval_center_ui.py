"""Dashboard approval UI checks with fixture responses; no live decision is sent.

Self-hosting by default on an ephemeral port. Optionally set BASE_URL to test against an external server:
  BASE_URL=http://127.0.0.1:8900 python3 app/test_approval_center_ui.py
"""
import functools
import http.server
import json
import os
import threading
import time
from pathlib import Path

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
    if not base:
        handler = functools.partial(Quiet, directory=str(ROOT))
        srv = QuietServer(("127.0.0.1", 0), handler)
        srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{srv.server_port}"
    now = int(time.time())
    actions = [
        {"id": "calendar-fixture", "provider": "googlecalendar", "profile": "default",
         "slug": "GOOGLECALENDAR_CREATE_EVENT", "summary": "Create a fixture calendar event",
         "status": "pending", "created": now,
         "arguments": {"summary": "Fixture event", "start_datetime": "2026-11-09T08:00:00Z", "calendar_id": "primary"}, "result": None},
        {"id": "note-fixture", "provider": "obsidian", "profile": "operator",
         "slug": "OBSIDIAN_WRITE_NOTE", "summary": "Write a fixture note",
         "status": "pending", "created": now - 10,
         "arguments": {"path": "fixture.md", "text": "Review before writing"}, "result": None},
    ]
    boards = [{"slug": "default", "name": "Default board"}, {"slug": "team", "name": "Team"}]
    work = {"default": [{"id": "task-fixture", "title": "Review fixture work", "status": "review", "assignee": "dev"}],
            "team": [{"id": "team-fixture", "title": "Review team fixture", "status": "review", "assignee": "research"}]}
    decisions = []
    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(headless=True)
        try:
            page = browser.new_page(viewport={"width": 1280, "height": 900})
            page.set_default_timeout(10000)
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.route("**/api/connections/actions", lambda route: route.fulfill(json={"actions": actions}))

            def action_decision(route):
                decision = route.request.url.rsplit("/", 1)[-1]
                body = route.request.post_data_json
                decisions.append(("action", decision, body))
                for row in actions:
                    if row["id"] == body["id"]:
                        row["status"] = "rejected" if decision == "reject" else "succeeded"
                route.fulfill(json={"id": body["id"], "status": row["status"]})

            page.route("**/api/connections/actions/*", action_decision)

            def work_request(route):
                if route.request.method == "POST":
                    body = route.request.post_data_json
                    decisions.append(("work", body["action"], body))
                    for row in work[body["board"]]:
                        if row["id"] == body["id"]:
                            row["status"] = "done" if body["action"] == "complete" else "running"
                    route.fulfill(json={"ok": True})
                    return
                board = route.request.url.split("board=", 1)[-1].split("&", 1)[0] if "board=" in route.request.url else "default"
                route.fulfill(json={"tasks": work[board], "boards": boards, "selected_board": board})

            page.route("**/api/work*", work_request)
            page.goto(base, wait_until="domcontentloaded")
            page.wait_for_function("window.JarvisApprovalCenter && document.querySelector('#home-review-count').textContent === '4'")
            # Reviews no longer open by themselves; the count on the Reviews button is the prompt.
            assert not page.locator("#approval-center").evaluate("element => element.open")
            page.locator("#home-review-button").click()
            page.wait_for_function("document.querySelector('#approval-center').open")
            assert page.locator("#home-review-count").inner_text() == "4"
            assert page.get_by_text("Create a fixture calendar event").is_visible()
            assert page.get_by_text("Fixture event", exact=True).is_visible()
            page.wait_for_function("document.querySelector('[data-work-card=\"team:team-fixture\"]')")
            page.screenshot(path="/tmp/jarvis-approval-center.png")
            page.locator('[data-work-card="team:team-fixture"]').scroll_into_view_if_needed()
            assert page.locator('[data-work-card="team:team-fixture"]').is_visible()
            assert not page.locator(".connection-review").count(), "old Integration review list is gone"

            page.locator("[data-approval-close]").click()
            assert not page.locator("#approval-center").evaluate("element => element.open")
            assert page.locator("#home-review-count").inner_text() == "4"
            page.locator("#home-review-button").click()
            page.locator('[data-action-reject="calendar-fixture"]').click()
            page.wait_for_function("document.querySelector('[data-action-reject=\"calendar-fixture\"]') === null")
            assert decisions[0] == ("action", "reject", {"id": "calendar-fixture"})
            assert not any(item[1] == "approve" for item in decisions)

            page.locator('[data-work-card="default:task-fixture"] textarea').fill("Looks good")
            page.locator('[data-work-approve="task-fixture"]').click()
            page.wait_for_function("document.querySelector('[data-work-approve=\"task-fixture\"]') === null")
            assert ("work", "complete", {"board": "default", "action": "complete", "id": "task-fixture", "result": "Looks good"}) in decisions
            page.locator('[data-work-card="team:team-fixture"] textarea').fill("Please revise the result")
            page.locator('[data-work-changes="team-fixture"]').click()
            page.wait_for_function("document.querySelector('[data-work-changes=\"team-fixture\"]') === null")
            assert ("work", "changes", {"board": "team", "action": "changes", "id": "team-fixture", "reason": "Please revise the result"}) in decisions

            page.locator("[data-approval-close]").click()
            page.evaluate("""() => {
              const controller = new AbortController();
              window.__voiceDecision = JarvisApprovalCenter.requestVoice({
                token:'voice-fixture', tool:'shell', message:'Run a fixture command?', command:'echo fixture'
              }, controller.signal).then(choice => window.__voiceChoice = choice);
            }""")
            assert page.get_by_text("Run a fixture command?").is_visible()
            page.locator('[data-voice-deny="voice-fixture"]').click()
            page.wait_for_function("window.__voiceChoice === 'deny'")
            assert not page.locator('[data-voice-card="voice-fixture"]').count()
            page.evaluate("""() => {
              window.__voiceAllow = JarvisApprovalCenter.requestVoice({
                token:'voice-allow-fixture', tool:'calendar', message:'Allow this fixture once?', choices:['once','deny']
              }, new AbortController().signal).then(choice => window.__allowedChoice = choice);
            }""")
            page.locator('[data-voice-once="voice-allow-fixture"]').click()
            page.wait_for_function("window.__allowedChoice === 'once'")
            def voice_stream(route):
                approval = {"token": "stream-fixture", "tool": "calendar", "message": "Approve a streamed fixture?", "choices": ["once", "deny"]}
                route.fulfill(content_type="text/event-stream", body=(
                    "event: approval\ndata: " + json.dumps(approval) + "\n\n"
                    "event: done\ndata: " + json.dumps({"reply": "Fixture finished"}) + "\n\n"))

            page.route("**/api/chat/stream", voice_stream)
            page.route("**/api/chat/voice-approval", lambda route: (
                decisions.append(("voice", "decision", route.request.post_data_json)),
                route.fulfill(json={"ok": True})
            ))
            page.evaluate("""() => {
              window.__streamApproval = streamVoiceReply('default', 'fixture', new AbortController().signal,
                () => {}, () => {}).then(reply => window.__streamReply = reply);
            }""")
            page.locator('[data-voice-deny="stream-fixture"]').click()
            page.wait_for_function("window.__streamReply === 'Fixture finished'")
            assert ("voice", "decision", {"token": "stream-fixture", "choice": "deny"}) in decisions
            page.locator("[data-approval-close]").click()
            page.set_viewport_size({"width": 390, "height": 740})
            page.locator("#home-review-button").click()
            bounds = page.locator("#approval-center").bounding_box()
            assert bounds and bounds["x"] >= 0 and bounds["x"] + bounds["width"] <= 390
            assert not errors, errors
            print("PASS dashboard action, Work and voice approval popup; decisions stayed in fixture routes")
        finally:
            browser.close()
            if srv:
                srv.shutdown()
                srv.server_close()


if __name__ == "__main__":
    run()
