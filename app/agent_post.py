"""Posts a message as the agent itself, through the agent's own Slack, Teams or Discord bot.

The Slack and Teams connections in Integrations are signed in as the owner, so anything an agent sends through them
shows the owner as the sender. The chat bots set up under Channels are the agent's own accounts. Hermes only lets them
reply to messages they receive, so this is how an agent starts a post in its own name.

A post can go anywhere the bot itself can reach: the platform decides, so a Teams bot must be added to a team before it
can post in that team's channels. Each post is also saved into that chat's conversation in Hermes, if the agent already
has one there, so the agent knows what it said when someone replies. Tokens come from the agent's Hermes .env and never
appear in a result.
"""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

PLATFORMS = {
    'slack': ('Slack', ('SLACK_BOT_TOKEN',), 'SLACK_HOME_CHANNEL'),
    'teams': ('Microsoft Teams', ('TEAMS_CLIENT_ID', 'TEAMS_CLIENT_SECRET', 'TEAMS_TENANT_ID'), 'TEAMS_HOME_CHANNEL'),
    'discord': ('Discord', ('DISCORD_BOT_TOKEN',), 'DISCORD_HOME_CHANNEL'),
}
TEAMS_SERVICE = 'https://smba.trafficmanager.net/teams/'
CHAT_ID = re.compile(r'^[A-Za-z0-9:@\-_.]{1,400}$')
SLACK_ID = re.compile(r'^[CGD][A-Z0-9]{6,}$')
TEXT_LIMIT = {'slack': 3500, 'teams': 4000, 'discord': 2000}
TIMEOUT = 15
MIRROR = ("import json,sys\na=json.loads(sys.argv[1])\nsys.path.insert(0,a['source'])\n"
          "try:\n    import hermes_bootstrap\nexcept Exception:\n    pass\n"
          "from gateway.mirror import mirror_to_session\n"
          "print(json.dumps(bool(mirror_to_session(a['platform'],a['chat'],a['text'],source_label='scylax_post_as_agent'))))")


def hermes_home():
    return Path(os.environ.get('HERMES_HOME') or (Path.home() / '.my-personal-assistant' / 'hermes'))


def profile_home(profile):
    if not profile or profile == 'default':
        return hermes_home()
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,63}', profile):
        raise ValueError('Unknown agent.')
    return hermes_home() / 'profiles' / profile


def read_env(profile):
    env = {}
    try:
        lines = (profile_home(profile) / '.env').read_text(encoding='utf-8', errors='replace').splitlines()
    except OSError:
        return env
    for line in lines:
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        env[key.strip().removeprefix('export ').strip()] = value.strip().strip('"').strip("'")
    return env


def available(profile):
    """Platforms where this agent has its own bot."""
    env = read_env(profile)
    return [{'platform': key, 'name': name, 'home_channel': bool(env.get(home))}
            for key, (name, needed, home) in PLATFORMS.items() if all(env.get(n) for n in needed)]


def _client():
    import httpx
    return httpx.Client(timeout=TIMEOUT, follow_redirects=False)


def _slack_call(http, env, method, **payload):
    r = http.post('https://slack.com/api/' + method, headers={'Authorization': 'Bearer ' + env['SLACK_BOT_TOKEN']}, json=payload)
    return r.json()


def _slack_channel(http, env, chat):
    """Channel ID and name for an ID or a #name. Joins a public channel the bot is not in yet."""
    name = chat.lstrip('#').lower()
    cursor = ''
    while True:
        r = http.get('https://slack.com/api/conversations.list', headers={'Authorization': 'Bearer ' + env['SLACK_BOT_TOKEN']},
                     params={'types': 'public_channel,private_channel', 'exclude_archived': 'true', 'limit': 200, 'cursor': cursor})
        data = r.json()
        if not data.get('ok'):
            if SLACK_ID.match(chat):
                return chat, chat
            raise ValueError('Slack would not list channels: ' + str(data.get('error')))
        for c in data.get('channels') or ():
            if c.get('id') == chat or (c.get('name') or '').lower() == name:
                if not c.get('is_member') and not c.get('is_private'):
                    joined = _slack_call(http, env, 'conversations.join', channel=c['id'])
                    if not joined.get('ok'):
                        raise ValueError(f"Your Slack bot could not join #{c.get('name')}: {joined.get('error')}")
                return c['id'], '#' + c.get('name', chat)
        cursor = (data.get('response_metadata') or {}).get('next_cursor') or ''
        if not cursor:
            break
    if SLACK_ID.match(chat):
        return chat, chat  # a DM or a private channel the bot cannot list; Slack decides
    raise ValueError(f'No Slack channel called {chat} that your bot can see. Private channels need the bot invited.')


def _send_slack(env, chat, text):
    with _client() as http:
        channel, label = _slack_channel(http, env, chat)
        data = _slack_call(http, env, 'chat.postMessage', channel=channel, text=text)
    if not data.get('ok'):
        raise ValueError('Slack refused the post: ' + str(data.get('error')))
    return channel, label, data.get('ts')


def _send_teams(env, chat, text):
    tenant = env['TEAMS_TENANT_ID']
    if not CHAT_ID.match(tenant) or not CHAT_ID.match(chat):
        raise ValueError('Teams needs a conversation or channel ID (such as 19:...@thread.tacv2), not a name. Get a '
                         'channel ID by listing the team\'s channels with the Microsoft Teams connection.')
    with _client() as http:
        r = http.post(f'https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token',
                      data={'grant_type': 'client_credentials', 'client_id': env['TEAMS_CLIENT_ID'],
                            'client_secret': env['TEAMS_CLIENT_SECRET'], 'scope': 'https://api.botframework.com/.default'})
        token = r.json().get('access_token') if r.status_code < 400 else None
        if not token:
            raise ValueError(f'Teams would not sign the bot in ({r.status_code}).')
        r = http.post(f'{TEAMS_SERVICE}v3/conversations/{chat}/activities', headers={'Authorization': 'Bearer ' + token},
                      json={'type': 'message', 'text': text, 'textFormat': 'markdown'})
    if r.status_code == 403:
        raise ValueError('Teams refused the post: your Teams app has not been added to that team or chat. The owner '
                         'can add it from the team\'s Apps settings.')
    if r.status_code >= 400:
        raise ValueError(f'Teams refused the post ({r.status_code}).')
    return chat, chat, (r.json() or {}).get('id')


def _discord_channel(http, env, chat):
    if chat.isdigit():
        return chat, chat
    name = chat.lstrip('#').lower()
    auth = {'Authorization': 'Bot ' + env['DISCORD_BOT_TOKEN']}
    for guild in http.get('https://discord.com/api/v10/users/@me/guilds', headers=auth).json() or ():
        for c in http.get(f"https://discord.com/api/v10/guilds/{guild['id']}/channels", headers=auth).json() or ():
            if isinstance(c, dict) and c.get('type') == 0 and (c.get('name') or '').lower() == name:
                return c['id'], '#' + c['name']
    raise ValueError(f'No Discord text channel called {chat} in your servers.')


def _send_discord(env, chat, text):
    with _client() as http:
        channel, label = _discord_channel(http, env, chat)
        r = http.post(f'https://discord.com/api/v10/channels/{channel}/messages', headers={'Authorization': 'Bot ' + env['DISCORD_BOT_TOKEN']},
                      json={'content': text, 'allowed_mentions': {'parse': []}})
    if r.status_code >= 400:
        raise ValueError(f'Discord refused the post ({r.status_code}). The bot may not have access to that channel.')
    return channel, label, (r.json() or {}).get('id')


def mirror(profile, platform, chat, text):
    """Saves the post into the agent's Hermes conversation for that chat. False when there is none yet."""
    source = os.environ.get('HERMES_SOURCE')
    if not source or not (Path(source) / 'gateway' / 'mirror.py').is_file():
        return False
    runtime = os.environ.get('MPA_RUNTIME_ROOT')
    paths = [source] + ([str(Path(runtime) / 'site-packages')] if runtime else [])
    env = {**os.environ, 'HERMES_HOME': str(profile_home(profile)), 'PYTHONPATH': os.pathsep.join(paths), 'PYTHONDONTWRITEBYTECODE': '1'}
    try:
        data = json.dumps({'platform': platform, 'chat': chat, 'text': text, 'source': source})
        done = subprocess.run([os.environ.get('JMC_HERMES_PYTHON') or sys.executable, '-c', MIRROR, data], cwd=source, env=env,
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
        return done.returncode == 0 and done.stdout.strip().splitlines()[-1:] == ['true']
    except Exception:  # the post already went out; never let the history copy hide that
        return False


def post(body, profile):
    if set(body) - {'platform', 'text', 'chat'}:
        raise ValueError('Invalid arguments.')
    platform, text, chat = body.get('platform'), body.get('text'), body.get('chat')
    if platform not in PLATFORMS:
        raise ValueError('Platform must be slack, teams or discord.')
    if not isinstance(text, str) or not text.strip():
        raise ValueError('Text is required.')
    if len(text) > TEXT_LIMIT[platform]:
        raise ValueError(f'Text is longer than {TEXT_LIMIT[platform]} characters; split it into shorter posts.')
    env = read_env(profile)
    name, needed, home = PLATFORMS[platform]
    if not all(env.get(n) for n in needed):
        raise ValueError(f'You have no {name} bot of your own yet, so you cannot post there as yourself.')
    chat = chat or env.get(home)
    if not chat:
        raise ValueError(f'Say which {name} channel to post in; you have no home channel there.')
    if not isinstance(chat, str) or len(chat) > 400 or not re.fullmatch(r'#?[A-Za-z0-9:@\-_.]+', chat):
        raise ValueError('That is not a channel name or ID.')
    try:
        chat_id, label, message_id = globals()['_send_' + platform](env, chat, text)
    except ValueError:
        raise
    except Exception:
        raise ValueError(f'{name} could not be reached, so the post may not have gone through. Check the chat before '
                         'posting again.') from None
    if chat_id == env.get(home):
        label = 'home channel'
    return {'status': 'posted', 'platform': platform, 'chat': chat_id, 'chat_name': label, 'message_id': message_id,
            'sender': 'your own bot', 'saved_to_chat_history': mirror(profile, platform, chat_id, text)}


def tool(profile):
    """The tool for this agent, or None when it has no bot of its own anywhere."""
    platforms = [row['platform'] for row in available(profile)]
    if not platforms:
        return None
    return {
        'name': 'scylax_post_as_agent',
        'description': ('Post a message in your own name, through your own Slack, Teams or Discord bot. Use this whenever '
                        'you post as yourself: sending through the Slack or Microsoft Teams connection posts as the owner. '
                        'chat is a channel name (#general, Slack and Discord) or an ID; leave it out for your home '
                        'channel. Teams needs an ID, and your Teams app must already be added to that team or chat.'),
        'inputSchema': {'type': 'object', 'properties': {
            'platform': {'type': 'string', 'enum': platforms},
            'text': {'type': 'string', 'maxLength': 4000},
            'chat': {'type': 'string', 'maxLength': 400, 'description': 'Channel name or ID. Leave out for your home channel.'},
        }, 'required': ['platform', 'text'], 'additionalProperties': False},
    }
