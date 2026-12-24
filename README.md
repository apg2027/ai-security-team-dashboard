# AI Security Team Dashboard

This is an independent local copy of the Jarvis platform, hosted in the public [`apg2027/ai-security-team-dashboard`](https://github.com/apg2027/ai-security-team-dashboard) GitHub repository. It has no `.github` workflow directory. GitHub PR, CI, Azure deployment, and cloud rollback actions are disabled in this copy; local previews and local rehearsals stay on this machine.

## Run locally

From this folder, run:

```bash
./scripts/run-local-dev.sh
```

The dashboard binds to `127.0.0.1:8898`; its local voice service uses port `8768`.

The installed macOS desktop app opens this same 8898 dashboard. It attaches to an existing source server or starts this launcher when 8898 is free, without creating a second dashboard or Hermes gateway. See [macOS app](macos/README.md).

## Hermes isolation

The app uses `~/.my-personal-assistant/hermes` as its dedicated `HERMES_HOME`, with its own Hermes source copy and dependency environment. On first launch, setup copies configuration, profiles, memories, and local provider credentials from `~/.hermes`, then initializes the dedicated runtime. It excludes live databases, session history, active gateway files, and the original install metadata. The original `~/.hermes` is only read. Chat and new embedded terminal sessions both select `scripts/local-bin/hermes`.

Opening the local dashboard starts or reuses its dedicated Hermes gateway through `hermes gateway ensure`. While the backend is open, a watchdog checks every 10 seconds and restarts a missing gateway. Failed recovery attempts back off from 2 to 60 seconds. The dashboard shows one toast when a previously observed local gateway crashes and another after recovery, without replaying old incidents on a new tab. Closing the backend stops the watchdog; it does not stop a reused gateway. Its API uses `127.0.0.1:8643`; the original Hermes gateway keeps port `8642`. Every check refuses another Hermes home, another API port, or enabled local Telegram/Slack/Discord connections, so copied bot credentials cannot compete with the original gateway. Preview runs do not use this source watchdog. No system gateway service is installed or replaced.

Set `HERMES_HOME`, `HERMES_SOURCE`, `JMC_REPOSITORY_PATH`, `JMC_DEVELOPMENT_DIR`, `JMC_PORT`, or `JMC_VOICE_PORT` before running the launcher to override the local defaults.
