# SCYLAX desktop app

The native macOS window displays the source dashboard at `http://127.0.0.1:8898/`. The source checkout at `~/Desktop/ai-security-team-dashboard` is the single source of code and dashboard data. Opening the app attaches to the healthy source server if it is already running. If port 8898 is free, the app starts `scripts/run-local-dev.sh` from that checkout and monitors it. Set `MPA_BACKEND_ROOT` to use another checkout. The launcher also accepts the previous checkout path for existing installations. The bundle identifier, application support directory and Hermes runtime paths retain their existing values so app data remains available.

The desktop app does not start a bundled backend, voice service, or Hermes gateway. It does not use ports 8911 or 8931. The source launcher owns the local gateway on 8643; the original Hermes gateway on 8642 is separate.

## Build and install

```bash
macos/scripts/build-app.sh
```

The signed zip is written to `macos/build/`. Quit the installed app before replacing it, then extract the new zip into `~/Applications`. The app bundle contains the Swift window and icon only; all dashboard code stays in the source checkout. The build script removes its loose `.app` to avoid a second Launchpad entry. Set `MPA_KEEP_BUILD_APP=1` when a loose build is needed for testing.

The app verifies that an existing listener on 8898 reports `runtime: source` and the fingerprints of the expected Hermes home and source data directory. It will not use a different listener or stop a process it did not start. If the app started the source server itself, quitting the app stops that server. Its own window reconnects after a source server restart.

The app uses the same dashboard data, agents, and model configuration as the browser page on 8898. Browser and `WKWebView` local storage are separate, so purely local display preferences may need to be set in each view.

GitHub repository: [AIfactory1011/ai-security-team-dashboard](https://github.com/AIfactory1011/ai-security-team-dashboard) (private).
