"""Start or reuse only the source app's dedicated Hermes gateway."""
import json
import os
from pathlib import Path
import re
import subprocess
import threading
import time
import uuid
from collections import deque

from gateway_health import configured_api_port

_notice_lock = threading.Lock()
_notice_run = uuid.uuid4().hex
_notices = deque(maxlen=20)
_notice_sequence = 0


def record_gateway_event(kind):
    global _notice_sequence
    messages = {
        'crashed': 'Local gateway crashed. Automatic recovery is starting.',
        'recovered': 'Local gateway recovered and is ready again.',
    }
    with _notice_lock:
        _notice_sequence += 1
        _notices.append({'id': _notice_sequence, 'kind': kind, 'at': time.time(), 'message': messages[kind]})


def gateway_notifications():
    with _notice_lock:
        return {'runId': _notice_run, 'events': [dict(event) for event in _notices]}


def gateway_observation(home):
    try:
        data = json.loads((Path(home) / 'gateway_state.json').read_text())
        if data.get('hermes_home') != str(Path(home).resolve()):
            return None
        pid = data.get('pid')
        if not isinstance(pid, int) or pid <= 0:
            return None
        try:
            os.kill(pid, 0)
            alive = True
        except ProcessLookupError:
            alive = False
        return {'pid': pid, 'alive': alive, 'state': data.get('gateway_state')}
    except (OSError, ValueError, TypeError):
        return None


def ensure_local_gateway(home, launcher):
    home = Path(home).resolve()
    expected = (Path.home() / '.my-personal-assistant/hermes').resolve()
    if home != expected:
        return {'state': 'refused', 'reason': 'not_the_dedicated_home'}
    if configured_api_port(home) != 8643:
        return {'state': 'refused', 'reason': 'dedicated_api_port_must_be_8643'}
    try:
        config = (home / 'config.yaml').read_text()
    except OSError:
        return {'state': 'refused', 'reason': 'missing_local_config'}
    # Copied messaging credentials must never compete with the original gateway.
    for platform in ('slack', 'discord', 'telegram'):
        if not re.search(r'(?m)^  ' + platform + r':\s*\n    enabled: false\s*$', config):
            return {'state': 'refused', 'reason': platform + '_must_be_disabled_locally'}
    environment = dict(os.environ)
    environment.update(HERMES_HOME=str(home), HERMES_SOURCE=str(home / 'hermes-agent'),
                       HERMES_ACCEPT_HOOKS='1')
    try:
        result = subprocess.run(
            [str(launcher), 'gateway', 'ensure', '--json', '--timeout', '60'],
            cwd=home, env=environment, capture_output=True, text=True, timeout=70,
        )
    except (OSError, subprocess.TimeoutExpired):
        return {'state': 'failed', 'reason': 'local_gateway_launch_failed'}
    payload = {}
    for line in result.stdout.splitlines():
        try:
            value = json.loads(line)
            if isinstance(value, dict):
                payload = value
        except ValueError:
            pass
    endpoint = payload.get('endpoint') or {}
    if (result.returncode == 0 and payload.get('state') == 'ready'
            and isinstance(endpoint, dict) and isinstance(endpoint.get('profile_id'), str)
            and Path(endpoint['profile_id']).resolve() == home):
        return {'state': 'ready', 'reason': None}
    return {'state': 'failed', 'reason': 'dedicated_gateway_not_ready'}


def watch_for_app(home, launcher, stop):
    """Reuse a healthy gateway; recover a missing one while the backend is open.

    Hermes owns discovery/startup locking. No PID is killed, no service is
    replaced, and every attempt repeats the dedicated-home isolation checks.
    """
    previous = None
    retry_delay = 2
    observed_pid = None
    recovering = False
    while not stop.is_set():
        observation = gateway_observation(home)
        if (observed_pid and not recovering and observation
                and observation['pid'] == observed_pid and not observation['alive']
                and observation['state'] not in ('stopped', 'stopping')):
            record_gateway_event('crashed')
            recovering = True
        try:
            result = ensure_local_gateway(home, launcher)
        except Exception:
            result = {'state': 'failed', 'reason': 'watchdog_check_failed'}
        signature = (result['state'], result['reason'])
        if signature != previous:
            print('Local gateway watchdog: ' + result['state'] +
                  ((' (' + result['reason'] + ')') if result['reason'] else ''), flush=True)
            previous = signature
        if result['state'] == 'ready':
            observation = gateway_observation(home)
            if observation and observation['alive']:
                observed_pid = observation['pid']
            if recovering:
                record_gateway_event('recovered')
                recovering = False
            retry_delay = 2
            delay = 10
        elif result['state'] == 'refused':
            delay = 60  # Recheck corrected settings without repeatedly attempting a launch.
        else:
            delay = retry_delay
            retry_delay = min(60, retry_delay * 2)
        if stop.wait(delay):
            break
