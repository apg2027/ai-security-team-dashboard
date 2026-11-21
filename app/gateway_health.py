"""Health and local API settings for the dashboard's own Hermes home."""
from pathlib import Path


def gateway_state(file_state, pid_alive):
    if not pid_alive:
        return 'stopped'
    return file_state if file_state in ('running', 'degraded', 'starting', 'stopping') else 'stopped'


def configured_api_port(home):
    """Read the API port from platforms.api_server (extra overrides flat keys)."""
    try:
        lines = (Path(home) / 'config.yaml').read_text().splitlines()
    except OSError:
        return None
    platforms = api = False
    port = None
    for line in lines:
        text = line.strip()
        if not text or text.startswith('#'):
            continue
        indent = len(line) - len(line.lstrip())
        if indent == 0:
            platforms, api = text == 'platforms:', False
        elif platforms and indent == 2:
            api = text == 'api_server:'
        elif api and text.startswith('port:'):
            try:
                port = int(text.split(':', 1)[1].split('#', 1)[0].strip().strip("\"'"))
            except ValueError:
                return None
    # Hermes applies API_SERVER_PORT from its home .env after YAML settings.
    try:
        for line in (Path(home) / '.env').read_text().splitlines():
            key, sep, value = line.partition('=')
            if sep and key.strip() == 'API_SERVER_PORT':
                try:
                    port = int(value.strip().strip("\"'"))
                except ValueError:
                    return None
    except OSError:
        pass
    return port if port and 0 < port < 65536 else None
