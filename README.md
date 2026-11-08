# My Personal Assistant

This is an independent local copy of the Jarvis platform. It has its own Git repository, no GitHub remote, and no `.github` workflow directory. GitHub PR, CI, Azure deployment, and cloud rollback actions are disabled in this copy; local previews and local rehearsals stay on this machine.

## Run locally

From this folder, run:

```bash
./scripts/run-local-dev.sh
```

The dashboard binds to `127.0.0.1:8898`; its local voice service uses port `8768`.

## Hermes isolation

The app uses `~/.my-personal-assistant/hermes` as its dedicated `HERMES_HOME`, with its own Hermes source copy and dependency environment. On first launch, setup copies configuration, profiles, memories, and local provider credentials from `~/.hermes`, then initializes the dedicated runtime. It excludes live databases, session history, active gateway files, and the original install metadata. The original `~/.hermes` is only read. Chat and new embedded terminal sessions both select `scripts/local-bin/hermes`.

The dashboard does not start a Hermes gateway. Telegram dashboard access is disabled by default; set `JMC_NO_TELEGRAM=0` only if you intentionally want this copy to use the configured Telegram bot. The new app and service labels are separate from the original.

Set `HERMES_HOME`, `HERMES_SOURCE`, `JMC_REPOSITORY_PATH`, `JMC_DEVELOPMENT_DIR`, `JMC_PORT`, or `JMC_VOICE_PORT` before running the launcher to override the local defaults.
