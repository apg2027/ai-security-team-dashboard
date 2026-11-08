# My Personal Assistant

This is an independent local copy of the Jarvis platform. It has its own Git repository, no GitHub remote, and no `.github` workflow directory. GitHub PR, CI, Azure deployment, and cloud rollback actions are disabled in this copy; local previews and local rehearsals stay on this machine.

## Run locally

From this folder, run:

```bash
./scripts/run-local-dev.sh
```

The dashboard binds to `127.0.0.1:8898`; its local voice service uses port `8768`.

## Hermes isolation

The app uses `~/.my-personal-assistant/hermes` as its dedicated `HERMES_HOME`, while reusing the installed Hermes executable and source checkout. On first launch, the bootstrap script copies Hermes configuration, profiles, memories, and local provider credentials from `~/.hermes`. It does not copy live databases, session history, logs, caches, the Hermes source checkout, or active gateway process files. The original `~/.hermes` is only read.

The dashboard does not start a Hermes gateway. Telegram dashboard access is disabled by default; set `JMC_NO_TELEGRAM=0` only if you intentionally want this copy to use the configured Telegram bot. The new app and service labels are separate from the original.

Set `HERMES_HOME`, `HERMES_SOURCE`, `JMC_REPOSITORY_PATH`, `JMC_DEVELOPMENT_DIR`, `JMC_PORT`, or `JMC_VOICE_PORT` before running the launcher to override the local defaults.