# My Personal Assistant — native macOS app

A SwiftUI app that hosts the existing dashboard in a `WKWebView`. It runs a packaged backend
(pinned Python, locked Hermes dependencies, and the Piper voice engine) from inside the app
bundle, with data kept under `~/Library/Application Support/My Personal Assistant`.

Local-only copy: no git remote, no `.github/` workflows, no push or deploy.

## Status (as of the final verification in this checkpoint)

| Stage | Status |
|---|---|
| Built | **Yes.** `macos/build/My Personal Assistant.app` (≈850 MB, includes runtime and voice). |
| Signed | **Apple Development only** (`mubarak.dirie@gmail.com`, team `876X7U8K5G`), hardened runtime, nested code signed inside-out. `codesign --verify --deep --strict` passes. |
| Notarized | **No.** No Developer ID Application identity and no notarytool keychain profile exist on this machine. Gatekeeper (`spctl`) rejects the build as expected. |
| Installed | **Yes**, `~/Applications/My Personal Assistant.app` (replaced the checkpoint-1 copy). Not pinned to the Dock. |
| Launched | **Yes**, from a relocated copy outside the source checkout, on spare ports. The installed copy has not been launched, because it would adopt or start the backend on 8898. |

## Build

```bash
macos/scripts/build-app.sh      # Swift release build, runtime, bundle, nested signing, zip + manifest
macos/scripts/smoke-test.sh     # lifecycle test on spare port 8897 (adopt/single-instance/quit)
```

`build-runtime.sh` and `build-app.sh` use `rm -rf` on their own gitignored build directories. In
the development session a pre-tool hook blocked those calls. When that happens, rebuild by hand
with the same steps: `swift build -c release`, copy the binary, `rsync` the runtime without
`__pycache__`, write `Info.plist`, sign nested Mach-O files, then sign the app, and verify with
`codesign --verify --deep --strict`.

Artifacts land in `macos/build/` (gitignored). Runtime inputs are pinned in
`scripts/build-runtime.sh`, `runtime-requirements.txt`, and `voice-requirements.txt`.

## Verified (exact results from this checkpoint)

- **Lifecycle** (`smoke-test.sh`, final bundle): 0 failures. Backend healthy, dashboard served,
  second copy exits and starts no backend, SIGTERM stops the managed backend, port released.
- **Relocation** (sealed copy under `scratchpad/final6`, outside the checkout): backend open-file
  scan finds no code or data from `Desktop/my-personal-assistant`, `jarvis-source`, the legacy
  `~/.my-personal-assistant` home, Homebrew, or system Frameworks. Seal still valid after running.
- **Routes** on the relocated backend: `/healthz`, `/api/chat/history`, `/api/work`,
  `/api/connections/actions`, `/api/state`, `/api/voice/config` all return 200.
- **Real chat turn**: `assistant` profile replied `pong` (HTTP 200), using the migrated home and credentials.
- **Profiles**: bundled `hermes profile list` from a clean environment lists default, assistant,
  dev, research. The gateway column reads "running" in the final run. No gateway process from the
  bundle exists; the processes found belong to the original `~/.hermes` install. Treat this as
  unexplained until checked.
- **Terminal**: the packaged shell is `zsh -f` (`ZSH` option `f` set). `~/.zshrc` is present but
  not read. `PATH` is the bundled Hermes followed by system directories only. `brew` is absent.
  Same-origin gate returns 403 for a cross-origin `POST /api/terminal/open`.
- **Voice**: the supervised bundled Piper child serves `/health` with four voices. `POST /say`
  returns HTTP 200 with a valid RIFF WAV (133,676 bytes). Required fixes are listed below.
- **Migration**: `--migrate-hermes` copied 2,134 files and verified both SQLite databases with
  `integrity_check` and table counts. The second run returns `already-migrated`. Earlier scratch
  runs also covered: resume after an injected failure at `copy:200`, recovery after a failure at
  `verify`, and `--sync-hermes` refusing while the legacy listener is up. The legacy home was
  only read, and its state (2 sessions, `.env`, `auth.json`) was intact after every run.

## Fixes found by verification in this checkpoint

- **Bytecode in sealed bundles.** `-I` ignores `PYTHONDONTWRITEBYTECODE`, so the voice child wrote
  `.pyc` into the signed bundle and broke the seal. Bundles now copy the runtime with
  `__pycache__` and `*.pyc` excluded, and nothing is compiled into the bundle.
- **espeak path length.** The espeak-ng data path inside the bundle is about 205 characters.
  Synthesis failed with `Error processing file '.../phontab'` and the voice child exited. The same
  data behind a 12-character path works. The supervisor now links the bundled data into
  `~/Library/Application Support/My Personal Assistant/voice/espeak-ng-data` and passes that path
  through `PIPER_ESPEAK_DATA_DIR`.
- **Voice imports under `-I`.** The voice server now adds the bundled `site-packages` itself, using
  `MPA_RUNTIME_ROOT`. It no longer depends on `PYTHONPATH`.
- **Startup import order.** The packaged server adds the bundled packages to `sys.path` before
  importing `connections.py`, so `yaml` resolves.
- **Startup NameError** in the bootstrap (`os` not yet imported). Fixed.

## Runtime and data layout

| Item | Location |
|---|---|
| Runtime (inside bundle) | `Contents/Resources/runtime/` with `python/` (CPython 3.14.7, relocatable, system libs only), `site-packages/` (117 locked Hermes packages from `uv.lock` plus PyYAML and voice pins), `backend/` (`app/`, `hermes-agent/`, `bin/hermes`, `voice/`) |
| Hermes home | `~/Library/Application Support/My Personal Assistant/hermes` (migrated; active once `migration/journal.json` has phase `committed`) |
| Legacy Hermes home | `~/.my-personal-assistant/hermes` (read-only to the app; still used by the source dashboard) |
| App data | `~/Library/Application Support/My Personal Assistant/data` (`JMC_DATA_DIR`): connection, jev, and relay DBs, agent logs, `.jmc-token` |
| Migration backups | `~/Library/Application Support/My Personal Assistant/backups/<timestamp>-pre-migration` (manifest of paths, sizes, hashes; secrets copied, never reported) |
| Logs | `~/Library/Application Support/My Personal Assistant/Logs/{backend,voice}.log` |

Secrets (`.env`, `auth.json`) are copied with mode `0600`. Keychain storage is **not** implemented:
Hermes reads these files directly, so moving them would mean changing Hermes' credential loader.

## Migration commands

```bash
"<app>/Contents/MacOS/MyPersonalAssistant" --migrate-hermes             # first copy; idempotent
"<app>/Contents/MacOS/MyPersonalAssistant" --sync-hermes                # refresh; refuses while legacy 8898 listens
"<app>/Contents/MacOS/MyPersonalAssistant" --plan-hermes                # list the files that would be copied
```

Rollback: the app falls back to the legacy home whenever no committed journal exists. To roll back,
move `Application Support/My Personal Assistant/hermes` aside, which is reversible. The previous
target is kept in `backups/` when `--sync-hermes` replaces it.

## Native integrations: what exists

| Requested | Status |
|---|---|
| Window hosting the dashboard (`WKWebView`) | Implemented. Only the loopback origin may navigate inside the view; other links open in the default browser. |
| Microphone permission | Partly. Entitlement `audio-input` and `NSMicrophoneUsageDescription` are present. The trusted origin is granted media capture. **Not exercised** end to end. |
| File picker | Implemented: `WKUIDelegate` open panel (`NSOpenPanel`). **Not exercised.** |
| Save / export | Implemented: download uses a native save panel (`NSSavePanel`), then reveals the file in Finder. **Not exercised.** |
| Finder reveal | Implemented for downloads and for the backend log. **Not exercised.** |
| Quick open | Partly. ⇧⌘O shows the assistant window. No global hotkey. |
| Menu bar | Implemented: show, restart, open in browser, open at login, log in Finder, quit. |
| Launch at login (SMAppService) | Implemented. **Not verified**: needs the installed, signed app in `~/Applications` and a GUI session. |
| Sleep/wake recovery | Implemented: `NSWorkspace.didWakeNotification` triggers a health recheck and reconnect. **Not verified**: the machine was not put to sleep. |
| Single instance | Verified (`flock`; second copy exits). |
| Close window keeps app running | Implemented; not separately exercised. |
| Quit stops only managed children | Verified for the backend (smoke test) and implemented for the voice child. |
| Notifications | **Not implemented.** |
| Keychain credentials | **Not implemented.** Credentials stay in Hermes `.env`/`auth.json` with `0600` permissions. |
| Clipboard | **Not implemented.** |
| Narrow native bridge | **Not implemented.** No `WKScriptMessageHandler` or user script is registered. No page receives native privileges. |
| Diagnostics | Partly. `/healthz` returns `homeFingerprint`, `dataFingerprint`, and `runtime`. No diagnostics bundle command. |
| Backup / restore / rollback | Partly. Migration writes a verified snapshot and keeps the previous target on sync. **No restore command.** |

## Supervision

- **Backend** (`BackendSupervisor.swift`): adopts a healthy backend already on the port and never
  stops an adopted one. Starts its own child on a free loopback port, records only that pid, and
  reaps an orphan only when the pid still runs this bundle's `server.py`. Backoff restarts, a
  15-second health watchdog, and a wake recheck.
- **Voice** (`VoiceSupervisor.swift`): starts after the backend is ready, only if the voice port is
  free and only from the bundle. It never adopts. It records its own pid and stops on quit.

## Known gaps and decisions for you

1. **Developer ID and notarization.** Needs a Developer ID Application certificate and a
   `notarytool` keychain profile. Neither exists here.
2. **Two-writer risk.** After migration, the source dashboard on 8898 (legacy home) and the
   packaged app (migrated home) keep separate state. Pick one as the daily home, or stop the legacy
   dashboard before `--sync-hermes`.
3. **8898 dashboard is down.** Its backend (PID 11838, started from the source checkout) stopped
   during this session. Its parent shell had exited, which probably caused it, but that is not
   proven. No command in this session targeted port 8898. Restart it with
   `./scripts/run-local-dev.sh` in the checkout, or open the installed app, which will start its
   own backend on 8898 when that port is free.
4. **Gateway status** in the profile list reads "running" without a gateway owned by the bundle (see Verified).
5. **Unimplemented integrations**: notifications, Keychain, clipboard, a narrow bridge, and a
   diagnostics command. Restore/rollback commands are missing.
6. **Not verified**: sleep/wake recovery, launch at login, file picker, save and Finder reveal,
   microphone capture, and the packaged voice reached from the dashboard UI.
7. **Local hook** blocks `rm -rf` in the build scripts (see Build).
