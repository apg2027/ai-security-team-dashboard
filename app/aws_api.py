"""AWS for agents: the part the AWS Security and AWS Monitor connections share. It covers settings, signing in, signed
requests (Signature Version 4) and the tool catalogue (search, schema, argument checks, calls).

The app calls AWS's APIs itself, using only the standard library. How it signs in is the connection's "Sign in with"
setting, or SCYLAX_AWS_AUTH when set:
- keys: an IAM user's access key. The access key ID is saved with the connection; the secret access key is kept in the
  app's secret store (secret_store.py: the macOS Keychain locally, Azure Key Vault when hosted) under SECRET_NAME and
  read only to sign requests. It is never written to a file, returned, logged or put in an agent's environment. With a
  role ARN as well, the key only assumes that role and the role's temporary credentials make the calls.
- identity: no secret at all. When the app runs in Azure, its managed identity gets a token for Entra's token-exchange
  audience and AWS STS swaps it for the role's temporary credentials (AssumeRoleWithWebIdentity). The role must trust
  an IAM OpenID Connect provider for the Entra tenant.
The aws CLI and ~/.aws files are not used: their credentials would sit outside the secret store.

Results include text attackers can control (resource names, tags, user agents, request parameters, log lines), so reads
are labelled as untrusted for the agent.
"""
import datetime
import hashlib
import hmac
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

import connections as c
import secret_store
from native_tools import (CURSOR, END, FLAG, START, TIME, Catalogue, _check_value, _when, iso, lines, schema,  # noqa: F401
                          strings, text, top, when)

SECRET_NAME = 'scylax-aws'  # in the app's secret store; account = the access key ID
AUTH_MODES = ('keys', 'identity')
REGION = re.compile(r'[a-z]{2}-[a-z]+-\d{1,2}')  # the commercial partition (aws); not GovCloud or China
ACCESS_KEY = re.compile(r'A[KS]IA[A-Z2-7]{16}')
ROLE_ARN = re.compile(r'arn:aws:iam::\d{12}:role/[\w+=,.@/-]{1,512}')
EXTERNAL_ID = re.compile(r'[\w+=,.@:/-]{2,1224}')
WEB_IDENTITY_AUDIENCE = 'api://AzureADTokenExchange'
STS_VERSION = '2011-06-15'
LABEL = {'sts': 'AWS STS', 'iam': 'AWS IAM', 'ec2': 'Amazon EC2', 'securityhub': 'AWS Security Hub',
         'guardduty': 'Amazon GuardDuty', 'cloudtrail': 'AWS CloudTrail', 'monitoring': 'Amazon CloudWatch',
         'logs': 'CloudWatch Logs'}
CREDENTIAL_REFUSAL = {'InvalidClientTokenId', 'SignatureDoesNotMatch', 'ExpiredToken', 'ExpiredTokenException',
                      'UnrecognizedClientException', 'InvalidSignatureException', 'IncompleteSignature',
                      'AuthFailure', 'InvalidAccessKeyId'}
ACCESS_REFUSAL = {'AccessDenied', 'AccessDeniedException', 'UnauthorizedOperation', 'UnauthorizedAccess',
                  'AuthorizationError'}
THROTTLED = {'Throttling', 'ThrottlingException', 'TooManyRequestsException', 'RequestLimitExceeded',
             'RequestThrottled', 'RequestThrottledException', 'LimitExceededException'}


class ToolFailed(c.ConnectionError):
    """AWS answered and said the request failed (so a change did not happen as asked)."""


class Unanswered(c.ConnectionError):
    """No answer came back, so whether a change happened is unknown."""


# --- settings ----------------------------------------------------------------------------------------------------

def settings_from(body):
    """The sign-in fields from a save request, checked."""
    region = str(body.get('region') or '').strip().lower()
    auth = body.get('auth') or 'keys'
    key = str(body.get('access_key_id') or '').strip().upper()
    role = str(body.get('role_arn') or '').strip()
    external = str(body.get('external_id') or '').strip()
    if not REGION.fullmatch(region):
        raise c.ConnectionError('Enter the AWS Region, for example eu-west-1.')
    if auth not in AUTH_MODES:
        raise c.ConnectionError('Choose how to sign in to AWS.')
    if key and not ACCESS_KEY.fullmatch(key):
        raise c.ConnectionError('The access key ID is 20 characters starting with AKIA, from IAM > Users > Security credentials.')
    if auth == 'keys' and not key:
        raise c.ConnectionError('Enter the IAM user\'s access key ID.')
    if role and not ROLE_ARN.fullmatch(role):
        raise c.ConnectionError('The role ARN looks like arn:aws:iam::123456789012:role/ScylaxReadOnly.')
    if auth == 'identity' and not role:
        raise c.ConnectionError('Signing in with the Azure identity needs the AWS role ARN it assumes.')
    if external and not EXTERNAL_ID.fullmatch(external):
        raise c.ConnectionError('The external ID is 2 to 1224 letters, digits or +=,.@:/-.')
    if external and not role:
        raise c.ConnectionError('An external ID goes with a role ARN.')
    return {'region': region, 'auth': auth, 'access_key_id': key if auth == 'keys' else '', 'role_arn': role,
            'external_id': external}


def auth_mode(row):
    mode = (os.environ.get('SCYLAX_AWS_AUTH') or '').strip().lower() or (row or {}).get('auth') or 'keys'
    if mode not in AUTH_MODES:
        raise c.ConnectionError('SCYLAX_AWS_AUTH must be keys or identity.')
    return mode


def ready(row):
    """Whether the app can sign in, without reading the secret. Missing permissions show on first use."""
    row = row or {}
    try:
        mode = auth_mode(row)
    except c.ConnectionError:
        return False
    if not REGION.fullmatch(row.get('region') or ''):
        return False
    if mode == 'identity':
        return bool(ROLE_ARN.fullmatch(row.get('role_arn') or '') and secret_store.managed_identity_available())
    key = row.get('access_key_id') or ''
    return bool(ACCESS_KEY.fullmatch(key) and secret_store.exists(SECRET_NAME, key))


def setup_help(row):
    row = row or {}
    try:
        mode = auth_mode(row)
    except c.ConnectionError as error:
        return str(error)
    if not REGION.fullmatch(row.get('region') or ''):
        return 'Enter the AWS Region and the IAM user\'s access key ID (or a role for the Azure identity), and save.'
    if mode == 'identity':
        if not ROLE_ARN.fullmatch(row.get('role_arn') or ''):
            return 'Enter the ARN of the AWS role the Azure identity assumes.'
        if secret_store.managed_identity_available():
            return ('Signs in as this app\'s Azure managed identity and assumes the role. The role must trust an IAM '
                    'OpenID Connect provider for your Entra tenant, with audience ' + WEB_IDENTITY_AUDIENCE + '.')
        return 'A managed identity exists only when the app runs in Azure. On this computer, sign in with an access key.'
    key = row.get('access_key_id') or '<access-key-id>'
    return 'Store the access key\'s secret. ' + secret_store.how_to_store(SECRET_NAME, key)


def view(row, extra_fields=()):
    """The settings the panel shows, as fields it draws. No secret is read or returned."""
    row = row or {}
    try:
        auth = auth_mode(row)
    except c.ConnectionError:
        auth = 'keys'
    fields = [
        {'id': 'region', 'label': 'Region', 'value': row.get('region') or '', 'placeholder': 'eu-west-1'},
        {'id': 'auth', 'label': 'Sign in with', 'kind': 'select', 'value': auth,
         'options': [['keys', 'IAM access key (secret in the secret store)'], ['identity', 'Azure managed identity (when hosted)']]},
        {'id': 'access_key_id', 'label': 'Access key ID', 'value': row.get('access_key_id') or '', 'placeholder': 'AKIA…'},
        {'id': 'role_arn', 'label': 'Role ARN (optional with a key)', 'value': row.get('role_arn') or '',
         'placeholder': 'arn:aws:iam::123456789012:role/ScylaxSecurity'},
        {'id': 'external_id', 'label': 'External ID (optional)', 'value': row.get('external_id') or ''},
        {'id': 'secret', 'kind': 'secret'},  # where the panel shows how to store the secret
        *extra_fields]
    return {'fields': fields, 'secret_help': setup_help(row), 'secret_name': SECRET_NAME, 'auth': auth}


# --- signing in ----------------------------------------------------------------------------------------------------

_credentials = {}  # (mode, key, role, external, region) -> (access key, secret, session token, expires)
_credentials_lock = threading.Lock()


def credentials(row):
    """(access key ID, secret access key, session token or None) to sign with. A role's temporary credentials are
    cached until shortly before they expire; an IAM user's secret is read from the secret store each time."""
    mode = auth_mode(row)
    if not REGION.fullmatch(row.get('region') or ''):
        raise c.ConnectionError(setup_help(row))
    role = row.get('role_arn') or ''
    if mode == 'keys':
        key = row.get('access_key_id') or ''
        if not ACCESS_KEY.fullmatch(key):
            raise c.ConnectionError(setup_help(row))
        try:
            base = (key, secret_store.get(SECRET_NAME, key), None)
        except secret_store.SecretError as error:
            raise c.ConnectionError(str(error)) from None
        if not role:
            return base
    elif not ROLE_ARN.fullmatch(role):
        raise c.ConnectionError(setup_help(row))
    cache_key = (mode, row.get('access_key_id') or '', role, row.get('external_id') or '', row['region'])
    with _credentials_lock:
        cached = _credentials.get(cache_key)
        if cached and time.time() < cached[3] - 300:
            return cached[:3]
        if mode == 'keys':
            params = {'Action': 'AssumeRole', 'Version': STS_VERSION, 'RoleArn': role, 'RoleSessionName': 'scylax',
                      'DurationSeconds': '3600', **({'ExternalId': row['external_id']} if row.get('external_id') else {})}
            result = _send(row, 'sts', 'POST', '/', 'assume_role', creds=base, body=urllib.parse.urlencode(params).encode(),
                           headers={'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', 'Accept': 'text/xml'})
            found = _dig(xml_dict(result), 'AssumeRoleResult', 'Credentials')
        else:
            try:
                token = secret_store.managed_identity_token(WEB_IDENTITY_AUDIENCE)[0]
            except secret_store.SecretError as error:
                raise c.ConnectionError(str(error)) from None
            params = {'Action': 'AssumeRoleWithWebIdentity', 'Version': STS_VERSION, 'RoleArn': role,
                      'RoleSessionName': 'scylax', 'DurationSeconds': '3600', 'WebIdentityToken': token}
            result = _send(row, 'sts', 'POST', '/', 'assume_role', creds=None, body=urllib.parse.urlencode(params).encode(),
                           headers={'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', 'Accept': 'text/xml'})
            found = _dig(xml_dict(result), 'AssumeRoleWithWebIdentityResult', 'Credentials')
        if not isinstance(found, dict) or not found.get('AccessKeyId'):
            raise c.ConnectionError('AWS STS did not return credentials for the role.')
        expires = _when(found.get('Expiration'))
        entry = (found['AccessKeyId'], found['SecretAccessKey'], found.get('SessionToken'),
                 expires.timestamp() if expires else time.time() + 900)
        _credentials[cache_key] = entry
        return entry[:3]


def forget_credentials():
    with _credentials_lock:
        _credentials.clear()


# --- Signature Version 4 -------------------------------------------------------------------------------------------

def _quote(value):
    return urllib.parse.quote(str(value), safe='-_.~')


def sign(creds, method, host, path, query, headers, body, service, region, now=None):
    """Headers for a request signed with AWS Signature Version 4. path is already URL-encoded and query is a dict."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    stamp = now.strftime('%Y%m%dT%H%M%SZ')
    day = stamp[:8]
    access_key, secret, token = creds
    signed_headers = {k.lower(): ' '.join(str(v).split()) for k, v in headers.items()}
    signed_headers.update({'host': host, 'x-amz-date': stamp})
    if token:
        signed_headers['x-amz-security-token'] = token
    names = ';'.join(sorted(signed_headers))
    canonical_query = '&'.join(f'{_quote(k)}={_quote(v)}' for k, v in sorted((str(k), str(v)) for k, v in (query or {}).items()))
    canonical = '\n'.join([method, path or '/', canonical_query,
                           ''.join(f'{k}:{signed_headers[k]}\n' for k in sorted(signed_headers)), names,
                           hashlib.sha256(body or b'').hexdigest()])
    scope = f'{day}/{region}/{service}/aws4_request'
    to_sign = '\n'.join(['AWS4-HMAC-SHA256', stamp, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    key = ('AWS4' + secret).encode()
    for part in (day, region, service, 'aws4_request'):
        key = hmac.new(key, part.encode(), hashlib.sha256).digest()
    signature = hmac.new(key, to_sign.encode(), hashlib.sha256).hexdigest()
    out = {k: v for k, v in signed_headers.items() if k != 'host'}
    out['Authorization'] = f'AWS4-HMAC-SHA256 Credential={access_key}/{scope}, SignedHeaders={names}, Signature={signature}'
    return out


# --- calling AWS ---------------------------------------------------------------------------------------------------

def endpoint(service, region):
    """(host, signing region). IAM is global and signs in us-east-1."""
    if service == 'iam':
        return 'iam.amazonaws.com', 'us-east-1'
    return f'{service}.{region}.amazonaws.com', region


def _error(raw):
    """(code, message) from an AWS error body, JSON or XML."""
    text = raw.decode('utf-8', 'replace') if isinstance(raw, bytes) else str(raw or '')
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            code = str(data.get('__type') or data.get('Code') or data.get('code') or '').rsplit('#', 1)[-1]
            return code, str(data.get('message') or data.get('Message') or '')
    except ValueError:
        pass
    code = re.search(r'<Code>([^<]{1,200})</Code>', text)
    message = re.search(r'<Message>([^<]{1,2000})</Message>', text)
    return (code.group(1) if code else ''), (message.group(1) if message else '')


def _send(row, service, method, path, name, creds, body=b'', query=None, headers=None, timeout=60, needs=None,
          refusal_hint=None):
    host, region = endpoint(service, row['region'])
    url = f'https://{host}{path}' + ('?' + '&'.join(f'{_quote(k)}={_quote(v)}' for k, v in sorted(query.items())) if query else '')
    for attempt in range(4):
        all_headers = {'Accept': 'application/json', **(headers or {})}
        if creds:
            all_headers.update(sign(creds, method, host, path, query, headers or {}, body, service, region))
        request = urllib.request.Request(url, data=body if method != 'GET' else None, method=method, headers=all_headers)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            try:
                code, message = _error(error.read())
            except OSError:
                code, message = '', ''
            code = code or error.headers.get('x-amzn-ErrorType', '').split(':', 1)[0]
            if (code in THROTTLED or error.code == 429) and attempt < 3:
                time.sleep(2 ** attempt)
                continue
            text = f'{LABEL.get(service, service)} answered {error.code}' + (f' {code}' if code else '')
            if message:
                text += ': ' + message[:400]
            if code in CREDENTIAL_REFUSAL:
                forget_credentials()
                text += '. AWS did not accept the credentials: check the access key, its secret and that it is active.'
            elif code in ACCESS_REFUSAL or error.code == 403:
                text += f'. The AWS identity may be missing {needs or "a permission"} for this.'
            if refusal_hint:
                text += refusal_hint(code, message)
            raise ToolFailed(text) from None
        except (OSError, ValueError):
            raise Unanswered(f'{LABEL.get(service, service)} did not answer. Check the service before trying again.') from None
    raise ToolFailed(f'{LABEL.get(service, service)} kept refusing for too many requests. Wait a minute and try again.')


def request(row, service, method, path, name, *, needs=None, body=None, query=None, headers=None, timeout=60,
            refusal_hint=None):
    """One signed call as the connection's identity; returns the raw answer."""
    return _send(row, service, method, path, name, credentials(row), body=body or b'', query=query, headers=headers,
                 timeout=timeout, needs=needs, refusal_hint=refusal_hint)


def json_target(row, service, target, payload, name, *, version='1.1', **kw):
    """An AWS JSON protocol call (CloudTrail, CloudWatch Logs)."""
    raw = request(row, service, 'POST', '/', name, body=json.dumps(payload).encode(),
                  headers={'Content-Type': f'application/x-amz-json-{version}', 'X-Amz-Target': target}, **kw)
    return json.loads(raw) if raw else {}


def rest_json(row, service, method, path, name, payload=None, query=None, **kw):
    """A REST JSON call (Security Hub, GuardDuty)."""
    raw = request(row, service, method, path, name, query=query,
                  body=json.dumps(payload).encode() if payload is not None else b'',
                  headers={'Content-Type': 'application/json'} if payload is not None else None, **kw)
    return json.loads(raw) if raw else {}


def query_call(row, service, action, version, params, name, **kw):
    """An AWS Query protocol call (IAM, EC2, CloudWatch, STS); the XML answer as plain dicts and lists."""
    form = urllib.parse.urlencode({'Action': action, 'Version': version, **{k: str(v) for k, v in params.items()}}).encode()
    # Ask for XML: IAM, STS and CloudWatch answer in JSON when asked for it, in a different shape.
    raw = request(row, service, 'POST', '/', name, body=form,
                  headers={'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8', 'Accept': 'text/xml'}, **kw)
    return xml_dict(raw)


def caller(row):
    """Who the connection signs in as: account, ARN and user ID."""
    found = _dig(query_call(row, 'sts', 'GetCallerIdentity', STS_VERSION, {}, 'get_caller_identity'), 'GetCallerIdentityResult')
    return {'account': found.get('Account'), 'arn': found.get('Arn'), 'user_id': found.get('UserId')} if isinstance(found, dict) else {}


# --- answers -------------------------------------------------------------------------------------------------------

def _tag(element):
    return element.tag.rsplit('}', 1)[-1]


def _node(element):
    children = list(element)
    if not children:
        return (element.text or '').strip()
    if all(_tag(child) in ('member', 'item') for child in children):
        return [_node(child) for child in children]
    out = {}
    for child in children:
        key, value = _tag(child), _node(child)
        if key in out:
            out[key] = (out[key] if isinstance(out[key], list) else [out[key]]) + [value]
        else:
            out[key] = value
    return out


def xml_dict(raw):
    """An AWS XML answer as dicts and lists: member and item lists become lists, the namespace and ResponseMetadata go."""
    if not raw:
        return {}
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        raise ToolFailed('AWS returned an answer that could not be read.') from None
    out = _node(root)
    if isinstance(out, dict):
        out.pop('ResponseMetadata', None)
        out.pop('requestId', None)
    return out


def items(value):
    """A list from an XML answer, where an empty list arrives as '' and a single entry may not be wrapped."""
    if isinstance(value, list):
        return value
    if value in ('', None):
        return []
    return [value]


def _dig(value, *keys):
    for key in keys:
        if not isinstance(value, dict):
            return None
        value = value.get(key)
    return value
