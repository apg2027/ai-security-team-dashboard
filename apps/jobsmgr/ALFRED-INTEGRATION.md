# Original JobsMgr inside Alfred

This directory contains the existing JobsMgr frontend from the local Job Scout checkout at commit `122453b`. Its dashboard, styles, navigation and workflows are retained. Environment files, logs, deployment bundles and generated output were not imported.

Alfred mounts its static export under `/jobsmgr/`. Cockpit's Jobs Manager section loads `/jobsmgr/dashboard/` within the workspace. Next.js basePath keeps module navigation inside that path.

The module uses Alfred's session through `/api/admin/context`; it does not run Firebase/Auth0 sign-in or read cached provider tokens. API calls use `/api/jobsmgr/v1` and are authenticated and signed by Alfred's gateway. The module does not disable Alfred's public sign-in.

Build: `NEXT_PUBLIC_BASE_PATH=/jobsmgr npm run build` from this directory. The gateway Dockerfile builds and packages the same export.

Migration acceptance requires the original dashboard and navigation to match the source UI, followed by API parity across jobs, network, pipeline, documents, coaching, profile/settings and discovery. The older gateway/backend route allowlists currently cover only the simplified integration. Unsupported routes must be migrated and verified before reporting full functional parity; no fabricated data or entitlement bypass should conceal missing endpoints.

Social Scout and Trip Pilot follow the same integration principle: reuse the existing application, adapt its session and transport, and preserve its workflows. Trip Pilot currently exposes terminal tools, so a web surface is required for those same tools.

The original dashboard's analytics summary/events, scan history, billing status, referral stats, connection insights, job contacts/resume analysis, reminder CRUD and communication logging now have explicit method/path entries in both the gateway and the JobScout backend branch `codex/alfred-original-workspace-api`. Communication logging does not send email. Backend and gateway releases must both be installed before these operations work. Discovery scan permit acquisition (`POST /scan/begin`), per-board execution (`POST /scan/discover/{board}`), status polling (`GET /scan/status/{scan_id}`), scan log commit (`POST /scan/commit`), and scoring (`POST /scan/score`, `POST /scan/rescore`) are wired to rate-limited permits; global enrich stays disabled and application submission remains behind exact human approval. The imported Auth0 extension-token panel was removed because Alfred does not export provider tokens. Collection API URLs use the backend's canonical trailing slash to prevent browser redirects to private hostnames.

CI builds the original frontend and retains its static export as a review artifact. This artifact is not a hosted preview and requires Alfred's authenticated gateway for live API use.
