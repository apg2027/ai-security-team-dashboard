"""Export agent identities/model choices without local credentials or channel wiring."""
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
import yaml

MODEL_KEYS = {'provider', 'default', 'base_url', 'api_mode'}
AGENT_KEYS = {'max_iterations', 'max_tokens', 'temperature', 'reasoning_effort', 'thinking_budget'}
IDENTITY_KEYS = {'description', 'description_auto', 'display_name', 'ui_meta'}
PROFILE = re.compile(r'^[a-z0-9][a-z0-9_-]{0,63}$')


def export_agents(source):
    source = Path(source)
    agents = {}
    for home in [source, *sorted((source / 'profiles').glob('*'))]:
        if not home.is_dir() or not (home / 'config.yaml').is_file():
            continue
        key = 'default' if home == source else home.name
        if not PROFILE.fullmatch(key):
            raise ValueError('Invalid profile name')
        config = yaml.safe_load((home / 'config.yaml').read_text()) or {}
        model = {k: v for k, v in config.get('model', {}).items() if k in MODEL_KEYS}
        if model.get('provider') not in {'vertex', 'openai-codex'} or not model.get('default'):
            raise ValueError('Unexpected model provider for ' + key)
        endpoint = urlsplit(model.get('base_url') or '')
        if endpoint.username or endpoint.password or endpoint.query or endpoint.fragment:
            raise ValueError('Model endpoint contains credentials or query data: ' + key)
        safe = {'model': model}
        if 'vertex' in config:
            safe['vertex'] = {k: v for k, v in config['vertex'].items() if k in {'project_id', 'region'}}
        if 'agent' in config:
            safe['agent'] = {k: v for k, v in config['agent'].items() if k in AGENT_KEYS}
        if 'fallback_providers' in config:
            safe['fallback_providers'] = [
                {k: v for k, v in row.items() if k in {'provider', 'model', 'base_url', 'api_mode'}}
                for row in config['fallback_providers'] if isinstance(row, dict)]
        metadata = home / 'profile.yaml'
        identity = yaml.safe_load(metadata.read_text()) or {} if metadata.is_file() else {}
        agents[key] = {'config': safe,
                       'soul': (home / 'SOUL.md').read_text() if (home / 'SOUL.md').is_file() else '',
                       'metadata': {k: v for k, v in identity.items() if k in IDENTITY_KEYS}}
    if 'default' not in agents:
        raise ValueError('Default profile is missing')
    return {'version': 1, 'agents': agents}


def configure_vertex_sources(home, credential_path):
    """Bind Vertex profiles to this deployment's approved file, without copying tokens."""
    if not credential_path:
        return
    credential = Path(credential_path)
    if not credential.is_absolute() or not credential.is_file() or any(c in credential_path for c in '\r\n'):
        raise ValueError('Staging Vertex credential file is unavailable')
    for folder in [home, *sorted((home / 'profiles').glob('*'))]:
        config_path, env_path = folder / 'config.yaml', folder / '.env'
        if folder.is_symlink() or config_path.is_symlink() or env_path.is_symlink() or not config_path.is_file():
            continue
        config = yaml.safe_load(config_path.read_text()) or {}
        if (config.get('model') or {}).get('provider') != 'vertex':
            continue
        old = env_path.read_text() if env_path.exists() else ''
        keys = ('GOOGLE_APPLICATION_CREDENTIALS', 'VERTEX_CREDENTIALS_PATH')
        lines = [line for line in old.splitlines()
                 if not re.match(r'^\s*(?:export\s+)?(?:'+'|'.join(keys)+r')\s*=', line)]
        lines.extend(key+'='+json.dumps(str(credential)) for key in keys)
        updated = '\n'.join(lines)+'\n'
        if updated != old:
            env_path.write_text(updated)
        env_path.chmod(0o600)


def apply_agents(home, bundle_path):
    """Import each approved bundle once, preserving staging auth and conversation state."""
    home, bundle_path = Path(home), Path(bundle_path)
    if not bundle_path.is_file():
        return 0
    raw = bundle_path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    receipt = home / '.staging-agents-import.sha256'
    if receipt.is_file() and receipt.read_text().strip() == digest:
        return 0
    bundle = json.loads(raw)
    if bundle.get('version') != 1 or not isinstance(bundle.get('agents'), dict):
        raise ValueError('Unsupported staging agent bundle')
    for key, entry in bundle['agents'].items():
        if not PROFILE.fullmatch(key):
            raise ValueError('Invalid staging profile name')
        folder = home if key == 'default' else home / 'profiles' / key
        folder.mkdir(parents=True, exist_ok=True)
        config_path = folder / 'config.yaml'
        existing = yaml.safe_load(config_path.read_text()) or {} if config_path.is_file() else {}
        for setting in ('model', 'vertex', 'agent', 'fallback_providers'):
            if setting in entry['config']:
                existing[setting] = entry['config'][setting]
        # No messaging consumers are enabled by this configuration import.
        existing['platforms'] = ({'api_server': {'enabled': True, 'extra': {'host': '127.0.0.1', 'port': 8642}}}
                                 if key == 'default' else {})
        config_path.write_text(yaml.safe_dump(existing, sort_keys=False))
        if entry.get('soul'):
            (folder / 'SOUL.md').write_text(entry['soul'])
        if entry.get('metadata'):
            (folder / 'profile.yaml').write_text(yaml.safe_dump(entry['metadata'], sort_keys=False))
    receipt.write_text(digest + '\n')
    return len(bundle['agents'])
