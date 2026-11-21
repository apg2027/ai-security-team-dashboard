"""Microsoft sign-in and opaque browser sessions for the independent Azure staging app."""
from functools import lru_cache
from contextlib import closing, contextmanager
import hashlib
from http.cookies import SimpleCookie, CookieError
import os
from pathlib import Path
import secrets
import sqlite3
import threading
import time
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

ORIGIN = 'https://mpa-dashboard-staging.bravepebble-0bea20bd.westeurope.azurecontainerapps.io'
SESSION_COOKIE = '__Host-mpa_session'
FLOW_COOKIE = '__Host-mpa_login_flow'
SESSION_SECONDS = 8 * 3600
AUTH_ENV_KEYS = {'MPA_LOGIN_ENABLED', 'MPA_LOGIN_TENANT_ID', 'MPA_LOGIN_ALLOWED_USER_ID',
                 'MPA_LOGIN_CLIENT_ID', 'MPA_LOGIN_CLIENT_SECRET'}


def enabled(environ=None):
    env = os.environ if environ is None else environ
    return env.get('MPA_LOGIN_ENABLED') == '1' and env.get('CONTAINER_APP_NAME') == 'mpa-dashboard-staging'


class LoginError(Exception):
    pass


class LoginService:
    def __init__(self, database, environ, client_factory=None, clock=time.time):
        for key in ('MPA_LOGIN_CLIENT_ID', 'MPA_LOGIN_TENANT_ID', 'MPA_LOGIN_ALLOWED_USER_ID'):
            UUID(environ[key])
        self.client_id = environ['MPA_LOGIN_CLIENT_ID']
        self.tenant_id = environ['MPA_LOGIN_TENANT_ID']
        self.allowed_user = environ['MPA_LOGIN_ALLOWED_USER_ID']
        secret = environ['MPA_LOGIN_CLIENT_SECRET']
        if not secret:
            raise ValueError('Staging login credential is missing')
        self.issuer = 'https://login.microsoftonline.com/' + self.tenant_id + '/v2.0'
        def microsoft_client():
            import msal
            return msal.ConfidentialClientApplication(self.client_id, client_credential=secret,
                authority='https://login.microsoftonline.com/' + self.tenant_id,
                exclude_scopes=['offline_access'], timeout=15, enable_pii_log=False)
        self.client_factory = client_factory or microsoft_client
        self.clock = clock
        self.database = Path(database)
        self.database.parent.mkdir(parents=True, exist_ok=True)
        with self._db() as db:
            db.execute('CREATE TABLE IF NOT EXISTS web_sessions (session_hash TEXT PRIMARY KEY, expires REAL NOT NULL, display_name TEXT NOT NULL)')
        self.database.chmod(0o600)
        self.pending = {}
        self.lock = threading.Lock()

    @contextmanager
    def _db(self):
        with closing(sqlite3.connect(self.database, timeout=10)) as db:
            with db:
                yield db

    def begin(self, address):
        with self.lock:
            self.pending = {k: v for k, v in self.pending.items() if v['expires'] > self.clock()}
            if len(self.pending) >= 64 or sum(v['address'] == address for v in self.pending.values()) >= 5:
                raise LoginError('Too many sign-in attempts. Please try again in a few minutes.')
            # Reserve the slot before the provider performs any network requests.
            flow_id = secrets.token_urlsafe(32)
            self.pending[flow_id] = {'expires': self.clock() + 600, 'address': address}
        try:
            client = self.client_factory()
            flow = client.initiate_auth_code_flow(scopes=[], redirect_uri=ORIGIN + '/auth/callback',
                                                  response_mode='query', prompt='select_account')
            if not flow.get('auth_uri') or not flow.get('state'):
                raise LoginError('Microsoft sign-in is unavailable. Please try again.')
            # Never navigate to a provider URL outside the configured Microsoft tenant.
            target = urlsplit(flow['auth_uri'])
            if target.scheme != 'https' or target.netloc != 'login.microsoftonline.com':
                raise LoginError('Microsoft sign-in is unavailable. Please try again.')
            with self.lock:
                self.pending[flow_id].update(client=client, flow=flow)
            return flow_id, flow['auth_uri']
        except Exception:
            with self.lock:
                self.pending.pop(flow_id, None)
            raise

    def complete(self, flow_id, response):
        with self.lock:
            pending = self.pending.pop(flow_id, None)
        if not pending or pending['expires'] <= self.clock() or 'flow' not in pending:
            raise LoginError('This sign-in has expired. Please try again.')
        try:
            result = pending['client'].acquire_token_by_auth_code_flow(pending['flow'], response)
        except Exception:
            raise LoginError('Sign-in could not be completed. Please try again.') from None
        claims = result.get('id_token_claims') or {}
        if (claims.get('oid') != self.allowed_user or claims.get('tid') != self.tenant_id
                or claims.get('aud') != self.client_id or claims.get('iss') != self.issuer
                or not isinstance(claims.get('exp'), (int, float)) or claims['exp'] <= self.clock()):
            raise LoginError('This account does not have access to this workspace.')
        token = secrets.token_urlsafe(32)
        with self._db() as db:
            db.execute('DELETE FROM web_sessions WHERE expires <= ?', (self.clock(),))
            db.execute('INSERT INTO web_sessions VALUES (?, ?, ?)',
                (hashlib.sha256(token.encode()).hexdigest(), self.clock() + SESSION_SECONDS,
                 str(claims.get('name') or 'Your account')[:100]))
        return token

    def user(self, token):
        if not token or len(token) > 128:
            return None
        with self._db() as db:
            row = db.execute('SELECT display_name FROM web_sessions WHERE session_hash = ? AND expires > ?',
                (hashlib.sha256(token.encode()).hexdigest(), self.clock())).fetchone()
        return row[0] if row else None

    def revoke(self, token):
        with self._db() as db:
            db.execute('DELETE FROM web_sessions WHERE session_hash = ?', (hashlib.sha256(token.encode()).hexdigest(),))


@lru_cache(maxsize=1)
def service(data_dir):
    return LoginService(Path(data_dir) / 'web-sessions.db', os.environ)


def cookie(headers, name):
    try:
        values = SimpleCookie(headers.get('Cookie', ''))
        return values[name].value if name in values else ''
    except CookieError:
        return ''


def redirect(handler, target, cookies=()):
    handler.send_response(303)
    handler.send_header('Location', target)
    handler.send_header('Cache-Control', 'no-store')
    handler.send_header('Referrer-Policy', 'no-referrer')
    for value in cookies:
        handler.send_header('Set-Cookie', value)
    handler.send_header('Content-Length', '0')
    handler.send_header('Connection', 'close')
    handler.end_headers()
    handler.close_connection = True


def browser_cookie(name, value, seconds):
    return f'{name}={value}; Path=/; Max-Age={seconds}; Secure; HttpOnly; SameSite=Lax'


def page(handler, message='', status=200):
    import html
    body = (Path(__file__).with_name('staging-login.html').read_text()
            .replace('<!-- login-message -->', '<p class="notice" role="alert">' + html.escape(message) + '</p>' if message else '')).encode()
    handler.send_response(status)
    handler.send_header('Content-Type', 'text/html; charset=utf-8')
    handler.send_header('Content-Length', str(len(body)))
    handler.send_header('Cache-Control', 'no-store')
    handler.send_header('Content-Security-Policy', "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
    handler.send_header('X-Content-Type-Options', 'nosniff')
    handler.send_header('Referrer-Policy', 'no-referrer')
    handler.end_headers()
    handler.wfile.write(body)


def handle(handler, data_dir):
    """Only the dedicated staging app exposes these routes; token APIs remain separate."""
    if not enabled():
        return False
    path = urlsplit(handler.path).path
    if path not in {'/login', '/login.css', '/auth/start', '/auth/callback', '/logout'}:
        return False
    if handler.command == 'GET' and path == '/login.css':
        handler._send_file('staging-login.css')
        return True
    try:
        login = service(str(data_dir))
        if handler.command == 'POST' and path == '/logout':
            handler.close_connection = True
            if handler.headers.get('Origin') != ORIGIN:
                handler._send(403, {'error': 'Sign out from this workspace only'})
                return True
            login.revoke(cookie(handler.headers, SESSION_COOKIE))
            redirect(handler, '/login', [browser_cookie(SESSION_COOKIE, '', 0), browser_cookie('jmc_auth', '', 0)])
        elif handler.command != 'GET':
            handler._send(405, {'error': 'Method not allowed'})
        elif path == '/login':
            if login.user(cookie(handler.headers, SESSION_COOKIE)):
                redirect(handler, '/')
            else:
                page(handler)
        elif path == '/auth/start':
            flow_id, uri = login.begin(handler.client_address[0])
            redirect(handler, uri, [browser_cookie(FLOW_COOKIE, flow_id, 600)])
        elif path == '/auth/callback':
            response = {k: v[0] for k, v in parse_qs(urlsplit(handler.path).query).items() if len(v) == 1}
            token = login.complete(cookie(handler.headers, FLOW_COOKIE), response)
            redirect(handler, '/', [browser_cookie(SESSION_COOKIE, token, SESSION_SECONDS), browser_cookie(FLOW_COOKIE, '', 0), browser_cookie('jmc_auth', '', 0)])
        else:
            handler._send(405, {'error': 'Method not allowed'})
    except LoginError as error:
        page(handler, str(error), 403 if path == '/auth/callback' else 429)
    except Exception:
        page(handler, 'Sign-in is temporarily unavailable. Please try again shortly.', 503)
    return True
