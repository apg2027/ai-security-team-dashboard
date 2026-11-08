# Spatial mode

Hand-tracking stage for the crew, missions and documents, ported from Alfred (`/Users/developer/alfred`,
its "holo" page). Open it from **Tools → Spatial mode** (`#spatial`). Camera, mouse and touch all work.
Nothing loads until it is opened; `loader.js` (about 3 KB) is the only file every page fetches.

## Files

| File | Role |
|---|---|
| `loader.js` | Lazy-loads CSS and scripts, mounts `holo.template.html` into `[data-view="spatial"] .spx-host`, unmounts on leaving |
| `spatial-api.js` | The adapter: Alfred API calls in, Jarvis calls out (below). Also stubs `AlfredChatRequests` and `__nexoraAgentChat` |
| `spatial.css` | Maps Alfred's tokens to Jarvis's, page frame, `?holo=1` embed rules |
| `hands.js`, `hands.css` | Camera, MediaPipe tracker, fingertip cursor, the small hand panel. Works on every page once on |
| `holo.js`, `holo-ring.js`, `holo-orbit.js`, `holo-missions.js`, `holo-docs.js`, `holo-archive.js`, `holo-vitals.js`, `holo-talk.js`, `holo-voice.js`, `holo-arcade.js`, `holo-breathe.js`, `holo.css` | Alfred's stage and cards, kept as close to the original as possible |

Server side: `spatial_health.py` and `nxplat.py` (machine telemetry), and routes in `server.py`:
`/spatial/*`, `/lib/mediapipe/*` (cached, 45 MB self-hosted tracker, no frame leaves the browser),
`/api/health`, `POST /api/content/save`, `/api/content/download`. All sit behind the token gate.

## Adapter mapping (Alfred → Jarvis)

| Alfred call | Jarvis |
|---|---|
| `/api/missions` | `/api/work`: swarms become missions, loose cards become one-card missions (4 s shared cache) |
| `/api/docs`, `/docs/read` | `/api/content`, `/api/content/read` (id is `shelf::file`) |
| `/api/docs/save`, `/docs/download` | `/api/content/save` (owner's `you` shelf), `/api/content/download` |
| `/api/health` | `spatial_health.current()` |
| `/api/chat`, `/chat/history` | `/api/chat/send`, `/api/chat/history` |
| `/api/chat/stream`, `/voice`, `/greeting`, `/transcribe` | same routes, agent key translated |
| tap an agent | opens Jarvis's own Talk / Chat widget on that agent |

### Mission buttons (approximations; Jarvis has no plan-approval step)

| Button | Does |
|---|---|
| Accept result | `complete` on each card in review |
| Send back | `changes` (request changes) with the note |
| Cancel | `archive` on each unfinished card |
| Approve plan, Replan | `unblock` on blocked cards |
| Stop | `block` on running cards |

## Known no-ops

Chat "forget" (Jarvis keeps one running conversation per agent); chat approvals; the Vitals "Open the
Health page" link (hidden); the per-agent voice-engine picker (maps to the one global engine, hidden unless
Piper voices exist).

## Dashboard card

Opens Jarvis in an iframe at `/?holo=1`. `index.html` sets `html.holo-embed` before first paint: no header,
skyline, intro, approval modal or Talk/Chat bar. The parent hands its fingertip to the frame.

## Notes

- Camera needs HTTPS or localhost.
- Tests: `test_spatial_server.py`, `test_spatial_ui.py`.
- Real-microphone voice inside Spatial is not covered by tests.
