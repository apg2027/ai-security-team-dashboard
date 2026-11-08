#!/bin/bash
set -e

echo "[jarvis-entrypoint] Initializing Jarvis + Hermes container..."

PERSISTENT_DATA="${PERSISTENT_DATA:-/opt/data}"
RUNTIME_HOME="/root/.hermes"

# Allow running Hermes gateway as root inside this supervised container
export HERMES_ALLOW_ROOT_GATEWAY=1
export HERMES_DOCKER_EXEC_AS_ROOT=1
export HERMES_ACCEPT_HOOKS=1
export JMC_HERMES_BIN="/opt/hermes/.venv/bin/hermes"
export JMC_HERMES_PYTHON="/opt/hermes/.venv/bin/python"
export GOOGLE_APPLICATION_CREDENTIALS="${GOOGLE_APPLICATION_CREDENTIALS:-/mnt/secrets/wif-config}"
export GOOGLE_CLOUD_PROJECT="${GOOGLE_CLOUD_PROJECT:-project-85d4c779-d4d5-4982-b34}"

# Seed scoped .env files with Vertex / Azure credentials for multiplexing mode
echo "[jarvis-entrypoint] Seeding profile secret scopes for Vertex auth..."
/opt/hermes/.venv/bin/python -c '
from pathlib import Path
import os, shutil

keys = {
    "VERTEX_CREDENTIALS_PATH": "/mnt/secrets/wif-config",
    "VERTEX_PROJECT_ID": "project-85d4c779-d4d5-4982-b34",
    "GOOGLE_APPLICATION_CREDENTIALS": "/mnt/secrets/wif-config",
    "GOOGLE_CLOUD_PROJECT": "project-85d4c779-d4d5-4982-b34",
    "AZURE_CLIENT_ID": "77fd727d-6e43-45f5-9b23-83983138a52a",
    "HERMES_VERTEX_AZURE_RESOURCE": "api://ba40a393-2920-491d-9f92-eb8428cc58c9",
    "GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES": "1",
}
if os.environ.get("GOOGLE_TTS_API_KEY", "").strip():
    keys["GOOGLE_TTS_API_KEY"] = os.environ["GOOGLE_TTS_API_KEY"].strip()

persistent_home = Path(os.environ.get("PERSISTENT_DATA", "/opt/data"))
targets = []
if persistent_home.is_dir():
    targets.append(persistent_home / ".env")
    profiles_dir = persistent_home / "profiles"
    if profiles_dir.is_dir():
        for p in profiles_dir.iterdir():
            if p.is_dir():
                targets.append(p / ".env")

for target in targets:
    lines = []
    existing_keys = set()
    if target.exists():
        for line in target.read_text(encoding="utf-8-sig", errors="ignore").splitlines():
            k, sep, v = line.partition("=")
            k_clean = k.strip()
            if sep and k_clean in keys:
                existing_keys.add(k_clean)
                lines.append(f"{k_clean}={keys[k_clean]}")
            else:
                lines.append(line)
    for k, v in keys.items():
        if k not in existing_keys:
            lines.append(f"{k}={v}")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("\n".join(lines) + "\n", encoding="utf-8")
    try:
        os.chmod(target, 0o600)
    except OSError:
        pass
    print(f"[jarvis-entrypoint] Synced secrets into {target}")

jev_val = os.environ.get("JMC_JEV_KEY_VALUE", "").strip()
if jev_val:
    jev_path = Path("/root/.jarvis-secrets/jev.key")
    jev_path.parent.mkdir(parents=True, exist_ok=True)
    jev_path.write_text(jev_val, encoding="utf-8")
    try:
        os.chmod(jev_path.parent, 0o700)
        os.chmod(jev_path, 0o600)
    except OSError:
        pass
    print("[jarvis-entrypoint] Seeded /root/.jarvis-secrets/jev.key")

conn_src = persistent_home / "jmc-data" / "connections.json"
conn_dst = Path("/opt/jarvis/app/data/connections.json")
if conn_src.is_file() and not conn_dst.exists():
    conn_dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(conn_src, conn_dst)
    print("[jarvis-entrypoint] Seeded /opt/jarvis/app/data/connections.json from persistent storage")

# Restore cached personal comms and github states across deployments
for cache_name in ["comms-cache.json", "github-cache.json"]:
    c_src = persistent_home / "jmc-data" / cache_name
    c_dst = Path(f"/opt/jarvis/personal/{cache_name}")
    if c_src.is_file() and not c_dst.exists():
        c_dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(c_src, c_dst)
            print(f"[jarvis-entrypoint] Seeded {c_dst} from persistent storage")
        except OSError:
            pass

composio_data = persistent_home / "composio-data"
composio_data.mkdir(parents=True, exist_ok=True)
root_composio = Path("/root/.composio")
root_composio.mkdir(parents=True, exist_ok=True)

# Restore persistent Composio credentials
if composio_data.is_dir():
    for f in composio_data.glob("*.json"):
        try:
            shutil.copy2(f, root_composio / f.name)
            print(f"[jarvis-entrypoint] Seeded /root/.composio/{f.name} from persistent storage")
        except OSError:
            pass

# Ensure composio binary is linked to /usr/local/bin and /root/.local/bin
bin_targets = [Path("/usr/local/bin/composio"), Path("/root/.local/bin/composio")]
for b in [Path("/usr/local/bin/composio"), Path("/root/.composio/composio"), Path.home() / ".composio" / "composio"]:
    if b.is_file():
        for target in bin_targets:
            if not target.is_file() and not target.is_symlink():
                try:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.symlink_to(b)
                except OSError:
                    pass
        break

# Optional automatic login via env var if not already logged in
c_key = (os.environ.get("COMPOSIO_USER_API_KEY") or os.environ.get("COMPOSIO_API_KEY") or "").strip()
if c_key and not (root_composio / "user_data.json").is_file():
    print("[jarvis-entrypoint] Performing Composio user login with API key...")
    try:
        import subprocess
        c_bin = shutil.which("composio") or "/usr/local/bin/composio"
        subprocess.run([c_bin, "login", "--user-api-key", c_key, "--yes", "--no-skill-install"],
                       timeout=30, check=False)
        for f in root_composio.glob("*.json"):
            try:
                shutil.copy2(f, composio_data / f.name)
            except OSError:
                pass
    except Exception as e:
        print(f"[jarvis-entrypoint] Warning: composio login failed: {e}")
'

# Setup local high-performance runtime home backed by persistent volume
export HERMES_HOME="$RUNTIME_HOME"
mkdir -p "$RUNTIME_HOME/logs"

# Start Jarvis Mission Control server immediately so port 8900 & /healthz respond right away
echo "[jarvis-entrypoint] Starting Jarvis Mission Control server on port ${JMC_PORT:-8900}..."
/opt/hermes/.venv/bin/python /opt/jarvis/app/server.py &
SRV_PID=$!
echo "[jarvis-entrypoint] Jarvis server started with PID $SRV_PID"

echo "[jarvis-entrypoint] Initializing local runtime environment from $PERSISTENT_DATA..."
/opt/hermes/.venv/bin/python -c '
from pathlib import Path
import os, sys, shutil, sqlite3, glob, yaml, time

t0 = time.time()
persistent = Path(os.environ.get("PERSISTENT_DATA", "/opt/data"))
runtime = Path("/root/.hermes")
runtime.mkdir(parents=True, exist_ok=True)
(runtime / "logs").mkdir(exist_ok=True)

if persistent.is_dir():
    print(f"[jarvis-entrypoint] Restoring runtime state from {persistent}...")

    # Root config and identity files to restore
    root_files = [
        "config.yaml", "auth.json", ".env", "SOUL.md",
        "channel_directory.json", "install_id", "shell-hooks-allowlist.json"
    ]
    for fn in root_files:
        src = persistent / fn
        if src.is_file():
            try:
                shutil.copy2(src, runtime / fn)
            except OSError as e:
                print(f"[jarvis-entrypoint] Warning copying {fn}: {e}")

    # Memories (user notes only, not heavy bundled trees)
    s_mem = persistent / "memories"
    if s_mem.is_dir():
        d_mem = runtime / "memories"
        d_mem.mkdir(parents=True, exist_ok=True)
        for mf in s_mem.glob("*.md"):
            try: shutil.copy2(mf, d_mem / mf.name)
            except OSError: pass

    # Cron executions database (if present)
    s_cron_db = persistent / "cron" / "executions.db"
    if s_cron_db.is_file():
        d_cron = runtime / "cron"
        d_cron.mkdir(parents=True, exist_ok=True)
        try: shutil.copy2(s_cron_db, d_cron / "executions.db")
        except OSError: pass

    # Root SQLite databases: restore cleanly
    db_names = [
        "state.db", "shared-state.db", "projects.db",
        "kanban.db", "response_store.db", "runs_idempotency.db"
    ]
    for dbn in db_names:
        src = persistent / dbn
        dst = runtime / dbn
        if src.is_file():
            try:
                shutil.copy2(src, dst)
            except OSError as e:
                print(f"[jarvis-entrypoint] Warning copying {dbn}: {e}")

    # Restore specialist profiles
    src_profiles = persistent / "profiles"
    if src_profiles.is_dir():
        for pdir in src_profiles.iterdir():
            if pdir.is_dir():
                target_p = runtime / "profiles" / pdir.name
                target_p.mkdir(parents=True, exist_ok=True)
                for pfn in ["config.yaml", "SOUL.md", ".env", "shell-hooks-allowlist.json"]:
                    psrc = pdir / pfn
                    if psrc.is_file():
                        try:
                            shutil.copy2(psrc, target_p / pfn)
                        except OSError:
                            pass
                pdb = pdir / "state.db"
                if pdb.is_file():
                    try:
                        shutil.copy2(pdb, target_p / "state.db")
                    except OSError:
                        pass
                psub_mem = pdir / "memories"
                if psub_mem.is_dir():
                    target_sub = target_p / "memories"
                    target_sub.mkdir(parents=True, exist_ok=True)
                    for mf in psub_mem.glob("*.md"):
                        try: shutil.copy2(mf, target_sub / mf.name)
                        except OSError: pass

# Ensure stale locks, pids, socks, and gateway_state are cleared from local runtime
for p in runtime.glob("*.lock"):
    try: p.unlink()
    except OSError: pass
for p in runtime.glob("*.pid"):
    try: p.unlink()
    except OSError: pass
for p in runtime.glob("*.sock"):
    try: p.unlink()
    except OSError: pass
for p in runtime.glob("profiles/*/*.lock"):
    try: p.unlink()
    except OSError: pass
gw_state = runtime / "gateway_state.json"
if gw_state.is_file():
    try: gw_state.unlink()
    except OSError: pass

# Configure WAL mode and auto-accept hooks for all profiles
allowlist_content = "[\"/opt/hermes/.venv/bin/python /opt/jarvis/app/connection_guard.py\"]"
targets = [runtime] + [p for p in (runtime / "profiles").glob("*") if p.is_dir()]
for d in targets:
    # 1. Allowlist
    al_file = d / "shell-hooks-allowlist.json"
    al_file.write_text(allowlist_content, encoding="utf-8")
    try:
        os.chmod(al_file, 0o600)
    except OSError:
        pass

    # 2. Config YAML
    cfg_file = d / "config.yaml"
    cfg = {}
    if cfg_file.is_file():
        try:
            with open(cfg_file, "r", encoding="utf-8") as f:
                cfg = yaml.safe_load(f) or {}
        except Exception:
            cfg = {}
    cfg["hooks_auto_accept"] = True
    if "database" not in cfg or not isinstance(cfg["database"], dict):
        cfg["database"] = {}
    cfg["database"]["journal_mode"] = "wal"
    with open(cfg_file, "w", encoding="utf-8") as f:
        yaml.safe_dump(cfg, f, default_flow_style=False)

# Convert all local sqlite databases to WAL mode
dbs = glob.glob(f"{runtime}/*.db") + glob.glob(f"{runtime}/profiles/*/*.db")
for db in dbs:
    try:
        with sqlite3.connect(db) as conn:
            conn.execute("PRAGMA journal_mode = WAL;")
    except Exception as e:
        print(f"[jarvis-entrypoint] Warning: could not enable WAL on {db}: {e}")

elapsed = time.time() - t0
print(f"[jarvis-entrypoint] Local runtime configured in {elapsed:.2f}s ({len(dbs)} databases active in WAL mode).")
'

# Start Hermes gateway in background with --replace to reclaim runtime lock
echo "[jarvis-entrypoint] Starting Hermes gateway daemon under $HERMES_HOME..."
/opt/hermes/.venv/bin/python -m hermes_cli.main --profile default gateway run --replace >> "$HERMES_HOME/logs/gateway-stdout.log" 2>> "$HERMES_HOME/logs/gateway-stderr.log" &
GW_PID=$!
echo "[jarvis-entrypoint] Hermes gateway started with PID $GW_PID"

# Verify Hermes gateway is healthy
GW_READY=0
for i in $(seq 1 40); do
    if [ -f "$HERMES_HOME/gateway_state.json" ] && kill -0 "$GW_PID" 2>/dev/null; then
        echo "[jarvis-entrypoint] Gateway state verified (PID $GW_PID)."
        GW_READY=1
        break
    fi
    if ! kill -0 "$GW_PID" 2>/dev/null; then
        set +e
        wait "$GW_PID" 2>/dev/null
        GW_STATUS=$?
        echo "[jarvis-entrypoint] FATAL: Hermes gateway (PID $GW_PID) died during initialization (exit $GW_STATUS)!"
        tail -n 40 "$HERMES_HOME/logs/gateway-stderr.log" 2>/dev/null || true
        exit "$GW_STATUS"
    fi
    sleep 0.5
done

if [ "$GW_READY" -ne 1 ]; then
    echo "[jarvis-entrypoint] WARNING: gateway_state.json not detected within 20s; gateway running with PID $GW_PID."
fi

# Define persistence synchronizer to mirror databases and configs back to Azure Files
sync_to_storage() {
    if [ ! -d "$PERSISTENT_DATA" ]; then
        return 0
    fi
    /opt/hermes/.venv/bin/python -c '
import sqlite3, glob, os, shutil
from pathlib import Path

runtime = Path("/root/.hermes")
storage = Path(os.environ.get("PERSISTENT_DATA", "/opt/data"))

# 1. Safe online backup of all SQLite databases directly to persistent storage
for src in glob.glob(f"{runtime}/*.db") + glob.glob(f"{runtime}/profiles/*/*.db"):
    rel = os.path.relpath(src, runtime)
    dst = storage / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        with sqlite3.connect(src) as s_conn:
            with sqlite3.connect(str(dst)) as d_conn:
                s_conn.backup(d_conn)
    except Exception:
        pass

# 2. Mirror configuration files, memories, skills, cron, and allowlists
for item in ["config.yaml", "shell-hooks-allowlist.json", "auth.json", "SOUL.md"]:
    src_f = runtime / item
    if src_f.is_file():
        try: shutil.copy2(src_f, storage / item)
        except OSError: pass

for profile_dir in runtime.glob("profiles/*"):
    if profile_dir.is_dir():
        p_name = profile_dir.name
        dst_p = storage / "profiles" / p_name
        dst_p.mkdir(parents=True, exist_ok=True)
        for f_name in ["config.yaml", "shell-hooks-allowlist.json", ".env", "SOUL.md"]:
            sf = profile_dir / f_name
            if sf.is_file():
                try: shutil.copy2(sf, dst_p / f_name)
                except OSError: pass

for d_name in ["memories", "cron", "jmc-data"]:
    sd = runtime / d_name
    if sd.is_dir():
        dd = storage / d_name
        dd.mkdir(parents=True, exist_ok=True)
        for root, dirs, files in os.walk(sd):
            rel_dir = os.path.relpath(root, sd)
            target_dir = dd if rel_dir == "." else dd / rel_dir
            target_dir.mkdir(parents=True, exist_ok=True)
            for file in files:
                if file.endswith((".lock", ".sock", ".pid", ".wal", ".shm", "-wal", "-shm")):
                    continue
                sf = Path(root) / file
                df = target_dir / file
                try:
                    if not df.exists() or sf.stat().st_mtime > df.stat().st_mtime:
                        shutil.copy2(sf, df)
                except OSError: pass

# 3. Mirror mission control activity logs and connections/comms caches
jmc_data = storage / "jmc-data"
jmc_data.mkdir(parents=True, exist_ok=True)
for fn, src in [("connections.json", Path("/opt/jarvis/app/data/connections.json")),
                ("comms-cache.json", Path("/opt/jarvis/personal/comms-cache.json")),
                ("github-cache.json", Path("/opt/jarvis/personal/github-cache.json"))]:
    if src.is_file():
        try: shutil.copy2(src, jmc_data / fn)
        except OSError: pass

act_db = Path("/opt/jarvis/app/agent-logs.db")
if act_db.is_file():
    dst_act = jmc_data / "agent-logs.db"
    try:
        with sqlite3.connect(str(act_db)) as s_conn:
            with sqlite3.connect(str(dst_act)) as d_conn:
                s_conn.backup(d_conn)
    except Exception:
        pass
' 2>/dev/null || true
}

# Run periodic background persistence sync every 25 seconds
(
    while true; do
        sleep 25
        sync_to_storage
    done
) &
SYNC_PID=$!

# Signal handling for clean termination of both services and final backup
shutdown() {
    echo "[jarvis-entrypoint] Signal received, shutting down Hermes gateway and Jarvis server..."
    trap '' TERM INT
    kill -TERM "$SYNC_PID" 2>/dev/null || true
    kill -TERM "$SRV_PID" 2>/dev/null || true
    kill -TERM "$GW_PID" 2>/dev/null || true
    wait "$SRV_PID" 2>/dev/null || true
    wait "$GW_PID" 2>/dev/null || true
    echo "[jarvis-entrypoint] Performing final persistence sync to $PERSISTENT_DATA..."
    sync_to_storage
    echo "[jarvis-entrypoint] All services stopped cleanly."
    exit 0
}
trap shutdown TERM INT

# Process supervision loop: monitor both processes and exit if either fails
EXIT_CODE=0
while kill -0 "$GW_PID" 2>/dev/null && kill -0 "$SRV_PID" 2>/dev/null; do
    sleep 1 &
    wait $! 2>/dev/null || true
done

set +e
echo "[jarvis-entrypoint] Process supervision detected a terminated service."
if ! kill -0 "$GW_PID" 2>/dev/null; then
    wait "$GW_PID" 2>/dev/null
    EXIT_CODE=$?
    echo "[jarvis-entrypoint] ERROR: Hermes gateway (PID $GW_PID) exited with status $EXIT_CODE"
    tail -n 30 "$HERMES_HOME/logs/gateway-stderr.log" 2>/dev/null || true
fi
if ! kill -0 "$SRV_PID" 2>/dev/null; then
    wait "$SRV_PID" 2>/dev/null
    EXIT_CODE=$?
    echo "[jarvis-entrypoint] ERROR: Jarvis server (PID $SRV_PID) exited with status $EXIT_CODE"
fi

echo "[jarvis-entrypoint] Terminating remaining services..."
trap '' TERM INT
kill -TERM "$SYNC_PID" "$GW_PID" "$SRV_PID" 2>/dev/null || true
wait "$GW_PID" 2>/dev/null || true
wait "$SRV_PID" 2>/dev/null || true
echo "[jarvis-entrypoint] Final persistence sync before exit..."
sync_to_storage
echo "[jarvis-entrypoint] Supervision exited with code $EXIT_CODE."
exit "$EXIT_CODE"
