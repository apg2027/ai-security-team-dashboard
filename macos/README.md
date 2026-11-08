# My Personal Assistant — native macOS app (checkpoint 1)

A SwiftUI app that hosts the existing dashboard in a `WKWebView` and runs the Python backend
as a supervised child process. This is the first slice of the desktop plan. It is **not yet
standalone**; see "Not done yet" before relying on it.

## Build and verify

```bash
macos/scripts/build-app.sh      # release build, bundle, sign, versioned zip + manifest
macos/scripts/smoke-test.sh     # launch/adopt/quit lifecycle test on a spare port (default 8897)
```

Artifacts land in `macos/build/` (gitignored):

- `My Personal Assistant.app`
- `My-Personal-Assistant-<version>-<build>-<commit>[-dirty].zip`
- matching `.manifest.json` (version, commit, signing mode, `notarized: false`)

## What works now

- **Backend supervision** (`BackendSupervisor.swift`)
  - Adopts a healthy backend already on the requested port instead of starting a second one.
    An adopted backend is never stopped by the app.
  - Starts its own backend on `MPA_PORT` (default 8898), or the next free loopback port.
    It records only its own child pid (`backend.pid`) and reaps an orphan from a crashed run
    only when that pid still runs this app's `server.py`.
  - Readiness via `/healthz` (`ok: true`), backoff restarts, and a 15 s health watchdog.
  - Wake-from-sleep recheck and reconnect.
  - Quit stops only its own child, synchronously (`stopForQuit`, SIGTERM then SIGKILL, `waitpid`).
- **Single instance**: an exclusive `flock` in Application Support. A second copy exits and
  brings the first forward, and starts no backend.
- **Window and menu bar**: closing the window keeps the app running in the menu bar. Menu bar
  items: show, restart, open in browser, open at login (SMAppService), log in Finder, quit.
  Shortcut ⇧⌘O to show.
- **Dashboard view**: `WKWebView` loads the backend's loopback URL. Only that origin may navigate
  inside the view or receive microphone permission. Other links open in the default browser.
  Download uses a native save panel and then reveals the file in Finder. JS alert/confirm and
  file-open panels are native. **No JavaScript bridge is exposed to any page.**
- **Lifecycle verified by `smoke-test.sh`** (last run: 0 failures): app starts its backend, the
  backend is healthy, `/` serves the dashboard, a second copy exits without starting a backend,
  and SIGTERM stops the managed backend and frees the port.
- Chat history, work board, and connections routes returned 200 from an app-started backend.

## Not done yet (honest status)

| Area | Status |
|---|---|
| Built | Yes — release bundle, ad-hoc or Apple Development signed |
| Standalone runtime | **No.** Backend still runs from the source checkout (`~/Desktop/my-personal-assistant`), system Python, and the dedicated Hermes venv in `~/.my-personal-assistant/hermes`. Bundling Python + Hermes + assets is not done. |
| Data move to Application Support | **No.** Backend still uses `~/.my-personal-assistant/hermes`. Migration with backup and resume is not written. |
| Terminal end-to-end | Not exercised. Only the route shape and same-origin gate were checked. |
| Voice / mic end-to-end | Entitlement and usage string added; not exercised. |
| Notifications, Keychain, Finder reveal for files | Finder reveal for downloads is done; notifications and Keychain are not. |
| Backup / restore / diagnostics / rollback | Not started. |
| Notarization | **Not done.** Only an Apple Development identity exists; no Developer ID or notarytool profile. |
| Install to Dock | See the install step recorded in the final report. |

## Known limits

- The dashboard's own `/` ships through the backend's existing token gate for non-loopback
  clients. The app talks only to loopback, so it does not handle that token.
- Adoption means the app can show a dashboard it did not start. Its status line says so.
