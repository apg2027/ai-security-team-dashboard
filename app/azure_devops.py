"""Azure DevOps for agents, through Microsoft's Azure DevOps MCP server (@azure-devops/mcp, pinned below).

The app starts the server itself for each request. How it signs in is the connection's saved "Sign in with"
setting (connections.json, so the dashboard and every agent's tool process agree), or SCYLAX_ADO_AUTH when set:
- pat (default): a personal access token that the owner keeps in the app's secret store (secret_store.py: the macOS
  Keychain locally, Azure Key Vault when hosted). The token is read only to hand it to that one server process: it
  is never written to a file, returned, logged or put in an agent's environment.
- identity: no stored token. Hosted in Azure, the app's managed identity, added as a user of the DevOps
  organization; on a Mac, the signed-in `az` CLI. The server fetches short-lived Entra tokens itself. When the
  organization is reached with a different account from the one `az` normally uses, sign that account in to its
  own az profile (AZ_PROFILE, see az_login_command) and DevOps uses it while everything else keeps the usual login. Agents reach DevOps only through the scylax_connection tools,
so the usual rules apply: reads run straight away, and anything that could change DevOps waits in the owner review
queue (connection_actions) unless the connection is set to full access.

A tool counts as a read only when it is listed in READS (or MIXED, for the read actions of a tool that can also
change things). Everything else, including any tool a later server version adds, is treated as a change.
"""
import base64
import json
import os
import queue
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import connections as c
import secret_store

PROVIDER = 'azure_devops'
PREFIX = 'AZURE_DEVOPS_'
PACKAGE = '@azure-devops/mcp@2.11.0'
SECRET_NAME = 'scylax-azure-devops'  # in the app's secret store (secret_store.py); account = organization
KEYCHAIN_SERVICE = SECRET_NAME
AUTH_MODES = ('pat', 'identity')
# What the server's Azure sign-in may see in identity mode: where the managed identity answers and which one to use.
# Never a client secret: a stored secret is what this mode exists to avoid.
IDENTITY_VARS = ('IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'IDENTITY_SERVER_THUMBPRINT', 'IMDS_ENDPOINT', 'MSI_ENDPOINT',
                 'MSI_SECRET', 'AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_FEDERATED_TOKEN_FILE', 'AZURE_AUTHORITY_HOST')
ORGANIZATION = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,48}[A-Za-z0-9])?')

# Read-only in 2.11.0 (the server marks each of these readOnlyHint).
READS = frozenset({
    'core_list_project_teams', 'core_list_projects', 'core_get_identity_ids', 'work',
    'pipelines_build', 'pipelines_build_log', 'pipelines_definition', 'pipelines_run',
    'repo_repository', 'repo_pull_request', 'repo_pull_request_org', 'repo_pull_request_thread', 'repo_branch',
    'repo_file', 'repo_search_commits', 'wit_work_item', 'wit_query', 'wit_work_item_attachment', 'wiki', 'testplan',
    'testplan_show_test_results_from_build_id', 'search_code', 'search_wiki', 'search_workitem',
    'advsec_get_alerts', 'advsec_get_alert_details',
})
# Tools whose "action" decides: these actions only read. Others ("reorder" a backlog) are changes.
MIXED = {'pipelines_artifact': frozenset({'list', 'download'}), 'wit_backlog': frozenset({'list', 'list_work_items'})}


class ToolFailed(c.ConnectionError):
    """DevOps answered and said the tool failed (so a change did not happen as asked)."""


_tools = {}  # organization -> (time, tools)
_TOOLS_SECONDS = 600


def organization(row):
    org = (row or {}).get('organization') or ''
    if not isinstance(org, str) or not ORGANIZATION.fullmatch(org):
        raise c.ConnectionError('Choose the Azure DevOps organization first.')
    return org


def auth_mode():
    """'pat' or 'identity'. SCYLAX_ADO_AUTH wins when set (a hosted deployment pins it); otherwise the connection's
    saved setting, which every process reads from the same file; otherwise pat. Raises ConnectionError for anything
    else."""
    mode = (os.environ.get('SCYLAX_ADO_AUTH') or '').strip().lower()
    if not mode:
        saved = c.load().get(PROVIDER)
        mode = str((saved if isinstance(saved, dict) else {}).get('auth') or 'pat').strip().lower()
    if mode not in AUTH_MODES:
        raise c.ConnectionError('SCYLAX_ADO_AUTH must be pat or identity.')
    return mode


def in_azure():
    """Whether a managed (or workload) identity is there to sign in with: Container Apps and App Service set
    IDENTITY_ENDPOINT, AKS workload identity sets AZURE_FEDERATED_TOKEN_FILE, and a VM opts in with SCYLAX_IMDS=1."""
    return bool((os.environ.get('IDENTITY_ENDPOINT') and os.environ.get('IDENTITY_HEADER'))
                or os.environ.get('AZURE_FEDERATED_TOKEN_FILE') or os.environ.get('SCYLAX_IMDS') == '1')


def _az():
    found = shutil.which('az')
    for path in (found, '/opt/homebrew/bin/az', '/usr/local/bin/az'):
        if path and Path(path).is_file():
            return path
    return None


AZ_PROFILE = Path.home() / '.scylax' / 'azure-devops'  # an az config folder used for DevOps only, when present


def az_profile():
    """The az config folder for DevOps: AZ_PROFILE once an account is signed in there, else the usual one."""
    if (AZ_PROFILE / 'azureProfile.json').is_file():
        return str(AZ_PROFILE)
    return os.environ.get('AZURE_CONFIG_DIR') or ''


def az_login_command():
    return f'AZURE_CONFIG_DIR={AZ_PROFILE} az login --allow-no-subscriptions'


def has_token(org):
    """Whether the app has a way to sign in to this organization, without reading any secret: a stored token in
    pat mode; in identity mode, a managed identity or the az CLI (whether DevOps accepts it shows on first use)."""
    try:
        if auth_mode() == 'identity':
            return in_azure() or bool(_az())
    except c.ConnectionError:
        return False
    return secret_store.exists(SECRET_NAME, org)


def token_help(org='<organization>'):
    try:
        mode = auth_mode()
    except c.ConnectionError as error:
        return str(error)
    if mode == 'pat':
        return 'Store an Azure DevOps personal access token first. ' + secret_store.how_to_store(SECRET_NAME, org)
    if in_azure():
        return (f"Signs in as this app's managed identity. Add that identity to dev.azure.com/{org} under Organization "
                'settings > Users, then give it access to the projects agents should see.')
    if _az():
        return (f'Signs in with the Azure CLI. Run  az login  as a user of dev.azure.com/{org}, or, to use a '
                f'different account for DevOps only,  {az_login_command()}')
    return 'Install the Azure CLI, then run  az login  as a user of dev.azure.com/' + org + '.'


def _token(org):
    try:
        return secret_store.get(SECRET_NAME, org)
    except secret_store.SecretError as error:
        raise c.ConnectionError(str(error)) from None


def _npx():
    found = shutil.which('npx')
    for path in (found, '/opt/homebrew/bin/npx', '/usr/local/bin/npx'):
        if path and Path(path).is_file():
            return path
    raise c.ConnectionError('Node.js (npx) is needed for Azure DevOps. Install Node.js, then try again.')


def _command(npx):
    """How to start the pinned server. npx takes about 4 seconds to do it; node on the copy npx already
    installed takes half a second, so that is used when it is there and is exactly the pinned version."""
    name, _, version = PACKAGE.rpartition('@')
    node = Path(npx).with_name('node')
    if node.is_file():
        for root in sorted((Path.home() / '.npm' / '_npx').glob('*/node_modules/' + name), reverse=True):
            try:
                if json.loads((root / 'package.json').read_text()).get('version') == version and (root / 'dist/index.js').is_file():
                    return [str(node), str(root / 'dist/index.js')]
            except (OSError, ValueError):
                continue
    return [npx, '-y', PACKAGE]


def _launch(org, npx):
    """The sign-in arguments and environment for the server. A small environment on purpose: the server needs to
    find Node and npm's cache, plus what its sign-in needs, and nothing else of ours."""
    path = [str(Path(npx).parent), '/usr/bin', '/bin']
    env = {'HOME': str(Path.home())}
    if auth_mode() == 'pat':
        env['PERSONAL_ACCESS_TOKEN'] = base64.b64encode((':' + _token(org)).encode()).decode()
        args = ['-a', 'pat']
    elif in_azure():
        env.update({k: os.environ[k] for k in IDENTITY_VARS if os.environ.get(k)})
        # Select the DevOps identity only in this child; Vertex keeps the process-wide identity.
        client = (os.environ.get('SCYLAX_ADO_CLIENT_ID') or '').strip()
        if client:
            env['AZURE_CLIENT_ID'] = client
        env['AZURE_TOKEN_CREDENTIALS'] = 'prod'  # managed or workload identity only, never a developer sign-in
        args = ['-a', 'env']
    else:
        az = _az()
        if not az:
            raise c.ConnectionError(token_help(org))
        path.insert(1, str(Path(az).parent))
        if az_profile():
            env['AZURE_CONFIG_DIR'] = az_profile()
        tenant = (os.environ.get('SCYLAX_ADO_TENANT') or '').strip()
        args = ['-a', 'azcli', *(['-t', tenant] if tenant else [])]
    env['PATH'] = os.pathsep.join(dict.fromkeys(path))
    return args, env


def _session(org, requests, timeout=90):
    """Start the server, send initialize plus each (method, params), return the results in order."""
    npx = _npx()
    args, env = _launch(org, npx)
    with tempfile.TemporaryDirectory(prefix='scylax-ado-') as work:
        try:
            proc = subprocess.Popen([*_command(npx), org, *args], cwd=work, env=env, stdin=subprocess.PIPE,
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        except OSError:
            raise c.ConnectionError('Azure DevOps could not be started.') from None
        lines = queue.Queue()
        threading.Thread(target=lambda: [lines.put(line) for line in proc.stdout] + [lines.put(None)], daemon=True).start()
        deadline = time.monotonic() + timeout

        def send(message):
            proc.stdin.write(json.dumps(message) + '\n')
            proc.stdin.flush()

        def answer(key):
            while True:
                try:
                    line = lines.get(timeout=max(0.1, deadline - time.monotonic()))
                except queue.Empty:
                    raise c.ConnectionError('Azure DevOps did not answer in time.') from None
                if line is None:
                    raise c.ConnectionError('Azure DevOps stopped unexpectedly. Check the organization and sign-in.')
                try:
                    message = json.loads(line)
                except ValueError:
                    continue
                if isinstance(message, dict) and message.get('id') == key:
                    if message.get('error'):
                        raise c.ConnectionError('Azure DevOps refused the request: '
                                                + str(message['error'].get('message', ''))[:300])
                    return message.get('result') or {}

        try:
            send({'jsonrpc': '2.0', 'id': 0, 'method': 'initialize', 'params': {
                'protocolVersion': '2024-11-05', 'capabilities': {}, 'clientInfo': {'name': 'scylax', 'version': '1'}}})
            answer(0)
            send({'jsonrpc': '2.0', 'method': 'notifications/initialized'})
            results = []
            for key, (method, params) in enumerate(requests, start=1):
                send({'jsonrpc': '2.0', 'id': key, 'method': method, 'params': params})
                results.append(answer(key))
            return results
        finally:
            try:
                proc.stdin.close()
            except OSError:
                pass
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()


def tools(row):
    org = organization(row)
    cached = _tools.get(org)
    if cached and time.monotonic() - cached[0] < _TOOLS_SECONDS:
        return cached[1]
    listed = _session(org, [('tools/list', {})], timeout=120)[0].get('tools') or []
    found = {t['name']: t for t in listed if isinstance(t, dict) and isinstance(t.get('name'), str)}
    _tools[org] = (time.monotonic(), found)
    return found


def tool_name(slug):
    if not isinstance(slug, str) or not slug.startswith(PREFIX):
        raise c.ConnectionError('Choose an action belonging to this connection.')
    return slug[len(PREFIX):].lower()


def slug_of(name):
    return PREFIX + name.upper()


def is_read(name, arguments):
    if (arguments or {}).get('destinationPath'):
        return False  # downloads land in a folder the agent cannot see; ask for the content instead
    if name in READS:
        return True
    return name in MIXED and (arguments or {}).get('action') in MIXED[name]


def check_arguments(arguments):
    if not isinstance(arguments, dict):
        raise c.ConnectionError('Arguments must be an object.')
    if arguments.get('destinationPath'):
        raise c.ConnectionError('Leave out destinationPath; artifacts are returned as content.')


def _tool(row, slug):
    name = tool_name(slug)
    found = tools(row).get(name)
    if not found:
        raise c.ConnectionError('Azure DevOps has no action called ' + slug + '. Search for actions first.')
    return name, found


def search(row, query):
    words = [w for w in re.findall(r'[a-z0-9]+', query.lower()) if len(w) > 1]
    ranked = []
    for name, tool in tools(row).items():
        text = (name.replace('_', ' ') + ' ' + str(tool.get('description') or '')).lower()
        score = sum(3 if w in name else 1 for w in words if w in text)
        if score or not words:
            ranked.append((-score, name, tool))
    ranked.sort()
    result = []
    for _, name, tool in ranked[:30]:
        description = str(tool.get('description') or '').split('. ')[0][:200]
        actions = ((tool.get('inputSchema') or {}).get('properties', {}).get('action') or {}).get('enum')
        reads = sorted(MIXED[name]) if name in MIXED else None
        kind = 'read' if name in READS else ('read for action ' + ', '.join(reads) if reads else 'change (needs approval)')
        result.append({'slug': slug_of(name), 'description': description, 'kind': kind,
                       **({'actions': actions} if actions else {})})
    return {'tools': result}


def schema(row, slug):
    _, tool = _tool(row, slug)
    return {'slug': slug, 'inputSchema': tool.get('inputSchema') or {'type': 'object', 'properties': {}}}


def call(row, slug, arguments, timeout=90):
    """Run one tool. Returns the parsed result; a tool error raises ConnectionError with the server's message."""
    check_arguments(arguments)
    name, _ = _tool(row, slug)
    result = _session(organization(row), [('tools/call', {'name': name, 'arguments': arguments})], timeout=timeout)[0]
    texts = [part.get('text', '') for part in result.get('content') or [] if isinstance(part, dict)]
    text = '\n'.join(t for t in texts if isinstance(t, str))
    if result.get('isError'):
        raise ToolFailed('Azure DevOps: ' + (text or 'the request failed.')[:500])
    try:
        return json.loads(text)
    except ValueError:
        return text


def read(row, operation, query):
    """The simple read views (Explore panel and scylax_connection_read): projects, a project's repositories, work item search."""
    if operation == 'projects':
        return {'data': call(row, slug_of('core_list_projects'), {'top': 50})}
    if operation == 'repositories':
        if not query.strip():
            raise c.ConnectionError('Enter the project name, for example DevSecOps_Dojo.')
        return {'data': call(row, slug_of('repo_repository'), {'action': 'list', 'project': query.strip()})}
    if not query.strip():
        raise c.ConnectionError('Enter text to search work items.')
    return {'data': call(row, slug_of('search_workitem'), {'searchText': query.strip(), 'top': 25})}
