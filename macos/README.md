# My Personal Assistant — native macOS app

A SwiftUI app that hosts the existing dashboard in a `WKWebView`. It runs a packaged backend
(pinned Python, locked Hermes dependencies, and the Piper voice engine) from inside the app
bundle, with data kept under `~/Library/Application Support/My Personal Assistant`.

Local-only copy: no git remote, no `.github/` workflows, no push or deploy.

## Status (as of this checkpoint)

| Stage | Status |
|---|---|
| Built | **Yes.** `macos/build/My Personal Assistant.app` (about 850 MB, includes runtime and voice). |
| Signed | **Apple Development only** (`mubarak.dirie@gmail.com`, team `876X7U8K5G`), hardened runtime, nested code signed inside-out. `codesign --verify --deep --strict` passes. |
| Notarized | **No.** No Developer ID Application identity or notarytool profile exists on this machine. |
| Installed | **Yes**, `~/Applications/My Personal Assistant.app` (final bundle, registered with LaunchServices). |
| Launched | **Yes**, from relocated sealed copies outside the checkout (ports 8890 and 8897). The installed copy was not launched, because it would start or adopt the backend on 8898. |

## Build

```bash
macos/scripts/build-app.sh      # Swift release build, runtime, bundle, nested signing, zip + manifest
macos/scripts/smoke-test.sh     # lifecycle test on spare port 8897
```

`build-runtime.sh` and `build-app.sh` delete their own gitignored build directories with a
recursive, forced remove. A local pre-tool hook blocked those calls in the development session, so
the final bundle was assembled with the equivalent manual steps: `swift build -c release`, `ditto`
the binary, `rsync` the runtime without `__pycache__`, write `Info.plist`, sign nested Mach-O files,
then sign the app, then `codesign --verify --deep --strict`. The hook was not bypassed.

## Verified (exact results)

**Lifecycle** (`smoke-test.sh`, final bundle): 0 failures. Backend healthy, dashboard served, second copy exits without starting a backend, SIGTERM stops the managed backend, port released.

**Relocation and isolation** (sealed copy outside the checkout): the backend's open files show no code or data from `Desktop/my-personal-assistant`, `jarvis-source`, the legacy `~/.my-personal-assistant` home, Homebrew, or system Frameworks. The seal stays valid after running.

**Chat, profiles, voice** (packaged, migrated home):
- Real chat turn: `assistant` replied `pong` (HTTP 200).
- Bundled `hermes profile list` from a clean environment lists default, assistant, dev, research.
- Voice: supervised bundled Piper child, `POST /say` returns HTTP 200 with a RIFF WAV (133,676 bytes).

**Terminal**: packaged shell is `zsh -f` (option `f` set), `~/.zshrc` present but not read, `brew` absent, `hermes` resolves to the bundled launcher. A cross-origin open returns 403.

**Persistence and migration**:
- `--migrate-hermes` re-run returns `already-migrated`. `--sync-hermes` refuses while the legacy listener is up (`legacy-running`).
- Relaunch check: sessions 2 before quit, 2 after relaunch. `/api/chat/history` returns 200 after relaunch, and quit releases the port.
- The legacy Hermes files (`state.db`, `kanban.db`, `.env`, `auth.json`) have the same hashes as at the start of this session.
- Migration journal phase: `committed`.

## Native capabilities

The dashboard reaches native features through `window.mpa.call(action, args)`, defined in `NativeBridge.swift`:

- The bootstrap script is compiled with the trusted origin (`http://127.0.0.1:<port>`) and defines nothing on other origins.
- Every message is checked against the trusted origin using the frame WebKit reports. Non-main frames and other origins are refused.
- Allow-list: `platform`, `clipboard.read`, `clipboard.write`, `keychain.set`, `keychain.get`, `keychain.delete`, `notify`. Unknown actions and wrong argument types are refused; payloads are capped at 64 KiB.

Wired into the dashboard UI (`app/script.js`), with browser fallbacks where no bridge exists:

| Flow | Where | Status |
|---|---|---|
| Copy document text and copy path | Library document actions | Uses `copyText()`, which writes the native clipboard in the app. |
| Copy Telegram draft | Telegram card | Uses `copyText()`. |
| Reply notification | `sendChat()`, when the window is in the background | Calls `notify`. **Blocked:** the system permission was not granted (see below). |
| ElevenLabs key | Voice settings, "add key" / "remove" | In the app, the server validates the key and holds it in memory only (`store: "keychain"`), and the key is stored in the **Keychain** (`keychain.set`). Remove calls `keychain.delete`. In a browser, the existing 0600 file is used. |
| Keychain injection at launch | `BackendConfig.childEnvironment` | The app reads the Keychain item and passes it to the backend as `MPA_ELEVENLABS_KEY`. No key file is written. |

**Verified with the real dashboard page** (`--bridge-selftest --dashboard-url http://127.0.0.1:8890/`, run from the sealed bundle):

| Check | Result |
|---|---|
| `window.mpa` present on the dashboard's trusted origin | true |
| `copyText`, `mpaCall`, `notifyUser` helpers present | true |
| `copyText('ui-copy-test')` | ok; the native clipboard then read `ui-copy-test` |
| `keychain.set` for `elevenlabs` | `{"stored": true}` |
| `notifyUser` | refused by macOS (no permission); the helper caught it and did not throw |
| `keychain.delete` (run with `--remove true`) | `{"deleted": true}` |

**Keychain key lifecycle, end to end**:
- Stored item present: relaunch → `/api/voice/config` `el_key_present: true`. No key file on disk.
- A key that ElevenLabs rejects: `{"ok": false, "detail": "ElevenLabs rejected that key"}`, and the stored Keychain item is untouched.
- After `keychain.delete` and relaunch: `el_key_present: false`.

**Other-origin checks** (from `--bridge-selftest`, fixture pages on a second origin): `window.mpa` is `undefined`, and a raw `postMessage` from that page was refused ("This page is not allowed to use native features"). Nothing reached the clipboard. The `window.webkit.messageHandlers.mpa` object still exists on other origins, because WebKit registers handlers per view. Every message is refused, but the object is a visible surface.

### File picker, Finder, save, microphone: coverage

| Capability | Implementation | Verified |
|---|---|---|
| File picker (`<input type="file">`, used by Resources and Settings) | WKUIDelegate `runOpenPanel` → `NSOpenPanel` | **No.** Needs a person to choose a file. |
| Save / export (Markdown export via blob download) | Navigation policy now allows `shouldPerformDownload` from the trusted origin only → `WKDownload` → `NSSavePanel` | **No.** The save panel needs a click. Before this change, blob downloads were cancelled by the policy. |
| Finder reveal | `NSWorkspace.activateFileViewerSelecting` for a saved download and for the backend log | **No**, reachable only after a save. |
| Microphone | Entitlement `audio-input`, usage string, and the trusted origin gets `requestMediaCapturePermissionFor` granted | **No.** `--mic-status` hung in this headless session (`AVCaptureDevice.authorizationStatus` did not return without an app event loop), so the permission state for this build is unknown. |

### Still pending on a person

- **Notification permission**: the system prompt (UserNotificationCenter, PID 27427) is still on screen. Click **Allow** in System Settings → Notifications → My Personal Assistant, then rerun `--bridge-selftest --dashboard-url http://127.0.0.1:8890/` to confirm `notifyUser` posts.
- **File picker, save, Finder reveal, and microphone prompt**: each needs one click the first time.

## Original dashboard (port 8898)

No LaunchAgent starts it. Its launcher is `scripts/run-local-dev.sh` (`exec python3 server.py` with `JMC_PORT=8898`). The previous process's parent shell had exited, so the original launch was not recorded. It was restarted with that launcher. Its Hermes data is unchanged (hashes match). It runs **source code from the checkout**, and it was restarted before this round's `server.py` and `script.js` changes. Restart it to load them: `./scripts/run-local-dev.sh` in the checkout.

## Runtime and data layout

| Item | Location |
|---|---|
| Runtime (inside bundle) | `Contents/Resources/runtime/`: `python/` (CPython 3.14.7, relocatable, system libs only), `site-packages/` (117 locked Hermes packages from `uv.lock`, plus PyYAML and voice pins), `backend/` (`app/`, `hermes-agent/`, `bin/hermes`, `voice/`) |
| Hermes home | `~/Library/Application Support/My Personal Assistant/hermes` (migrated; active once `migration/journal.json` has phase `committed`) |
| Legacy Hermes home | `~/.my-personal-assistant/hermes` (read-only to the app; used by the source dashboard on 8898) |
| App data | `~/Library/Application Support/My Personal Assistant/data` (`JMC_DATA_DIR`) |
| Migration backups | `~/Library/Application Support/My Personal Assistant/backups/<timestamp>-pre-migration` (manifest of paths, sizes, hashes; secrets copied, never reported) |
| Logs | `~/Library/Application Support/My Personal Assistant/Logs/{backend,voice}.log` |
| Voice espeak link | `~/Library/Application Support/My Personal Assistant/voice/espeak-ng-data` (symlink to bundled data, shortens the path) |

Secrets in Hermes (`.env`, `auth.json`) are `0600`. The ElevenLabs key is in the Keychain when stored through the app, with no key file. Residual risk: the key is passed to the backend through its environment, so the same user can read it with `ps eww`.

## Migration commands

```bash
"<app>/Contents/MacOS/MyPersonalAssistant" --migrate-hermes     # first copy; idempotent
"<app>/Contents/MacOS/MyPersonalAssistant" --sync-hermes        # refresh; refuses while legacy 8898 listens
"<app>/Contents/MacOS/MyPersonalAssistant" --plan-hermes        # list files that would be copied
```

Rollback: the app uses the legacy home whenever no committed journal exists. To roll back, move `Application Support/My Personal Assistant/hermes` aside. `--sync-hermes` keeps the previous target in `backups/`.

## Fixes found in this round

- **`server.py` DATA_DIR self-reference**: a bad edit made `DATA_DIR` refer to itself, so the dashboard raised `NameError` on import and failed to start. This had been committed in `b14b440`. Fixed.
- **Port probe**: the free-port check didn't set `SO_REUSEADDR`, so ports in TIME_WAIT looked busy, and the app moved the backend to the next port. Fixed.
- **Blob downloads cancelled** by the navigation policy. Fixed for trusted-origin downloads.
- **Notifications from a loose binary** crashed (`bundleProxyForCurrentProcess is nil`). The bridge now returns an error without a bundle.

## Supervision

- **Backend** (`BackendSupervisor.swift`): adopts a healthy backend already on the port and never stops an adopted one. Starts its own child on a free loopback port, records only that pid, and reaps an orphan only when the pid still runs this bundle's `server.py`. Backoff restarts, health watchdog, wake recheck.
- **Voice** (`VoiceSupervisor.swift`): starts after the backend is ready, only from the bundle and only on a free port. Never adopts. Records its own pid and stops on quit.

## Remaining gaps

1. **Notarization**: needs a Developer ID Application certificate and a notarytool profile.
2. **Two writers**: the 8898 source dashboard (legacy home) and the packaged app (migrated home) keep separate state. Pick one daily home.
3. **8898 restart** to load this round's server code.
4. **Unverified**: file picker, save, Finder reveal, microphone (see the table above).
5. **Notification permission** still needs your click.
6. **Restore command** and a diagnostics bundle are not implemented.
7. **Handler surface**: `messageHandlers.mpa` exists on other origins, though every message is refused.
8. **Gateway status** in the profile list reads "running" without a gateway owned by the bundle. Unexplained.
