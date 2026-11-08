"""Connect Alfred's terminal routes to Scylax's HTTP handler."""
import json
from types import SimpleNamespace


class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


class Stream:
    def __init__(self, generator, content_type):
        self.generator, self.content_type = generator, content_type


response_types = SimpleNamespace(Stream=Stream)
routes = {}


def route(method, path):
    def decorate(fn):
        routes[method, path] = fn
        return fn
    return decorate


import terminal_runtime
terminal_runtime.register(route, ApiError)


def handle(request, method, path):
    try:
        callback = routes.get((method, path))
        if callback is None:
            raise ApiError(404, 'Unknown terminal action')
        body = {}
        if method == 'POST':
            raw, error = request._read_body()
            if error:
                raise ApiError(400, error)
            try:
                body = json.loads(raw or b'{}')
            except ValueError:
                raise ApiError(400, 'Body must be JSON')
            if not isinstance(body, dict):
                raise ApiError(400, 'Body must be an object')
            if len(str(body.get('data', '')).encode()) > 65536:
                raise ApiError(413, 'Paste is limited to 64 KB')
            if path.endswith('/resize'):
                try:
                    body['cols'] = max(20, min(500, int(body.get('cols', 80))))
                    body['rows'] = max(5, min(200, int(body.get('rows', 24))))
                except (ValueError, TypeError):
                    raise ApiError(400, 'Terminal dimensions must be numbers')
        query = {key: values[0] for key, values in request._query().items()}
        result = callback(request, query, body)
        if not isinstance(result, Stream):
            request._send(200, result)
            return
        request.send_response(200)
        request.send_header('Content-Type', result.content_type)
        request.send_header('Cache-Control', 'no-store')
        request.send_header('Connection', 'close')
        request.end_headers()
        request.close_connection = True
        try:
            for chunk in result.generator:
                request.wfile.write(chunk)
                request.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            result.generator.close()
    except ApiError as error:
        request._send(error.status, {'error': error.message})
