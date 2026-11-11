"""Composio account setup and live app catalogue, following Alfred's workflows."""
import json
import os
import re
import subprocess
import tempfile
import threading
import urllib.request
from pathlib import Path
import connections as c

REGISTRY = c.context.DATA_DIR/'connection-apps.json'
SLUG = re.compile(r'[a-z][a-z0-9_]{0,79}\Z')
INSTALL = {'running': False, 'error': None}
LOCK = threading.RLock()


def additions():
    if not REGISTRY.exists():
        return {}
    data = json.loads(REGISTRY.read_text())
    if not isinstance(data, dict):
        raise c.ConnectionError('The saved app catalogue is invalid.')
    return {key: tuple(value) for key, value in data.items()
            if isinstance(key, str) and SLUG.fullmatch(key) and key != 'slack'
            and isinstance(value, list) and len(value) == 2
            and all(isinstance(part, str) for part in value)}


def search(body):
    query = body.get('query', '')
    if not isinstance(query, str) or len(query) > 100 or any(ord(char) < 32 for char in query):
        raise c.ConnectionError('Enter a search of up to 100 characters.')
    data = c.run(['dev', 'toolkits', 'list', '--limit', '30', *(['--query', query.strip()] if query.strip() else [])])
    rows = data if isinstance(data, list) else data.get('items', data.get('data', [])) if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise c.ConnectionError('The catalogue response could not be read. Refresh and try again.')
    items = []
    for row in rows:
        slug = row.get('slug') if isinstance(row, dict) else None
        if not isinstance(slug, str) or not SLUG.fullmatch(slug) or slug == 'slack':
            continue
        items.append({'id': slug, 'name': str(row.get('name') or slug),
                      'description': str(row.get('description') or ''),
                      'tools': row.get('tools_count', 0)})
    return {'items': items}


def select(body):
    slug = body.get('slug')
    if not isinstance(slug, str) or not SLUG.fullmatch(slug) or slug == 'slack':
        raise c.ConnectionError('Choose a supported app from the catalogue.')
    entry = next((item for item in search({'query': slug})['items'] if item['id'] == slug), None)
    if not entry:
        raise c.ConnectionError('This app is not available in the current catalogue.')
    with LOCK:
        data = additions()
        data[slug] = (entry['name'], entry['description'])
        c.write_with_backup(REGISTRY, json.dumps(data, indent=2))
        REGISTRY.chmod(0o600)
    return {'selected': slug}


def logout():
    if c.LOGIN['pending']:
        raise c.ConnectionError('Finish the pending sign-in before signing out.')
    c.run(['logout', '--yes'], structured=False)
    c.CACHE.update(at=0, accounts={}, error='Composio is signed out.', signed_in=False)
    c.context.audit('operator', 'composio.logout', {})
    return {'signed_in': False}


def disconnect(body):
    provider, account = body.get('provider'), body.get('account')
    if provider not in c.providers() or provider in c.LOCAL_PROVIDERS:
        raise c.ConnectionError('Choose an online service account.')
    if not isinstance(account, str) or not any(row['id'] == account for row in c.safe_accounts(provider, c.accounts(True))):
        raise c.ConnectionError('Choose an existing account for this service.')
    # Withdraw local grants first. An uncertain remote removal must not restore access.
    with c.LOCK:
        settings = c.load()
        saved = settings.get(provider, {})
        if saved.get('account') == account:
            row = dict(saved, removed=True, agents=[])
            settings[provider] = row
            c.save_settings(settings)
            c.sync_profiles(settings, set(saved.get('agents', [])))
    try:
        c.run(['connections', 'remove', account, '--yes'], structured=False)
    finally:
        c.CACHE['at'] = 0
    c.context.audit('operator', 'composio.disconnect', {'provider': provider, 'account': account})
    return {'disconnected': True}


def install():
    with LOCK:
        if Path(c.cli()).is_file() or INSTALL['running']:
            return dict(INSTALL)
        INSTALL.update(running=True, error=None)
        threading.Thread(target=_install, daemon=True, name='scylax-composio-install').start()
        return dict(INSTALL)


def _install():
    try:
        # Fixed official installer; no URL or shell text comes from a request.
        with tempfile.TemporaryDirectory(prefix='scylax-composio-') as folder:
            script = Path(folder)/'install.sh'
            with urllib.request.urlopen('https://composio.dev/install', timeout=30) as response:
                script.write_bytes(response.read(2_000_001))
            if script.stat().st_size > 2_000_000:
                raise ValueError('Installer is too large.')
            env = dict(os.environ, TMPDIR=folder, COMPOSIO_INSTALL_DIR='/opt/composio', COMPOSIO_BIN_DIR='/usr/local/bin', COMPOSIO_QUIET='1')
            result = subprocess.run(['bash', str(script)], env=env, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=180)
            if result.returncode or not Path(c.cli()).is_file():
                raise ValueError('Installation did not complete.')
    except Exception:
        INSTALL['error'] = 'Composio installation did not complete. Retry installation or install the CLI from composio.dev.'
    finally:
        INSTALL['running'] = False
        c.CACHE['at'] = 0
