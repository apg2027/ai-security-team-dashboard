"""Independent Azure staging runtime, with no inherited home or channel credentials."""
import fcntl
import os
from pathlib import Path
import secrets
import shutil
import signal
import sqlite3
import subprocess
import tempfile
import time

MODEL_ENV_KEYS = {
    'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'AZURE_CLIENT_ID',
    'HERMES_VERTEX_AZURE_RESOURCE', 'GOOGLE_APPLICATION_CREDENTIALS',
    'GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES', 'GOOGLE_CLOUD_PROJECT',
    'VERTEX_PROJECT_ID', 'VERTEX_CREDENTIALS_PATH',
}
CONNECTION_ENV_KEYS = {
    'SCYLAX_SECRETS', 'SCYLAX_KEY_VAULT', 'SCYLAX_KEY_VAULT_CLIENT_ID',
    'SCYLAX_ADO_AUTH', 'SCYLAX_ADO_TENANT', 'SCYLAX_ADO_CLIENT_ID',
    'SCYLAX_MSSEC_AUTH', 'SCYLAX_AWS_AUTH', 'SCYLAX_GCP_AUTH',
    'OBSIDIAN_VAULT_PATH', 'OBSIDIAN_VAULT_NAME',
}
VOICE_ENV_KEYS = {'GOOGLE_TTS_API_KEY', 'ELEVENLABS_API_KEY'}
from staging_login import AUTH_ENV_KEYS


def child_environment(home, dashboard_home, environ):
    """Pass only explicit staging settings and this container's managed identity."""
    allowed = (MODEL_ENV_KEYS | AUTH_ENV_KEYS | CONNECTION_ENV_KEYS | VOICE_ENV_KEYS | {
        'PATH', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
        'JMC_TOKEN', 'JARVIS_BUILD_SHA', 'CONTAINER_APP_NAME', 'CONTAINER_APP_REVISION',
    })
    env = {key: value for key, value in environ.items() if key in allowed}
    env.update(HOME=str(home.parent), HERMES_HOME=str(home), HERMES_SOURCE='/opt/hermes',
               HERMES_ALLOW_ROOT_GATEWAY='1', HERMES_DOCKER_EXEC_AS_ROOT='1',
               MPA_STAGING_RUNTIME='1',
               JMC_BIND='0.0.0.0', JMC_PORT='8900', JMC_AUTH='1', JMC_NO_TELEGRAM='1',
               JMC_DATA_DIR=str(dashboard_home),
               JMC_HERMES_BIN='/opt/hermes/.venv/bin/hermes',
               JMC_HERMES_PYTHON='/opt/hermes/.venv/bin/python',
               API_SERVER_KEY=secrets.token_urlsafe(32), API_SERVER_ENABLED='true',
               API_SERVER_HOST='127.0.0.1', API_SERVER_PORT='8642')
    return env


def gateway_environment(env):
    """The gateway and its agents do not need dashboard sign-in or dashboard TTS API keys."""
    dashboard_only = AUTH_ENV_KEYS | VOICE_ENV_KEYS | {'MPA_STAGING_RUNTIME'}
    return {key: value for key, value in env.items() if key not in dashboard_only}


def persistent_composio(runtime_home, dashboard_home):
    """Keep this staging CLI session under the existing dashboard snapshot tree."""
    target = dashboard_home / 'composio'
    target.mkdir(parents=True, exist_ok=True)
    target.chmod(0o700)
    link = runtime_home / '.composio'
    if link.is_symlink():
        if link.resolve() != target.resolve():
            raise RuntimeError('Unexpected staging Composio directory')
        return
    if link.exists():
        # Only staging runtime files are migrated; no host home is consulted.
        for file in link.iterdir():
            if file.is_file() and not file.is_symlink() and not (target / file.name).exists():
                shutil.copy2(file, target / file.name)
        shutil.rmtree(link)
    link.symlink_to(target, target_is_directory=True)


def restore_connection_environment(home, dashboard_home):
    """Repair only our restored staging MCP entries before the gateway loads them."""
    import yaml
    for folder in [home, *sorted((home / 'profiles').glob('*'))]:
        path = folder / 'config.yaml'
        if folder.is_symlink() or path.is_symlink() or not path.is_file():
            continue
        config = yaml.safe_load(path.read_text()) or {}
        server = (config.get('mcp_servers') or {}).get('scylax-connections')
        profile = 'default' if folder == home else folder.name
        if not isinstance(server, dict) or server.get('args') != ['/opt/jarvis/app/connection_runtime.py', profile]:
            continue
        server['env'] = {**(server.get('env') or {}), 'JMC_DATA_DIR': str(dashboard_home),
                         'HERMES_HOME': str(home)}
        import native_broker
        server['env'].update(native_broker.environment(profile,dashboard_home))
        path.write_text(yaml.safe_dump(config, sort_keys=False))


def snapshot(source, target):
    """Persist a consistent SQLite snapshot and the small runtime configuration tree."""
    for file in source.rglob('*'):
        relative = file.relative_to(source)
        if (not file.is_file() or file.is_symlink()
                or any(part in {'logs', 'cache', '__pycache__', 'backups', 'runtime',
                                'audio_cache', 'image_cache'} for part in relative.parts)
                or file.name.endswith(('.pid', '.lock', '.sock', '-wal', '-shm'))
                or file.name == 'gateway_state.json'):
            continue
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        pending = destination.with_name(destination.name + '.part')
        if file.suffix in {'.db', '.sqlite', '.sqlite3'}:
            # SQLite locking runs on local disk. Azure Files receives only a finished file.
            with tempfile.TemporaryDirectory(prefix='mpa-snapshot-') as directory:
                backup = Path(directory) / 'snapshot.db'
                with sqlite3.connect(f'file:{file}?mode=ro', uri=True) as source_db:
                    with sqlite3.connect(backup) as target_db:
                        source_db.backup(target_db)
                shutil.copy2(backup, pending)
        else:
            shutil.copy2(file, pending)
        os.replace(pending, destination)


def main():
    persistent = Path('/opt/data')
    # The shared lock also covers shutdown snapshots and overlapping Azure restarts.
    # Holding it before restoring prevents a second replica from using stale state.
    writer_lock = (persistent / 'runtime-writer.lock').open('a')
    fcntl.flock(writer_lock.fileno(), fcntl.LOCK_EX)
    # Canonical HOME/.hermes lets specialist profiles share the one staging OAuth store.
    home = Path('/tmp/mpa-runtime/.hermes')
    saved = persistent / 'state' / 'hermes'
    dashboard_home = home.parent / 'dashboard'
    saved_dashboard = persistent / 'state' / 'dashboard'
    home.mkdir(parents=True, exist_ok=True)
    saved.mkdir(parents=True, exist_ok=True)
    shutil.copytree(saved, home, dirs_exist_ok=True)
    saved_dashboard.mkdir(parents=True, exist_ok=True)
    shutil.copytree(saved_dashboard, dashboard_home, dirs_exist_ok=True)
    persistent_composio(home.parent, dashboard_home)
    from staging_agents import apply_agents, configure_vertex_sources
    imported = apply_agents(home, persistent / 'configuration' / 'agents.json')
    if imported:
        print(f'Imported {imported} staging agent configurations.', flush=True)
    env = child_environment(home, dashboard_home, os.environ)
    configure_vertex_sources(home, env.get('VERTEX_CREDENTIALS_PATH') or env.get('GOOGLE_APPLICATION_CREDENTIALS'))
    config = home / 'config.yaml'
    if not config.exists():
        config.write_text('platforms:\n  api_server:\n    enabled: true\n    extra:\n      host: 127.0.0.1\n      port: 8642\n')
    from staging_channels import configure_channels
    configure_channels(home, persistent / 'configuration' / 'channels.json', env, os.environ)
    # Only staging's own home is restored; a fresh app starts without model or bot accounts.
    for profile, name, role in [('default', 'Atlas', 'Chief of staff'),
                                ('dev', 'DEV', 'Engineering'),
                                ('research', 'RESEARCH', 'Intelligence'),
                                ('assistant', 'ASSISTANT', 'Comms and calendar')]:
        folder = home if profile == 'default' else home / 'profiles' / profile
        folder.mkdir(parents=True, exist_ok=True)
        soul = folder / 'SOUL.md'
        if not soul.exists():
            soul.write_text(f'Your name is {name}.\nYour role is {role}.\n')
    restore_connection_environment(home, dashboard_home)
    python = '/opt/hermes/.venv/bin/python'
    gateway = subprocess.Popen([python, '-m', 'hermes_cli.main', '--profile', 'default',
                                'gateway', 'run', '--replace'], env=gateway_environment(env))
    dashboard = subprocess.Popen([python, '/opt/jarvis/app/server.py'], env=env)
    stopping = False

    def stop(_signal, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    synced = time.monotonic()
    try:
        while not stopping and gateway.poll() is None and dashboard.poll() is None:
            if time.monotonic() - synced > 25:
                snapshot(home, saved)
                snapshot(dashboard_home, saved_dashboard)
                print('Staging state snapshot completed.', flush=True)
                synced = time.monotonic()
            time.sleep(1)
    finally:
        for child in (dashboard, gateway):
            if child.poll() is None:
                child.terminate()
        for child in (dashboard, gateway):
            try:
                child.wait(timeout=25)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        snapshot(home, saved)
        snapshot(dashboard_home, saved_dashboard)
    if not stopping:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
