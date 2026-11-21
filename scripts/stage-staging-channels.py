#!/usr/bin/env python3
"""Stage separate bot credentials/settings; does not restart any gateway.

Input: private app/data/staging-channels.json. Only explicitly enabled channels
are included. Activate the generated secret references during a staging rollout.
"""
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import urllib.error
import urllib.request

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'app'))
from staging_channels import CHANNEL_KEYS, configure_channels


def validate_credentials(platform, values, protected):
    for key in CHANNEL_KEYS[platform]:
        value = values.get(key)
        if not value:
            raise ValueError(platform + ': missing ' + key)
        # Separate Teams apps must belong to the same intended work tenant.
        if key != 'TEAMS_TENANT_ID' and any(value == original.get(key) for original in protected):
            raise ValueError(platform + ': refusing a credential used by a local gateway')


def bot_identity(platform, token):
    """Read bot identity without opening a message consumer or sending messages."""
    if platform == 'telegram':
        request = urllib.request.Request('https://api.telegram.org/bot' + token + '/getMe')
    elif platform == 'slack':
        request = urllib.request.Request('https://slack.com/api/auth.test', data=b'',
                                         headers={'Authorization': 'Bearer ' + token})
    else:
        request = urllib.request.Request('https://discord.com/api/v10/users/@me',
                                         headers={'Authorization': 'Bot ' + token})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            data = json.load(response)
        if platform == 'telegram':
            identity = data.get('result', {}).get('id')
        elif platform == 'slack':
            identity = data.get('user_id') if data.get('ok') else None
        else:
            identity = data.get('id') if data.get('bot') else None
        if not identity:
            raise ValueError('No bot identity')
        return str(identity)
    except (OSError, ValueError, KeyError):
        raise ValueError(platform + ': unable to verify separate bot identity') from None


def main():
    source = ROOT / 'app/data/staging-channels.json'
    if source.stat().st_mode & 0o077:
        raise ValueError('Staging credential input must have mode 0600')
    bundle = json.loads(source.read_text())
    if bundle.get('version') != 1 or set(bundle.get('channels', {})) - CHANNEL_KEYS.keys():
        raise ValueError('Unsupported staging channel input')
    protected = []
    for home in [Path.home() / '.hermes', Path.home() / '.my-personal-assistant/hermes']:
        for env in [home / '.env', *sorted((home / 'profiles').glob('*/.env'))]:
            if env.exists():
                protected.append(dotenv_values(env))
    sanitized, credentials = {'version': 1, 'channels': {}}, {}
    for platform, entry in bundle['channels'].items():
        if entry.get('enabled') is not True:
            continue
        values = entry.get('credentials', {})
        identity_key = 'TEAMS_CLIENT_ID' if platform == 'teams' else platform.upper() + '_BOT_TOKEN'
        validate_credentials(platform, values, protected)
        for key in CHANNEL_KEYS[platform]:
            credentials[key] = values[key]
        if platform != 'teams':
            candidate = bot_identity(platform, values[identity_key])
            for token in {original.get(identity_key) for original in protected} - {None, ''}:
                if bot_identity(platform, token) == candidate:
                    raise ValueError(platform + ': refusing the same bot identity as a local gateway')
        sanitized['channels'][platform] = {k: entry[k] for k in ('enabled', 'allowed_users', 'routes') if k in entry}
    if not credentials:
        raise ValueError('No staging channels have been enabled with separate credentials')
    # Exercise the actual runtime validator before any Azure write.
    with tempfile.TemporaryDirectory() as directory:
        home = Path(directory)
        local_profiles = Path.home() / '.my-personal-assistant/hermes/profiles'
        for profile in local_profiles.iterdir():
            if profile.is_dir():
                (home / 'profiles' / profile.name).mkdir(parents=True)
        path = home / 'channels.json'
        path.write_text(json.dumps(sanitized))
        configure_channels(home, path, {}, {'MPA_CHANNEL_' + k: v for k, v in credentials.items()})
        az = runpy.run_path(str(ROOT / 'scripts/provision-staging.py'))['az']
        target = az('containerapp', 'show', '-g', 'mpa-staging-rg', '-n', 'mpa-dashboard-staging',
                    '--query', '{purpose:tags.purpose,port:properties.configuration.ingress.targetPort}')
        if target != {'purpose': 'mpa-dashboard-staging', 'port': 8900}:
            raise ValueError('Refusing any target other than dashboard staging')
        references = []
        secrets = []
        for key, value in credentials.items():
            name = 'staging-' + key.lower().replace('_', '-')
            secrets.append(name + '=' + value)
            references.append({'name': 'MPA_CHANNEL_' + key, 'secretRef': name})
        az('containerapp', 'secret', 'set', '-g', 'mpa-staging-rg', '-n', 'mpa-dashboard-staging', '--secrets', *secrets)
        key = az('storage', 'account', 'keys', 'list', '-g', 'mpa-staging-rg', '-n', 'mpastg53a0028b')[0]['value']
        storage = ['--account-name', 'mpastg53a0028b', '--account-key', key, '--share-name', 'dashboard-state']
        az('storage', 'directory', 'create', *storage, '--name', 'configuration')
        az('storage', 'file', 'upload', *storage, '--source', str(path), '--path', 'configuration/channels.json')
    output = ROOT / 'app/data/staging-channel-env.json'
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as file:
        json.dump(references, file, indent=2)
    print('Staged separate credentials and settings for: ' + ', '.join(sanitized['channels']))
    print('No gateway restarted. Apply app/data/staging-channel-env.json during the dedicated staging rollout.')


if __name__ == '__main__':
    main()
