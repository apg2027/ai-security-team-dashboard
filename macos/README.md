# SCYLAX - AI Security Dashboard: native macOS app

A SwiftUI app that hosts the dashboard in a `WKWebView`. It runs a packaged backend (pinned Python, locked Hermes
dependencies, the Piper voice engine, the mail, calendar and GitHub pollers, and Telegram support) from inside the
signed bundle. Data lives under `~/Library/Application Support/My Personal Assistant`.

Repository: [AISWFACTORY/my-personal-assistant](https://github.com/AISWFACTORY/my-personal-assistant) (private). There are no `.github/` workflows, so merging deploys nothing; the app is built and installed locally with `macos/scripts/build-app.sh`. Azure deploys are refused unless `JMC_ALLOW_AZURE_DEPLOY=1`.

## Status

| Stage | Status |
|---|---|
| Signed | Apple Development identity, hardened runtime, nested code signed inside-out. |
| Notarized | No. Needs a Developer ID Application certificate and a notarytool profile. |
| Installed | `~/Applications/SCYLAX - AI Security Dashboard.app`. Open this copy: old `.rollback-*` copies can be launched by mistake and have fewer features. |

## Build

```bash
macos/scripts/build-app.sh      # Swift release build, runtime, bundle, nested signing, zip + manifest
```

The zip in `macos/build/` is the output. The script then removes the loose `.app` from `macos/build/`, which otherwise
shows up in Launchpad and Spotlight as a second copy. Set `MPA_KEEP_BUILD_APP=1` to keep it. To install, quit the app and move the installed copy to the Trash (unzipping over
it merges old files into the bundle and breaks its signature), then:

```bash
ditto -x -k macos/build/My-Personal-Assistant-<version>-<build>-<commit>.zip ~/Applications
```

`macos/scripts/smoke-test.sh` was written before packaged port ranges and needs updating: packaged builds ignore
`MPA_PORT`, so it cannot pass as written. `macos/scripts/verify_maintenance.py <binary> <scratch-dir>` exercises backup,
restore, rollback and crash recovery on scratch folders only.

The build number and commit come from git, but its dirty check only looks under `macos/`, although `app/` and `personal/`
are bundled too.

## Processes and ports

| Process | Supervisor | Port |
|---|---|---|
| Backend (`server.py`) | `BackendSupervisor` | First free in 8911-8920 |
| Voice (Piper) | `VoiceSupervisor` | First free in 8921-8930 |
| Hermes gateway (Telegram, scheduled jobs, voice turns) | `GatewaySupervisor` | First free in 8931-8940 |

The app never adopts or stops a process it did not start, and never uses port 8898. Children prove who they are with an
HMAC challenge, and are stopped by kernel identity (pid, start time, executable, argv). When the backend receives SIGTERM it
stops everything it started, so a reply, poller or terminal does not outlive the app. A SIGKILL cannot run that step.

Voice turns go to the running gateway because a new packaged Hermes process recompiles its Python on every start (about 13
seconds before the first word). `GatewaySupervisor` replaces the API port and keys in `.env` and turns on
`platforms.api_server.enabled` at every launch. The backend identifies the far end of each connection from the kernel's
connection table and sends the key and text only on that socket. With no gateway, or a failed check, the turn uses the CLI.

## The sealed bundle

Nothing may change inside the bundle at run time, or its signature breaks. Runtime folders are read-only, helpers set
`sys.dont_write_bytecode`, and settings go to the data folder (`_state_path` in `server.py`). Hermes launches MCP servers and
hooks with a filtered environment, so those helpers import `packaged_env.py` to find the bundled libraries and data folder.

## Telegram

The gateway stays off until a bot is set up for this app, so a token copied from another Hermes install is never used.

```bash
python3 macos/scripts/set-telegram-token.py
```

The script takes the token at a hidden prompt, confirms it with Telegram, and refuses the original Hermes bot. It sets
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALLOWED_USERS`, turns off the copied API server (its port belongs to the original
Hermes), backs up the old files, and writes `gateway-enabled`. Quit and reopen the app afterwards. The bot answers only while
the app is open. `JMC_NO_TELEGRAM` stays on: it controls the dashboard's own mirroring and topic tools, not the bot.

## Local server protections

Loopback has no login, so `Handler._refused_as_foreign` refuses any Host other than loopback (DNS rebinding) and any
state-changing request from another origin (cross-site forgery). Wingman's device routes are exempt and authenticate themselves.

## Native bridge

`window.mpa.call(action, args)` is limited to the trusted origin and main frame. Allowed actions: `platform`,
`clipboard.write`, `keychain.set`, `keychain.delete` (only the `elevenlabs` account), and `notify`. Page script cannot read the
Keychain or clipboard. `BridgeSelfTest` still lists the removed actions and the `selftest` account, so expect refusals there.

## Data window

Back Up, Restore and Roll Back run from the app. Restore and Roll Back stop the backend, voice and gateway, swap the data,
then start them again, whether or not the operation worked. Each keeps a rollback point. A restore interrupted mid-swap is
undone at the next launch, before anything reads the data.

## Data layout

| Item | Location |
|---|---|
| Runtime | `Contents/Resources/runtime/` (`python/`, `site-packages/`, `backend/`) |
| Hermes home | `Application Support/My Personal Assistant/hermes` |
| App data, settings, poller caches | `.../data` (`JMC_DATA_DIR`; pollers in `.../data/personal`) |
| Logs | `.../Logs/{backend,voice,gateway}.log`, and `.../hermes/logs/` |

The 8898 source dashboard uses `~/.my-personal-assistant/hermes` and keeps separate state.

## Verified on the installed build

Launch, stability past the readiness window, quit and relaunch with no orphaned process; seal valid after real use; Gmail,
Calendar and GitHub reads; a real Telegram message and reply; connection helpers for all four agents; voice output, and voice
surviving a backend crash; refused rebinding and cross-site requests; a running worker stopped on quit; backup, restore,
rollback and crash recovery on scratch data (`verify_maintenance.py`).

## Not verified

- Clicking Restore and Roll Back in the window on real data, and recovery at launch from a real interrupted restore.
- Quitting during a real agent reply (a running background worker was used instead).
- The bridge changes through the running page.
- File picker, save panel, Finder reveal.

## Known gaps

1. Notarization.
2. Two writers: the 8898 dashboard and this app keep separate state.
3. The voice child has no crash watchdog.
4. The agent hooks read the text of tool calls, so an agent with a shell can still disguise a command. They are not a
   complete boundary. The packaged agents also run `~/.hermes/agent-hooks/tools-lock.sh` from the original Hermes install.
5. Dashboard Telegram topics rely on `gateway.profile_routes`; the dashboard's own topic tools are off.
