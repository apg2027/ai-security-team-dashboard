# Scylax connection workflows compared with Alfred

Reference: ~/Alfred/server/integrations.py, composio_integrations.py,
composio_catalogue.py, composio_runtime.py, wingman_bridge.py, wingman_plugin,
agent_bridge.py and dashboard.html, reviewed 6 November 2026.
Target: ~/Desktop/jarvis-source/app. Scylax retains its existing Control UI.

The five initial services are configured: GitHub, Google Calendar, Notion,
Obsidian and Gmail. Slack is excluded at the owner's request.

| Workflow | Implementation |
| --- | --- |
| Dedicated connection cards | Existing Control → Integrations scenario cards and detail panels |
| Composio setup | Install CLI, sign in, refresh status, and sign out of the shared CLI |
| Live app catalogue | Search current toolkits; select an app without granting account or agent access |
| Account authentication and selection | Local Composio CLI; account-specific OAuth links and status refresh |
| Disconnect shared account | Explicit account-specific removal, with local grants withdrawn first; distinct from Remove from Scylax |
| Agent setup | Active accounts assigned to named Hermes profiles, with native MCP tools and guidance |
| Permissions | Read only, approval for changes, or full access per connection |
| Browsing | Repositories/issues/PRs, calendars/events, Notion pages, vault notes, Gmail summaries |
| Service actions | Discover provider actions, inspect schemas, prepare arguments, and submit requests |
| Owner approval | Action review list with readable fields, approve/reject, status and result history |
| Full access | Assigned agents may execute their requested actions immediately when explicitly enabled |
| Obsidian changes | Version-checked note creation/update and archive, with backups |
| Pause/remove | Rechecked by tools on each call; profile MCP entry removed when unused |
| Direct CLI policy | Managed pre-tool hook routes direct Composio shell calls to the scoped tools |
| Uncertain action results | Persist executing before invocation; never replay a handled request |
| Wingman setup | Alfred's access selector → Pair Wingman → Copy pairing code → CLI connect flow; automatic crew registration, immediate access updates and Disconnect Wingman |
| Wingman paired browser | Ten-minute one-use pairing code, device authentication, automatic pairing/relay status, access changes and disconnect |
| Browser relay outcomes | One dispatch per job; expired dispatched work becomes uncertain and is never requeued |

Initial assignments:

- GitHub: Scylax, Dev, Research — approval for changes.
- Calendar: Scylax, Assistant — approval for changes.
- Notion and LLM Wiki: all four agents — approval for changes.
- Gmail: Scylax, Assistant — read only by default. The owner can enable approval
  for changes or full access in the connection panel.

Mail and Calendar remain restricted to Scylax and Assistant. New conversations
load the installed tools. Existing conversations and history are preserved.
Configuration backups are in app/data/file-backups. The managed skill lives at
skills/scylax/connected-integrations in each profile. Other MCP entries and hooks
are retained. Legacy Scylax MCP identifiers are migrated to scylax-connections.

Actions are bound to a specific account, agent, payload and connection state.
Permission/account changes invalidate pending approval. Requests expire after one
hour. Duplicate submissions with the same canonical arguments return the existing
request. Execution state is committed in SQLite before a remote invocation.
Timeouts/failures without a confirmed result are marked uncertain and cannot be
replayed. Check the provider before preparing a different request.

The connection bridge enforces its own grants. Existing user-level shell access,
other integrations and provider OAuth scopes retain their own access; this is not
host-wide credential isolation. Removing from Scylax does not revoke a shared
Composio account. Obsidian uses the local LLM Wiki vault on this Mac; Alfred's
remote relay is not needed for this local connection. Online services use Composio
rather than Alfred's separately configured native GitHub App/Key Vault OAuth.

Validation: 64 isolated regression tests cover grants, vault boundaries, profile
rollback, OAuth URLs, cross-origin changes, read and action permissions, one-use
approval, rejection, expiry, changed accounts/access, duplicate requests, uncertain
outcomes, full access, note versions and CLI routing. Live schema/discovery checks
passed for GitHub, Calendar and Notion. The connection MCP process lists seven
native tools. Chrome checked real account assignments, action search and forms,
real local staging/rejection, a mocked approve response, and mobile rendering.
Remote writes were mocked; no messages, issues, events or pages were created as
implementation tests. Vault write/archive tests used temporary folders.

Local state: app/data/connections.json and app/data/connection-actions.db. Action
requests may contain message/note content; the SQLite file is mode 0600. Credentials
remain in Composio's existing store and are not copied to profiles or the browser.
Run regression checks from app with `python3 -m unittest discover`.

## Additional setup parity

Composio's card contains live toolkit search, app selection, CLI installation,
sign-in/sign-out and links to each service's account settings. A selected app is
persisted without accounts or agent grants. Its Explore tab supports discovered
read operations; changes use the existing one-use approval queue. Read operations
follow Alfred's GET/FETCH/LIST/SEARCH/READ/FIND/RETRIEVE/QUERY/CHECK action-prefix
classification. Explicit Disconnect account revokes the chosen shared Composio
account; Remove from Scylax only withdraws this app's assignments. Setup commands
accept the current CLI's plain-text success output. Credentials remain in the
shared CLI store, never in the browser or profile configuration.

Wingman v2.0 now starts directly with Alfred's read/control access choice and Pair
Wingman button. Creating a code grants no access. Successful device pairing
registers the crew's browser tools automatically; changing paired access saves
immediately, and Disconnect Wingman revokes the device and managed tools. The
panel polls status without discarding an unused pairing code. There are no local
bridge, port, agent-checkbox or Save controls in this setup. Existing local bridge
runtime support is retained for previously configured clients.

Pairing follows Alfred's existing v1 relay contract and uses one shared browser
lane. It does not implement or advertise Alfred's optional
native v2 model routing, Key Vault runtime identity or multi-model isolation.
The current Wingman CLI requires an HTTPS dashboard origin for remote pairing.
Code generation remains available on the local dashboard; the instructions on
HTTP ask for its HTTPS origin instead of suggesting an unusable HTTP command.

Device tokens and pairing codes are stored only as hashes in the private relay
database. Pairing codes expire in ten minutes and can be exchanged once. Device
poll/result endpoints authenticate the paired device independently of dashboard
login. Operator setup endpoints retain the dashboard's authentication and
cross-origin checks. Pausing, removing, changing access or disconnecting prevents
new dispatches. Already-dispatched work becomes uncertain when its grants change
or it expires, and is never requeued. Jobs and results are retained for one day.

Browser validation: desktop (1440px) and mobile (390px) navigation, cards, live
catalogue search, app selection, generated read forms, read-only controls and
the complete pairing → detected device → immediate access update → DELETE
disconnect UI sequence. Account changes, app selection, reads and browser pairing are
mocked in the UI suite; real catalogue discovery is read-only. Backend relay tests
exchange a real local code and token and pass fixture results through the queue,
without invoking any browser action. Run `node test_connections_ui.cjs` with
Playwright available; PLAYWRIGHT_MODULE and CHROMIUM_PATH can select existing
local installations. An HTTP integration test also exchanges a pairing code,
verifies automatic MCP registration in a temporary profile, changes paired
access, disconnects without a request body, and verifies the managed MCP entry
is removed while existing tools are preserved. Device authentication and
cross-origin rejection are exercised through the real request handler. All
profile, pairing and credential changes in that test use temporary files.
No live device was paired and no remote write or shared credential change was
performed.
