"""Forward only Teams activities to the local JWT-authenticated Hermes adapter."""
import http.client
import os

ADAPTER_PORT = 3978
MAX_ACTIVITY_BYTES = 1024 * 1024


def handle(handler):
    """Public Teams entry point; dashboard tokens never authorize bot activities."""
    handler.close_connection = True
    if os.environ.get('MPA_STAGING_TEAMS_WEBHOOK') != '1':
        handler._send(404, {'error': 'Teams webhook is disabled'})
        return
    authorization = handler.headers.get('Authorization', '')
    if not authorization.startswith('Bearer ') or not authorization[7:].strip():
        handler._send(401, {'error': 'Teams authentication required'})
        return
    if handler.headers.get('Transfer-Encoding'):
        handler._send(400, {'error': 'Content-Length is required'})
        return
    try:
        length = int(handler.headers.get('Content-Length', '0'))
    except ValueError:
        length = 0
    if not 0 < length <= MAX_ACTIVITY_BYTES:
        handler._send(413 if length > MAX_ACTIVITY_BYTES else 400, {'error': 'Invalid activity size'})
        return
    if handler.headers.get('Content-Type', '').split(';')[0].strip().lower() != 'application/json':
        handler._send(415, {'error': 'Teams activity must be JSON'})
        return
    connection = http.client.HTTPConnection('127.0.0.1', ADAPTER_PORT, timeout=20)
    try:
        handler.connection.settimeout(20)
        body = handler.rfile.read(length)
        if len(body) != length:
            handler._send(400, {'error': 'Incomplete activity'})
            return
        # Fixed destination and path. Cookies/dashboard headers cannot cross this boundary.
        connection.request('POST', '/api/messages', body=body,
                           headers={'Authorization': authorization, 'Content-Type': 'application/json'})
        response = connection.getresponse()
        payload = response.read(MAX_ACTIVITY_BYTES + 1)
        if len(payload) > MAX_ACTIVITY_BYTES:
            raise ValueError('Oversized adapter response')
        handler.send_response(response.status)
        handler.send_header('Content-Type', 'application/json')
        handler.send_header('Content-Length', str(len(payload)))
        handler.send_header('Cache-Control', 'no-store')
        handler.send_header('Connection', 'close')
        handler.end_headers()
        handler.wfile.write(payload)
    except (OSError, ValueError, http.client.HTTPException):
        handler._send(502, {'error': 'Teams adapter is unavailable'})
    finally:
        connection.close()
