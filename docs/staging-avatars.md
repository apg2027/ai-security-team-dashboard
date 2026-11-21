# Restore custom agent avatars on Azure staging

`app/data` is private and excluded from Git and the Docker build context. The
agent configuration sync transfers profile and model settings. Custom avatars
need a separate transfer. The staging dashboard already supports authenticated
avatar uploads and snapshots them from its runtime data directory into the
dedicated `dashboard-state` Azure Files share. A staging startup restores that
snapshot.

After approval to upload the 17 portraits, run these commands from the root of
the reviewed avatar-tools checkout. Use the original local dashboard checkout
for the private input files. Keep its `staging-access.json` at mode `0600`.

```bash
AVATAR_INPUT=/Users/developer/Desktop/my-personal-assistant/app/data
rtk python3 scripts/sync-staging-avatars.py check --source "$AVATAR_INPUT/avatars/agents"
rtk python3 scripts/sync-staging-avatars.py apply --source "$AVATAR_INPUT/avatars/agents" \
  --access-file "$AVATAR_INPUT/staging-access.json"
```

`check` validates all 17 PNGs offline. `apply` sends missing PNGs to the fixed
HTTPS hostname for `mpa-dashboard-staging` and verifies every input against the
live portrait map and served image bytes. It reads the dashboard machine token
from the private JSON file and passes it in the `X-Auth-Token` header. The tool
only selects PNGs inside the explicit agent directory. No image build, revision
restart, or gateway change is needed.

The upload uses one request per portrait. Keep other staging portrait edits and
revision rollouts idle during the upload because the endpoint offers no
conditional write. If an upload is interrupted, run `apply` again. It skips
matching portraits and stops before uploading if it finds a different staging
portrait. Resolve any conflict with the staging owner before retrying.
The existing snapshot copies files without mirroring deletions. Withdrawing an
uploaded portrait also requires removing its saved staging copy. Staging serves
versioned portrait URLs with `Cache-Control: public`. Any shared HTTP cache on
this host needs to bypass authenticated portrait responses.

After at least one successful staging snapshot following the upload, verify the
saved copies. Snapshots run roughly every 25 seconds and on graceful shutdown.
`verify-share` uses an Azure CLI login authorized to read Azure Files over REST
with backup intent on the dedicated share, such as a share-scoped Storage File
Data Privileged Reader role. It checks the exact PNGs under
`state/dashboard/avatars/agents` and removes its private temporary copies.

```bash
rtk python3 scripts/sync-staging-avatars.py verify-share --source "$AVATAR_INPUT/avatars/agents"
```

At the next scheduled staging revision change, recheck the restored portraits
without uploading anything.

```bash
rtk python3 scripts/sync-staging-avatars.py verify-live --source "$AVATAR_INPUT/avatars/agents" \
  --access-file "$AVATAR_INPUT/staging-access.json"
```
