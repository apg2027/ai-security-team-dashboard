"""Browser check with real audio elements and fake speech/chat boundaries.

Run with Playwright installed: python3 test_voice_ui.py. No agent requests or
paid speech calls are made. By default it serves THIS checkout with the real request
handler on a spare port and a temporary data folder, so it tests the code beside it. (It
used to default to http://127.0.0.1:8900, which can be a different checkout's server.)
Set BASE_URL to test an already running server instead; CHROMIUM_PATH may be overridden.
"""
import io
import json
import os
import wave

def silent_wav():
    output = io.BytesIO()
    with wave.open(output, "wb") as clip:
        clip.setnchannels(1)
        clip.setsampwidth(2)
        clip.setframerate(8000)
        clip.writeframes(b"\0\0" * 8000 * 6)
    return output.getvalue()


def run():
    from playwright.sync_api import sync_playwright

    launch = {"headless": True, "args": [
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    ]}
    executable = os.environ.get("CHROMIUM_PATH")
    if executable:
        launch["executable_path"] = executable
    import contextlib
    with contextlib.ExitStack() as stack:
        base = os.environ.get("BASE_URL")
        if not base:
            import tempfile, threading
            from http.server import ThreadingHTTPServer
            from pathlib import Path
            from unittest import mock
            import server
            folder = stack.enter_context(tempfile.TemporaryDirectory())
            stack.enter_context(mock.patch.object(server, "GATE_ON", False))
            stack.enter_context(mock.patch.object(server, "DATA_DIR", Path(folder)))
            handler = type("H", (server.Handler,), {"log_message": lambda *a: None})
            http = ThreadingHTTPServer(("127.0.0.1", 0), handler)
            http.daemon_threads = True
            threading.Thread(target=http.serve_forever, daemon=True).start()
            stack.callback(http.server_close)
            stack.callback(http.shutdown)
            base = f"http://127.0.0.1:{http.server_address[1]}"
        _run(base, launch)


def _run(base, launch):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(**launch)
        try:
            for gesture in ("tap", "space", "spoken", "speech"):
                page = browser.new_page(viewport={"width": 1280, "height": 900}, reduced_motion="reduce")
                page.set_default_timeout(10000)
                errors, chat_requests = [], []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.add_init_script("""
                  window.__voiceFixture = { utterances: 0, gesture: GESTURE, barged: false };
                  window.SpeechRecognition = class {
                    constructor() { this.processLocally = false; this.running = false; }
                    start() {
                      this.running = true;
                      const local = this.processLocally;
                      const fixture = window.__voiceFixture;
                      if (local && fixture.gesture === 'speech') {
                        if (fixture.barged) return;
                        fixture.barged = true;
                        fixture.capture = this;
                        const emit = (text, final = false) => {
                          if (!this.running) return;
                          const result = [{ transcript: text }];
                          result.isFinal = final;
                          this.onresult?.({ resultIndex: 0, results: [result] });
                        };
                        setTimeout(() => emit('A browser fixture reply long enough to interrupt while its audio is playing.'), 250);
                        setTimeout(() => {
                          fixture.echoIgnored = typeof ptt !== 'undefined' && ptt.speaking;
                          fixture.firstAudio = fixture.audio;
                          emit('Actually use');
                        }, 700);
                        setTimeout(() => emit('Actually use Friday morning instead', true), 1000);
                        return;
                      }
                      if (local && fixture.gesture !== 'spoken') return;
                      if (!local && window.__voiceFixture.utterances++) return;
                      setTimeout(() => {
                        if (!this.running) return;
                        const result = [{ transcript: local ? 'Hey Scylax stop please' :
                          'Browser interruption fixture question' }];
                        result.isFinal = !local;
                        this.onresult?.({ resultIndex: 0, results: [result] });
                      }, local ? 700 : 80);
                    }
                    stop() { this.running = false; setTimeout(() => this.onend?.(), 0); }
                    abort() { this.stop(); }
                  };
                  const play = HTMLMediaElement.prototype.play;
                  HTMLMediaElement.prototype.play = function(...args) {
                    window.__voiceFixture.audio = this;
                    return play.apply(this, args);
                  };
                """.replace("GESTURE", json.dumps(gesture)))

                def chat(route):
                    chat_requests.append(route.request.post_data_json)
                    route.fulfill(content_type="text/plain", body="A browser fixture reply long enough to interrupt while its audio is playing.")

                page.route("**/api/chat/send", chat)
                page.route("**/api/connections/actions", lambda route: route.fulfill(json={"actions": []}))
                page.route("**/api/work*", lambda route: route.fulfill(json={
                    "tasks": [], "boards": [{"slug": "default", "name": "Default board"}], "selected_board": "default",
                }))
                def chat_stream(route):
                    chat_requests.append(route.request.post_data_json)
                    reply = "A browser fixture reply long enough to interrupt while its audio is playing."
                    route.fulfill(content_type="text/event-stream", body=(
                        "event: delta\ndata: " + json.dumps({"text": reply}) + "\n\n"
                        "event: done\ndata: " + json.dumps({"reply": reply,
                            "timing": {"transport": "fixture", "first_text_ms": 10}}) + "\n\n"))

                page.route("**/api/chat/stream", chat_stream)
                page.route("**/api/voice", lambda route: route.fulfill(
                    content_type="audio/wav", body=silent_wav()))
                page.route("**/api/voice/config", lambda route: route.fulfill(json={
                    "scenario": 1, "input_mode": "browser", "interaction_mode": "hands_free",
                    "engine_up": True, "speed": 1, "auto_greet": False, "cast": {},
                }))
                page.goto(base, wait_until="domcontentloaded")
                page.keyboard.press("Escape")
                page.wait_for_function("VOICE_CFG.interaction_mode === 'hands_free'")
                globe = page.locator(".globe")

                def tap():
                    # The globe moves continuously with the pointer, so target its centre.
                    box = globe.bounding_box()
                    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)

                tap()
                page.wait_for_function("ptt.said.includes('Browser interruption fixture')")
                tap()
                try:
                    page.wait_for_function("ptt.speaking && window.__voiceFixture.audio && !window.__voiceFixture.audio.paused")
                except Exception:
                    print("Playback failure:", page.evaluate("({busy:ptt.busy, listening:ptt.listening, speaking:ptt.speaking, state:VS.state, audio:!!VOICE.audio})"), errors)
                    raise
                if gesture == "tap":
                    tap()
                elif gesture == "space":
                    page.keyboard.down("Space")
                page.wait_for_function("ptt.listening && !ptt.busy && !ptt.speaking")
                assert page.evaluate("window.__voiceFixture.audio.paused"), "audio stopped"
                assert page.evaluate("!ptt.interruptRec"), "command listener released"
                if gesture == "space":
                    page.keyboard.up("Space")
                    page.wait_for_function("!ptt.listening")
                else:
                    assert page.evaluate("ptt.latched"), "microphone stays open"
                if gesture == "speech":
                    assert page.evaluate("window.__voiceFixture.echoIgnored"), "speaker echo ignored"
                    assert page.evaluate("ptt.rec === window.__voiceFixture.capture"), "same recogniser preserves ongoing speech"
                    page.wait_for_function("ptt.said === 'Actually use Friday morning instead'")
                    assert len(chat_requests) == 1, "waits for the user to pause"
                    page.wait_for_function("ptt.speaking && !ptt.listening")
                    assert len(chat_requests) == 2, "one new agent turn after the pause"
                    assert chat_requests[1]["text"] == "Actually use Friday morning instead"
                    assert page.evaluate("window.__voiceFixture.firstAudio.paused"), "old reply remains stopped"
                else:
                    assert len(chat_requests) == 1, "stop commands never reach the agent"
                assert not errors, errors
                if gesture == "tap":
                    page.screenshot(path="/tmp/scylax-voice-interruption.jpg", type="jpeg", quality=60)
                print(f"PASS {gesture}: real audio stopped, microphone transferred" +
                      (", full utterance sent after pause" if gesture == "speech" else "") +
                      "; no page errors; recognition and chat simulated")
                page.close()
        finally:
            browser.close()


if __name__ == "__main__":
    run()
