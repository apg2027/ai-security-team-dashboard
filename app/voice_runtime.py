"""Native Hermes session streaming, with no retry after a turn may have started."""
import http.client
import json
import os
import queue
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request


class Unavailable(Exception):
    """The transport rejected the request before starting an agent turn."""


# Applied per turn at API time, so it never lands in the session's stored history.
VOICE_INSTRUCTION = (
    'This turn is a spoken conversation and your reply is read aloud. Put the answer first and keep it to '
    'one or two short sentences unless asked for detail. Use plain speech with no markdown, lists, headings, '
    'code, links or emoji. Say times and numbers the way a person would. Write nothing before or between '
    'tool calls, because the app already tells the user you are working. Use as few tool calls as you can, '
    'and make independent ones together. Do not describe your tools or steps, only the result or what you '
    'need from the user. If you have them: for calendar questions call scylax_connection_calendar_agenda '
    '(optional date as YYYY-MM-DD), for email call scylax_connection_mail_inbox (optional query), to add an event '
    'call scylax_connection_calendar_schedule (title, start), and to send or reply call '
    'scylax_connection_mail_send (body, and to and subject, or thread_id). Call these directly with tool_call, '
    'without searching or describing first, and use the general connection tools only for anything else.'
)

# Google's model sometimes stalls for minutes on a reply of a few words, and a retry usually answers far
# sooner. Hermes otherwise waits 180. GatewaySupervisor.swift sets the same value for the running gateway.
STALL_RETRY_SECONDS = '20'

_SPOKEN_CONNECTIONS = {
    'googlecalendar': 'your calendar', 'gmail': 'your email', 'googletasks': 'your tasks',
    'github': 'GitHub', 'slack': 'Slack', 'notion': 'Notion', 'obsidian': 'your notes',
}


def tool_phrase(name, args=None):
    """What to say while a tool starts. Picked from fixed text, so tool arguments are never read aloud."""
    name, args = str(name or ''), args if isinstance(args, dict) else {}
    # Deferred tools arrive through Hermes' bridge, with the real call inside.
    calls = args.get('calls') if name == 'tool_call' else None
    if isinstance(calls, list) and calls and isinstance(calls[0], dict):
        name = str(calls[0].get('name') or '')
        args = calls[0].get('arguments') if isinstance(calls[0].get('arguments'), dict) else {}
    if 'scylax_connection' in name:
        if any(job in name for job in ('request_action', 'calendar_schedule', 'mail_send')):
            return 'Working on that.'
        if 'calendar_agenda' in name:
            return 'Checking your calendar.'
        if 'mail_inbox' in name:
            return 'Checking your email.'
        target = _SPOKEN_CONNECTIONS.get(args.get('provider'))
        return f'Checking {target}.' if target else 'Let me check.'
    if 'obsidian' in name:
        return 'Checking your notes.'
    if name.endswith('web_search') or name.endswith('web_extract'):
        return 'Looking that up.'
    return 'One moment.'


_TIMING_NUMBERS = ('pause_wait_ms', 'silence_wait_ms', 'transcription_ms', 'first_text_ms', 'tool_phrase_ms',
                   'first_synthesis_ms', 'first_synthesis_duration_ms', 'first_audio_ready_ms',
                   'first_playback_ms', 'total_ms')
_TIMING_LABELS = {'outcome': ('completed', 'cancelled', 'failed'),
                  'input_mode': ('browser', 'google', 'studio'),
                  'wake': ('started', 'heard', 'matched', 'ended', 'start-failed', 'error-not-allowed',
                           'error-service-not-allowed', 'error-no-speech', 'error-aborted', 'error-audio-capture',
                           'error-network', 'error-language-not-supported', 'error-unknown')}
_TIMING_MAX_BYTES = 512 * 1024
_timing_lock = threading.Lock()


def _timing_number(value):
    return round(value) if isinstance(value, (int, float)) and not isinstance(value, bool) \
        and 0 <= value <= 3600000 else None


def clean_timing(record):
    """Keep only known numbers and fixed labels, so spoken words can never reach the timings file."""
    record = record if isinstance(record, dict) else {}
    clean = {'at': round(time.time())}
    for field in _TIMING_NUMBERS:
        number = _timing_number(record.get(field))
        if number is not None:
            clean[field] = number
    for field, allowed in _TIMING_LABELS.items():
        if record.get(field) in allowed:
            clean[field] = record[field]
    backend = record.get('backend') if isinstance(record.get('backend'), dict) else {}
    if backend.get('transport') in ('api', 'cli'):
        clean['transport'] = backend['transport']
    for field, target in (('first_text_ms', 'backend_first_text_ms'), ('total_ms', 'backend_total_ms')):
        number = _timing_number(backend.get(field))
        if number is not None:
            clean[target] = number
    return clean


def append_timing(path, record):
    """Add one turn to a JSON-lines file, dropping the oldest half when it grows too large."""
    line = json.dumps(clean_timing(record), separators=(',', ':')) + '\n'
    with _timing_lock:
        with open(path, 'a', encoding='utf-8') as stream:
            stream.write(line)
        if path.stat().st_size > _TIMING_MAX_BYTES:
            lines = path.read_text(encoding='utf-8').splitlines(keepends=True)
            staging = path.with_name(path.name + '.tmp')
            staging.write_text(''.join(lines[len(lines) // 2:]), encoding='utf-8')
            staging.replace(path)


def gateway_command(runtime_root):
    """The exact command line the app starts its own gateway with (GatewaySupervisor.swift)."""
    return (f'{runtime_root}/python/bin/python3.14 -B {runtime_root}/backend/hermes-agent/hermes '
            'gateway run --force --external-supervisor --accept-hooks')


def _socket_peer_command(local_port):
    """The command line of the one other process on this loopback connection, or '' if that is unclear."""
    try:
        listing = subprocess.run(['/usr/sbin/lsof', '-nP', f'-iTCP:{local_port}', '-sTCP:ESTABLISHED', '-Fp'],
                                 capture_output=True, text=True, timeout=3).stdout
        pids = {line[1:] for line in listing.splitlines() if line.startswith('p')} - {str(os.getpid())}
        if len(pids) != 1:
            return ''
        return subprocess.run(['/bin/ps', '-ww', '-o', 'command=', '-p', pids.pop()],
                              capture_output=True, text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ''


def proven_opener(port, command):
    """An urlopen stand-in that sends a request only to the process running `command`.

    Another Hermes install may be listening nearby, and it would accept a copied key. So the key and the
    words go out on the same socket whose far end was just identified from the kernel's connection table."""
    def open_request(request, timeout=30):
        try:
            sock = socket.create_connection(('127.0.0.1', port), timeout=5)
        except OSError:
            raise Unavailable() from None
        try:
            if _socket_peer_command(sock.getsockname()[1]) != command:
                raise Unavailable()
            sock.settimeout(timeout)
            connection = http.client.HTTPConnection('127.0.0.1', port, timeout=timeout)
            connection.sock = sock
            connection.request(request.get_method(), request.selector, body=request.data,
                               headers={**dict(request.header_items()), 'Connection': 'close'})
            response = connection.getresponse()
        except BaseException:
            sock.close()
            raise
        if response.status >= 400:
            raise urllib.error.HTTPError(request.full_url, response.status, response.reason, response.headers, response)
        return response
    return open_request


def create_session(url, key, opener=None, timeout=10):
    """Start an empty conversation on the running Hermes, so a first turn avoids a cold start."""
    request = urllib.request.Request(url, data=b'{}', method='POST',
        headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'})
    try:
        with (opener or urllib.request.urlopen)(request, timeout=timeout) as response:
            body = json.loads(response.read())
    except (OSError, ValueError, urllib.error.URLError):
        raise Unavailable() from None
    session = body.get('session') if isinstance(body, dict) else None
    session_id = (session or body or {}).get('id') if isinstance(session or body, dict) else None
    if not isinstance(session_id, str) or not session_id:
        raise Unavailable()
    return session_id


def session_events(url, key, text, timeout=300, instructions=None, opener=None):
    body = {'message': text}
    if instructions:
        body['system_message'] = instructions
    request = urllib.request.Request(url, data=json.dumps(body).encode(),
        headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}, method='POST')
    started = time.monotonic()
    try:
        response = (opener or urllib.request.urlopen)(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        # Refused before a turn began, so the slower route is safe. On the packaged route a profile created
        # since the gateway launched has no key yet, which shows up as an authentication refusal.
        if code in (404, 405) or (opener and code in (401, 403)):
            raise Unavailable() from None
        yield 'error', {'error': f'Hermes voice API returned HTTP {code}'}
        return
    except urllib.error.URLError as exc:
        if isinstance(exc.reason, ConnectionRefusedError):
            raise Unavailable() from None
        yield 'error', {'error': 'Hermes voice API connection failed'}
        return
    except (TimeoutError, OSError):
        yield 'error', {'error': 'Hermes voice API did not respond'}
        return
    lines = queue.Queue()

    def read():
        try:
            for line in response:
                lines.put(line)
        except (OSError, ValueError):
            pass
        finally:
            lines.put(None)

    reader = threading.Thread(target=read, daemon=True)
    reader.start()
    event, data = '', []
    reply, session_id, complete, first_ms = '', '', False, None
    try:
        while time.monotonic() - started < timeout:
            try:
                line = lines.get(timeout=1)
            except queue.Empty:
                yield 'keepalive', {}
                continue
            if line is None:
                break
            line = line.decode('utf-8', 'replace').rstrip('\r\n')
            if line.startswith('event:'):
                event = line[6:].strip()
            elif line.startswith('data:'):
                data.append(line[5:].strip())
            elif not line and data:
                item = json.loads('\n'.join(data))
                if not isinstance(item, dict):
                    raise ValueError('invalid event')
                data = []
                session_id = item.get('session_id') or session_id
                if event == 'assistant.delta' and isinstance(item.get('delta'), str):
                    if first_ms is None:
                        first_ms = round((time.monotonic() - started) * 1000)
                    yield 'delta', {'text': item['delta']}
                elif event == 'assistant.completed':
                    reply = item.get('content') if isinstance(item.get('content'), str) else ''
                elif event == 'tool.started':
                    yield 'tool', {'phrase': tool_phrase(item.get('tool_name'), item.get('args'))}
                elif event == 'approval.request':
                    yield 'approval', item
                elif event == 'run.completed':
                    complete = True
                elif event in ('error', 'run.failed', 'run.cancelled', 'run.queued'):
                    yield 'error', {'error': 'Hermes could not complete this voice turn'}
                    return
                event = ''
        if not complete or not reply.strip():
            yield 'error', {'error': 'Hermes voice stream ended before completion'}
            return
        yield 'done', {'reply': reply.strip(), 'session_id': session_id,
            'timing': {'transport': 'api', 'first_text_ms': first_ms,
                       'total_ms': round((time.monotonic() - started) * 1000)}}
    except (ValueError, OSError, TimeoutError):
        yield 'error', {'error': 'Hermes voice stream could not be read'}
    finally:
        # A reader thread may be waiting on a keepalive. Shut down the socket
        # before closing its buffered file so cancellation reaches Hermes now.
        try:
            response.fp.raw._sock.shutdown(socket.SHUT_RDWR)
        except (AttributeError, OSError):
            pass
        response.close()
        reader.join(timeout=1)
