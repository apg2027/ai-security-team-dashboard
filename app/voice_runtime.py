"""Native Hermes session streaming, with no retry after a turn may have started."""
import json
import queue
import socket
import threading
import time
import urllib.error
import urllib.request


class Unavailable(Exception):
    """The transport rejected the request before starting an agent turn."""


def session_events(url, key, text, timeout=300):
    request = urllib.request.Request(url, data=json.dumps({'message': text}).encode(),
        headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json'}, method='POST')
    started = time.monotonic()
    try:
        response = urllib.request.urlopen(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        if code in (404, 405):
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
