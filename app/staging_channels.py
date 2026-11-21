"""Opt-in staging adapters: explicit channel config plus staging-only secrets."""
import json
from pathlib import Path
import re

import yaml

CHANNEL_KEYS = {
    'telegram': ('TELEGRAM_BOT_TOKEN',),
    'slack': ('SLACK_BOT_TOKEN', 'SLACK_APP_TOKEN'),
    'discord': ('DISCORD_BOT_TOKEN',),
    'teams': ('TEAMS_CLIENT_ID', 'TEAMS_CLIENT_SECRET', 'TEAMS_TENANT_ID'),
}
USER_PATTERNS = {'telegram': r'[0-9]+', 'discord': r'[0-9]+',
                 'slack': r'[UW][A-Z0-9]+', 'teams': r'[0-9a-fA-F-]{36}'}


def configure_channels(home, bundle_path, env, staging_environ):
    """Never use inherited bot tokens, and never write secrets into config.yaml."""
    home, bundle_path = Path(home), Path(bundle_path)
    bundle = json.loads(bundle_path.read_text()) if bundle_path.is_file() else {'version': 1, 'channels': {}}
    if bundle.get('version') != 1 or not isinstance(bundle.get('channels'), dict):
        raise ValueError('Unsupported staging channel bundle')
    if set(bundle['channels']) - CHANNEL_KEYS.keys():
        raise ValueError('Unknown staging channel')
    config_path = home / 'config.yaml'
    config = yaml.safe_load(config_path.read_text()) or {} if config_path.is_file() else {}
    platforms = config.setdefault('platforms', {})
    routes, channel_env = [], {}
    for platform, required in CHANNEL_KEYS.items():
        for key in (*required, platform.upper() + '_ALLOWED_USERS', platform.upper() + '_ALLOW_ALL_USERS'):
            env.pop(key, None)
        entry = bundle['channels'].get(platform, {})
        platforms[platform] = {'enabled': False}
        if entry.get('enabled') is not True:
            continue
        allowed = entry.get('allowed_users', '')
        if not isinstance(allowed, str) or not all(re.fullmatch(USER_PATTERNS[platform], x.strip()) for x in allowed.split(',')):
            raise ValueError(platform + ': explicit allowed user IDs are required')
        for key in required:
            value = staging_environ.get('MPA_CHANNEL_' + key, '')
            if not value or not isinstance(value, str):
                raise ValueError(platform + ': staging credential is missing: ' + key)
            channel_env[key] = value
        channel_env[platform.upper() + '_ALLOWED_USERS'] = allowed
        platforms[platform] = {'enabled': True, 'require_mention': True}
        for index, route in enumerate(entry.get('routes', [])):
            profile, chat = route.get('profile'), route.get('chat_id')
            if (not isinstance(profile, str) or not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,63}', profile)
                    or (profile != 'default' and not (home / 'profiles' / profile).is_dir())
                    or not isinstance(chat, str) or not chat.strip()):
                raise ValueError(platform + ': invalid channel/profile route')
            row = {'name': f'staging-{platform}-{index}', 'platform': platform,
                   'chat_id': chat, 'profile': profile}
            if route.get('thread_id') is not None:
                row['thread_id'] = str(route['thread_id'])
            routes.append(row)
    if platforms['teams']['enabled']:
        platforms['teams']['extra'] = {'host': '127.0.0.1', 'port': 3978, 'require_mention': True}
        channel_env.update(TEAMS_HOST='127.0.0.1', TEAMS_PORT='3978', TEAMS_REQUIRE_MENTION='true',
                           MPA_STAGING_TEAMS_WEBHOOK='1')
    config.setdefault('gateway', {})['profile_routes'] = routes
    pending = config_path.with_suffix('.yaml.part')
    pending.write_text(yaml.safe_dump(config, sort_keys=False))
    pending.replace(config_path)
    env.update(channel_env)
