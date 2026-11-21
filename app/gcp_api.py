"""Google Cloud for agents: the part the Google Cloud Security and Google Cloud Monitor connections share. It covers
settings, signing in and authorised requests. The tool catalogue is native_tools.py, shared with AWS.

The app calls Google's APIs itself, as a service account. How it signs in is the connection's "Sign in with" setting,
or SCYLAX_GCP_AUTH when set:
- key: a service account key. The account's email is saved with the connection; the key file's contents are kept in
  the app's secret store (secret_store.py: the macOS Keychain locally, Azure Key Vault when hosted) under SECRET_NAME
  and read only to sign the short-lived sign-in assertion (RS256, with the cryptography package). The key is never
  written to a file, returned, logged or put in an agent's environment. Google returns a one-hour access token, which
  is cached in memory.
- identity: no secret at all. When the app runs in Azure, its managed identity gets a token, Google's Security Token
  Service exchanges it through a workload identity pool provider, and the federated token impersonates the service
  account (which needs roles/iam.workloadIdentityUser for the pool's principal).
gcloud and Application Default Credentials are not used: those credentials are a person's, and sit outside the store.

Results include text attackers can control (resource names, labels, user agents, request fields, log lines), so reads
are labelled as untrusted for the agent.
"""
import base64
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import connections as c
import secret_store
from native_tools import (CURSOR, END, START, Catalogue, iso, lines, schema, strings, text, top, when)  # noqa: F401

SECRET_NAME = 'scylax-gcp'  # in the app's secret store; account = the service account email with @ as _
AUTH_MODES = ('key', 'identity')
PROJECT = re.compile(r'[a-z][a-z0-9-]{4,28}[a-z0-9]')
ORGANIZATION = re.compile(r'\d{1,20}')
SERVICE_ACCOUNT = re.compile(r'[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com'
                             r'|[a-z0-9-]{1,63}@(?:appspot|developer)\.gserviceaccount\.com|\d{6,20}-compute@developer\.gserviceaccount\.com')
PROVIDER_NAME = re.compile(r'//iam\.googleapis\.com/projects/\d{1,20}/locations/global/workloadIdentityPools/'
                           r'[a-z0-9-]{4,32}/providers/[a-z0-9-]{4,32}')
AZURE_RESOURCE = re.compile(r'(api://)?[\w.:/-]{3,200}')
DEFAULT_AZURE_RESOURCE = 'api://AzureADTokenExchange'
SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
TOKEN_URL = 'https://oauth2.googleapis.com/token'
STS_URL = 'https://sts.googleapis.com/v1/token'
IAM_CREDENTIALS = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'
LABEL = {'securitycenter': 'Security Command Center', 'iam': 'Google Cloud IAM', 'compute': 'Compute Engine',
         'cloudresourcemanager': 'Resource Manager', 'logging': 'Cloud Logging', 'monitoring': 'Cloud Monitoring',
         'oauth2': 'Google sign-in', 'sts': 'Google Security Token Service', 'iamcredentials': 'IAM Credentials'}


class ToolFailed(c.ConnectionError):
    """Google answered and said the request failed (so a change did not happen as asked)."""


class Unanswered(c.ConnectionError):
    """No answer came back, so whether a change happened is unknown."""


# --- settings ----------------------------------------------------------------------------------------------------

def secret_account(email):
    """The secret store's account name for a service account (the store does not allow @)."""
    return email.replace('@', '_')


def settings_from(body):
    project = str(body.get('project_id') or '').strip().lower()
    auth = body.get('auth') or 'key'
    email = str(body.get('service_account') or '').strip().lower()
    organization = str(body.get('organization_id') or '').strip()
    provider = str(body.get('workload_provider') or '').strip()
    resource = str(body.get('azure_resource') or '').strip()
    if not PROJECT.fullmatch(project):
        raise c.ConnectionError('Enter the Google Cloud project ID, for example my-security-project.')
    if auth not in AUTH_MODES:
        raise c.ConnectionError('Choose how to sign in to Google Cloud.')
    if not SERVICE_ACCOUNT.fullmatch(email):
        raise c.ConnectionError('Enter the service account\'s email, for example scylax@my-project.iam.gserviceaccount.com.')
    if organization and not ORGANIZATION.fullmatch(organization):
        raise c.ConnectionError('The organization ID is a number, from IAM & Admin > Settings.')
    if auth == 'identity':
        if not PROVIDER_NAME.fullmatch(provider):
            raise c.ConnectionError('Enter the workload identity provider, like //iam.googleapis.com/projects/123/locations/'
                                    'global/workloadIdentityPools/azure/providers/scylax.')
        if resource and not AZURE_RESOURCE.fullmatch(resource):
            raise c.ConnectionError('The Azure token audience is an app ID URI, for example api://AzureADTokenExchange.')
    return {'project_id': project, 'auth': auth, 'service_account': email, 'organization_id': organization,
            'workload_provider': provider if auth == 'identity' else '',
            'azure_resource': resource if auth == 'identity' else ''}


def auth_mode(row):
    mode = (os.environ.get('SCYLAX_GCP_AUTH') or '').strip().lower() or (row or {}).get('auth') or 'key'
    if mode not in AUTH_MODES:
        raise c.ConnectionError('SCYLAX_GCP_AUTH must be key or identity.')
    return mode


def ready(row):
    """Whether the app can sign in, without reading the secret. Missing roles and disabled APIs show on first use."""
    row = row or {}
    try:
        mode = auth_mode(row)
    except c.ConnectionError:
        return False
    email = row.get('service_account') or ''
    if not PROJECT.fullmatch(row.get('project_id') or '') or not SERVICE_ACCOUNT.fullmatch(email):
        return False
    if mode == 'identity':
        return bool(PROVIDER_NAME.fullmatch(row.get('workload_provider') or '') and secret_store.managed_identity_available())
    return secret_store.exists(SECRET_NAME, secret_account(email))


def how_to_store(email):
    """A key file is too long to paste at a Terminal prompt (macOS stops at 1024 characters), so on a Mac it goes in
    through security's own command reader: the key is on no command line and in no shell history."""
    account = secret_account(email)
    if secret_store.backend() == 'keychain':
        return ('Store the key file in the Keychain: in Terminal run  printf \'add-generic-password -U -s '
                f'{SECRET_NAME} -a {account} -w %s\\n\' "$(base64 < /path/to/key.json | tr -d \'\\n\')" | security -i  '
                '(replace the path; the key stays off the command line and out of your shell history). Then delete the '
                'downloaded key file.')
    return secret_store.how_to_store(SECRET_NAME, account) + ' Store the whole key file (JSON); base64 of it works too.'


def setup_help(row):
    row = row or {}
    try:
        mode = auth_mode(row)
    except c.ConnectionError as error:
        return str(error)
    email = row.get('service_account') or ''
    if not PROJECT.fullmatch(row.get('project_id') or '') or not SERVICE_ACCOUNT.fullmatch(email):
        return 'Enter the project ID and the service account\'s email, and save.'
    if mode == 'identity':
        if not PROVIDER_NAME.fullmatch(row.get('workload_provider') or ''):
            return 'Enter the workload identity provider the Azure identity signs in through.'
        if secret_store.managed_identity_available():
            return ('Signs in as this app\'s Azure managed identity through the workload identity provider, then acts as '
                    'the service account. Grant the pool\'s principal roles/iam.workloadIdentityUser on it.')
        return 'A managed identity exists only when the app runs in Azure. On this computer, sign in with a key.'
    return how_to_store(email)


def view(row, extra_fields=()):
    """The settings the panel shows, as fields it draws. No secret is read or returned."""
    row = row or {}
    try:
        auth = auth_mode(row)
    except c.ConnectionError:
        auth = 'key'
    fields = [
        {'id': 'project_id', 'label': 'Project ID', 'value': row.get('project_id') or '', 'placeholder': 'my-security-project'},
        {'id': 'auth', 'label': 'Sign in with', 'kind': 'select', 'value': auth,
         'options': [['key', 'Service account key (in the secret store)'], ['identity', 'Azure managed identity (when hosted)']]},
        {'id': 'service_account', 'label': 'Service account', 'value': row.get('service_account') or '',
         'placeholder': 'scylax@my-project.iam.gserviceaccount.com'},
        {'id': 'organization_id', 'label': 'Organization ID (optional)', 'value': row.get('organization_id') or '',
         'placeholder': '123456789012', 'hint': 'With it, findings cover the whole organization instead of this project.'},
        {'id': 'workload_provider', 'label': 'Workload identity provider (Azure identity only)',
         'value': row.get('workload_provider') or '',
         'placeholder': '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/azure/providers/scylax'},
        {'id': 'azure_resource', 'label': 'Azure token audience (Azure identity only)', 'value': row.get('azure_resource') or '',
         'placeholder': DEFAULT_AZURE_RESOURCE},
        {'id': 'secret', 'kind': 'secret'},
        *extra_fields]
    return {'fields': fields, 'secret_help': setup_help(row), 'secret_name': SECRET_NAME, 'auth': auth}


# --- signing in ----------------------------------------------------------------------------------------------------

_tokens = {}  # (mode, email, provider) -> (token, expires)
_tokens_lock = threading.Lock()


def _b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def parse_key(raw, email):
    """The key file's private key and key ID, from the stored JSON (or base64 of it)."""
    text_ = (raw or '').strip()
    if not text_.startswith('{'):
        try:
            text_ = base64.b64decode(text_, validate=False).decode()
        except (ValueError, UnicodeDecodeError):
            raise c.ConnectionError('The stored Google Cloud key is not a key file (JSON) or base64 of one.') from None
    try:
        key = json.loads(text_)
    except ValueError:
        raise c.ConnectionError('The stored Google Cloud key is not a key file (JSON) or base64 of one.') from None
    if not isinstance(key, dict) or key.get('type') != 'service_account' or not key.get('private_key'):
        raise c.ConnectionError('The stored key is not a service account key file.')
    if str(key.get('client_email') or '').lower() != email:
        raise c.ConnectionError('The stored key belongs to a different service account than the connection names.')
    return key['private_key'], str(key.get('private_key_id') or '')


def assertion(private_key, key_id, email, now=None):
    """The signed JWT Google swaps for an access token (RFC 7523)."""
    try:
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import padding
    except ImportError:
        raise c.ConnectionError('Signing in with a service account key needs the Python package cryptography, which the '
                                'desktop app includes. Run the app there, or sign in with the Azure identity.') from None
    now = int(now or time.time())
    header = {'alg': 'RS256', 'typ': 'JWT', **({'kid': key_id} if key_id else {})}
    claims = {'iss': email, 'sub': email, 'aud': TOKEN_URL, 'scope': SCOPE, 'iat': now, 'exp': now + 3600}
    signing_input = _b64url(json.dumps(header, separators=(',', ':')).encode()) + '.' + \
        _b64url(json.dumps(claims, separators=(',', ':')).encode())
    try:
        key = serialization.load_pem_private_key(private_key.encode(), password=None)
        signature = key.sign(signing_input.encode(), padding.PKCS1v15(), hashes.SHA256())
    except (ValueError, TypeError):
        raise c.ConnectionError('The stored key\'s private key could not be read.') from None
    return signing_input + '.' + _b64url(signature)


def _post(url, service, payload, name, form=False, token=None):
    body = urllib.parse.urlencode(payload).encode() if form else json.dumps(payload).encode()
    headers = {'Content-Type': 'application/x-www-form-urlencoded' if form else 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    return _send(url, 'POST', service, name, body, headers)


def token(row):
    """An access token for the service account, cached until shortly before it expires."""
    mode = auth_mode(row)
    email = row.get('service_account') or ''
    if not SERVICE_ACCOUNT.fullmatch(email):
        raise c.ConnectionError(setup_help(row))
    key = (mode, email, row.get('workload_provider') or '')
    with _tokens_lock:
        cached = _tokens.get(key)
        if cached and time.time() < cached[1] - 300:
            return cached[0]
        if mode == 'key':
            try:
                stored = secret_store.get(SECRET_NAME, secret_account(email))
            except secret_store.SecretError as error:
                raise c.ConnectionError(str(error)) from None
            private_key, key_id = parse_key(stored, email)
            answer = _post(TOKEN_URL, 'oauth2', {'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                                                 'assertion': assertion(private_key, key_id, email)}, 'sign_in', form=True)
            found, expires = answer.get('access_token'), time.time() + float(answer.get('expires_in') or 3600)
        else:
            provider = row.get('workload_provider') or ''
            if not PROVIDER_NAME.fullmatch(provider):
                raise c.ConnectionError(setup_help(row))
            try:
                azure = secret_store.managed_identity_token(row.get('azure_resource') or DEFAULT_AZURE_RESOURCE)[0]
            except secret_store.SecretError as error:
                raise c.ConnectionError(str(error)) from None
            federated = _post(STS_URL, 'sts', {
                'grantType': 'urn:ietf:params:oauth:grant-type:token-exchange', 'audience': provider, 'scope': SCOPE,
                'requestedTokenType': 'urn:ietf:params:oauth:token-type:access_token',
                'subjectTokenType': 'urn:ietf:params:oauth:token-type:jwt', 'subjectToken': azure}, 'sign_in').get('access_token')
            if not federated:
                raise c.ConnectionError('Google\'s Security Token Service did not accept the Azure identity.')
            answer = _post(IAM_CREDENTIALS + urllib.parse.quote(email, safe='@') + ':generateAccessToken', 'iamcredentials',
                           {'scope': [SCOPE], 'lifetime': '3600s'}, 'sign_in', token=federated)
            found = answer.get('accessToken')
            moment = when(answer['expireTime']) if answer.get('expireTime') else None
            expires = moment.timestamp() if moment else time.time() + 900
        if not found:
            raise c.ConnectionError('Google did not return an access token for the service account.')
        _tokens[key] = (found, expires)
        return found


def forget_tokens():
    with _tokens_lock:
        _tokens.clear()


# --- calling Google ------------------------------------------------------------------------------------------------

def _refusal(raw):
    """(status, message, reason) from a Google error body."""
    try:
        data = json.loads(raw)
    except (ValueError, TypeError):
        return '', '', ''
    error = data.get('error') if isinstance(data, dict) else None
    if isinstance(error, str):  # the OAuth endpoints: {"error": "invalid_grant", "error_description": "..."}
        return error, str(data.get('error_description') or ''), ''
    if not isinstance(error, dict):
        return '', '', ''
    reasons = [d.get('reason') for d in error.get('details') or [] if isinstance(d, dict) and d.get('reason')]
    reasons += [e.get('reason') for e in error.get('errors') or [] if isinstance(e, dict) and e.get('reason')]
    return str(error.get('status') or ''), str(error.get('message') or ''), str(reasons[0] if reasons else '')


def _send(url, method, service, name, body=None, headers=None, needs=None, timeout=60):
    label = LABEL.get(service, service)
    for attempt in range(4):
        request = urllib.request.Request(url, data=body, method=method, headers={'Accept': 'application/json', **(headers or {})})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                raw = response.read()
            return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as error:
            try:
                status, message, reason = _refusal(error.read())
            except OSError:
                status, message, reason = '', '', ''
            if error.code in (429, 503) and attempt < 3:
                time.sleep(2 ** attempt)
                continue
            text_ = f'{label} answered {error.code}' + (f' {status}' if status else '') + (f': {message[:400]}' if message else '')
            if error.code == 401 or status in ('invalid_grant', 'UNAUTHENTICATED'):
                forget_tokens()
                text_ += '. Google did not accept the sign-in: check the service account, its key, and that both are enabled.'
            elif reason in ('SERVICE_DISABLED', 'accessNotConfigured') or 'has not been used in project' in message:
                text_ += '. This is an API that is not turned on in the project, not a missing role: enable it in APIs & Services.'
            elif error.code == 403:
                text_ += f'. The service account may be missing {needs or "a role"} for this.'
            raise ToolFailed(text_) from None
        except (OSError, ValueError):
            raise Unanswered(f'{label} did not answer. Check the service before trying again.') from None
    raise ToolFailed(f'{label} kept refusing for too many requests. Wait a minute and try again.')


def request(row, method, url, name, *, payload=None, query=None, needs=None, timeout=60):
    """One authorised call as the connection's service account; returns the answer as JSON."""
    service = urllib.parse.urlparse(url).hostname.split('.', 1)[0]
    if query:
        url += '?' + urllib.parse.urlencode(query, doseq=True, quote_via=urllib.parse.quote)
    headers = {'Authorization': 'Bearer ' + token(row)}
    body = None
    if payload is not None:
        body = json.dumps(payload).encode()
        headers['Content-Type'] = 'application/json'
    return _send(url, method, service, name, body, headers, needs, timeout)


def quote_value(value):
    """A string for a Google filter expression, inside double quotes."""
    return '"' + str(value).replace('\\', '\\\\').replace('"', '\\"') + '"'


def last(value):
    """The last part of a Google resource URL (a zone, a machine type)."""
    return value.rsplit('/', 1)[-1] if isinstance(value, str) else value
