"""Where the app keeps the few credentials it holds itself, behind one small interface.

Only the app reads these: a broker such as azure_devops.py fetches a credential to start a tool, and agents get
results, never the credential. Nothing here logs, returns to an agent, or puts a value in an error message.

Backends, chosen by SCYLAX_SECRETS (default: keychain on a Mac):
- keychain        macOS login Keychain, generic passwords: service = name, account = account.
- azure-keyvault  Azure Key Vault named by SCYLAX_KEY_VAULT (a vault name or https URL). Signs in with the
                  container's managed identity (Container Apps / App Service, or the VM metadata endpoint), and
                  for local testing with the signed-in `az` CLI. Secret name: "<name>--<account>".

A secret is read only when it is needed and not cached; the Key Vault access token is cached until shortly
before it expires.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

KEY_VAULT_SCOPE = 'https://vault.azure.net'
KEY_VAULT_API = '7.4'


class SecretError(ValueError):
    """A secret is missing or its store is unavailable. The message says what to do, never a value."""


def backend():
    chosen = (os.environ.get('SCYLAX_SECRETS') or '').strip().lower()
    if chosen:
        if chosen not in ('keychain', 'azure-keyvault'):
            raise SecretError(f'Unknown secret store "{chosen}". Use keychain or azure-keyvault.')
        return chosen
    if os.environ.get('SCYLAX_KEY_VAULT'):
        return 'azure-keyvault'
    return 'keychain' if sys.platform == 'darwin' else 'azure-keyvault'


def get(name, account):
    """The secret's value. Raises SecretError, with how to store it, when it is not there."""
    _check(name, account)
    value = _keyvault_get(name, account) if backend() == 'azure-keyvault' else _keychain_get(name, account)
    if not value:
        raise SecretError('No credential is stored for ' + _label(name, account) + '. ' + how_to_store(name, account))
    return value


def exists(name, account):
    """Whether the secret is stored, without reading its value where the store allows that."""
    _check(name, account)
    try:
        return _keyvault_exists(name, account) if backend() == 'azure-keyvault' else _keychain_exists(name, account)
    except SecretError:
        return False


def how_to_store(name, account):
    """The command the owner runs to add or replace the secret (it prompts, so the value stays out of history)."""
    if backend() == 'azure-keyvault':
        vault = _vault_name()
        return (f'Store it in Azure Key Vault {vault}: in Terminal run  read -rs SECRET && printf %s "$SECRET" | '
                f'az keyvault secret set --vault-name {vault} --name {keyvault_name(name, account)} --file /dev/stdin '
                '>/dev/null; unset SECRET  (it reads the value without showing it or putting it on a command line).')
    return (f'Store it in the Keychain: in Terminal run  security add-generic-password -U -s {name} -a {account} -w  '
            '(it asks for the value, so it is not saved in your shell history).')


def keyvault_name(name, account):
    """Key Vault secret names allow letters, digits and dashes only."""
    raw = f'{name}--{account}'
    return re.sub(r'[^0-9A-Za-z-]', '-', raw)[:127]


def _check(name, account):
    for part in (name, account):
        if not isinstance(part, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,99}', part):
            raise SecretError('Invalid secret name.')


def _label(name, account):
    return f'{name} ({account})'


# --- macOS Keychain -------------------------------------------------------------------------------------------

def _security(*args):
    try:
        return subprocess.run(['/usr/bin/security', *args], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        raise SecretError('The Keychain is unavailable.') from None


def _keychain_exists(name, account):
    return _security('find-generic-password', '-s', name, '-a', account).returncode == 0


def _keychain_get(name, account):
    r = _security('find-generic-password', '-s', name, '-a', account, '-w')
    return r.stdout.strip() if r.returncode == 0 else ''


# --- Azure Key Vault ------------------------------------------------------------------------------------------

_token = {'value': None, 'expires': 0.0}
_token_lock = threading.Lock()


def _vault_name():
    raw = (os.environ.get('SCYLAX_KEY_VAULT') or '').strip()
    if not raw:
        raise SecretError('Set SCYLAX_KEY_VAULT to the Key Vault name to use Azure Key Vault.')
    host = urllib.parse.urlparse(raw).hostname if raw.startswith('https://') else None
    name = host.split('.')[0] if host else raw
    if not re.fullmatch(r'[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]', name):
        raise SecretError('SCYLAX_KEY_VAULT is not a valid Key Vault name.')
    return name


def _vault_url():
    return f'https://{_vault_name()}.vault.azure.net'


def _access_token():
    """A Key Vault access token: managed identity when running in Azure, else the local az CLI login."""
    with _token_lock:
        if _token['value'] and time.time() < _token['expires'] - 120:
            return _token['value']
        token, expires = _managed_identity_token() or _az_cli_token()
        _token.update(value=token, expires=expires)
        return token


def managed_identity_available():
    """Whether a managed identity can be asked for tokens: Container Apps / App Service set IDENTITY_ENDPOINT and
    IDENTITY_HEADER, and a VM opts in with SCYLAX_IMDS=1."""
    return bool((os.environ.get('IDENTITY_ENDPOINT') and os.environ.get('IDENTITY_HEADER'))
                or os.environ.get('SCYLAX_IMDS') == '1')


def managed_identity_token(resource):
    """(access token, expiry) from the managed identity for another Azure resource, such as Microsoft Graph.
    Raises SecretError when there is no managed identity or it cannot get a token."""
    found = _managed_identity_token(resource)
    if not found:
        raise SecretError('No managed identity is available here. It exists only when the app runs in Azure.')
    return found


def _managed_identity_token(resource=KEY_VAULT_SCOPE):
    endpoint, header = os.environ.get('IDENTITY_ENDPOINT'), os.environ.get('IDENTITY_HEADER')
    client = os.environ.get('AZURE_CLIENT_ID')  # a user-assigned identity, when the app has several
    if endpoint and header:  # Container Apps and App Service
        query = {'resource': resource, 'api-version': '2019-08-01', **({'client_id': client} if client else {})}
        request = urllib.request.Request(endpoint + '?' + urllib.parse.urlencode(query), headers={'X-IDENTITY-HEADER': header})
    elif os.environ.get('SCYLAX_IMDS') == '1':  # a VM: opt in, since probing the metadata address elsewhere only waits
        query = {'resource': resource, 'api-version': '2018-02-01', **({'client_id': client} if client else {})}
        request = urllib.request.Request('http://169.254.169.254/metadata/identity/oauth2/token?' + urllib.parse.urlencode(query),
                                         headers={'Metadata': 'true'})
    else:
        return None
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            data = json.loads(response.read())
    except (OSError, ValueError):
        raise SecretError('The managed identity could not get a token for ' + resource + '.') from None
    return data['access_token'], float(data.get('expires_on') or time.time() + 300)


def _az_cli_token():
    az = shutil.which('az') or next((p for p in ('/opt/homebrew/bin/az', '/usr/local/bin/az') if os.path.isfile(p)), None)
    if not az:
        raise SecretError('No managed identity and no Azure CLI: Key Vault cannot be reached.')
    try:
        r = subprocess.run([az, 'account', 'get-access-token', '--resource', KEY_VAULT_SCOPE, '-o', 'json'],
                           stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=30)
        data = json.loads(r.stdout) if r.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired, ValueError):
        data = None
    if not data or not data.get('accessToken'):
        raise SecretError('Sign in with `az login` to reach Key Vault from this machine.')
    return data['accessToken'], float(data.get('expires_on') or time.time() + 300)


def _keyvault_request(path):
    request = urllib.request.Request(f'{_vault_url()}{path}{"&" if "?" in path else "?"}api-version={KEY_VAULT_API}',
                                     headers={'Authorization': 'Bearer ' + _access_token()})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        if error.code in (401, 403):
            raise SecretError('This identity may not read that Key Vault secret. Grant it "Key Vault Secrets User".') from None
        raise SecretError(f'Key Vault answered {error.code}.') from None
    except (OSError, ValueError):
        raise SecretError('Key Vault is unreachable.') from None


def _keyvault_get(name, account):
    data = _keyvault_request('/secrets/' + keyvault_name(name, account))
    return (data or {}).get('value') or ''


def _keyvault_exists(name, account):
    # The versions list carries no values, so checking does not read the secret.
    data = _keyvault_request(f'/secrets/{keyvault_name(name, account)}/versions?maxresults=1')
    return bool(data and data.get('value'))
