"""Local development workspaces attached to Hermes Kanban card IDs."""
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import socket
import subprocess
import sys
import time
import uuid
import threading
import urllib.request
import urllib.error
import urllib.parse

ROOT = Path(os.environ.get('JMC_REPOSITORY_PATH', str(Path(__file__).resolve().parent.parent))).resolve()
STATE = Path(os.environ.get('JMC_DEVELOPMENT_DIR', str(Path.home() / '.local' / 'share' / 'my-personal-assistant' / 'development'))).resolve()
IDENT = re.compile(r'^[A-Za-z0-9_-]{1,100}$')
_dispatcher_started = False

class DevelopmentError(ValueError):
    pass

def _git(*args, cwd=None):
    p = subprocess.run(['git', *args], cwd=cwd or ROOT, text=True, capture_output=True, timeout=30)
    if p.returncode:
        raise DevelopmentError((p.stderr or p.stdout).strip()[:400])
    return p.stdout.strip()

def _gh(*args, cwd=None):
    try:
        p = subprocess.run(['gh', *args], cwd=cwd or ROOT, text=True, capture_output=True, timeout=45)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise DevelopmentError('GitHub CLI is unavailable') from exc
    if p.returncode:
        raise DevelopmentError((p.stderr or p.stdout or 'GitHub request failed').strip()[:400])
    return p.stdout.strip()

def _hermes(binary, *args):
    p = subprocess.run([binary, 'kanban', *args], text=True, capture_output=True, timeout=30)
    if p.returncode:
        raise DevelopmentError((p.stderr or p.stdout or 'Kanban rejected the request').strip()[:400])
    return p.stdout.strip()

LOCAL_ONLY = True

def _github_status(r):
    if LOCAL_ONLY or not r.get('pr_url'):
        return
    try:
        p = json.loads(_gh('pr', 'view', r['pr_url'], '--json',
                           'url,baseRefName,headRefOid,mergeCommit,state,isDraft,statusCheckRollup',
                           cwd=r['path'] if Path(r['path']).is_dir() else ROOT))
        r['pr_url'] = p['url']
        r['pr_state'] = p['state']
        r['head_commit'] = p['headRefOid']
        r['pr_base_ref'] = p['baseRefName']
        r['merge_commit'] = (p.get('mergeCommit') or {}).get('oid')
        checks = p.get('statusCheckRollup') or []
        failed = [c for c in checks if c.get('conclusion') in ('FAILURE', 'CANCELLED', 'TIMED_OUT')]
        pending = [c for c in checks if c.get('status') not in ('COMPLETED', None)]
        r['ci'] = {'commit': p['headRefOid'], 'state': 'failed' if failed else 'pending' if pending or not checks else 'passed',
                   'checks': [{'name': c.get('name') or c.get('context'), 'conclusion': c.get('conclusion'),
                               'url': c.get('detailsUrl') or c.get('targetUrl')} for c in checks]}
        if r.get('review'):
            r['review']['stale'] = r['review']['commit'] != p['headRefOid']
    except DevelopmentError as exc:
        r['github_error'] = str(exc)

def _cloud_staging(r):
    if LOCAL_ONLY:
        return
    try:
        repo = _gh('repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner', cwd=ROOT)
        deployments = json.loads(_gh('api', f'repos/{repo}/deployments?environment=staging&per_page=20', cwd=ROOT))
        successful = []
        for deployment in deployments:
            statuses = json.loads(_gh('api', f'repos/{repo}/deployments/{deployment["id"]}/statuses?per_page=1', cwd=ROOT))
            if statuses and statuses[0].get('state') == 'success':
                successful.append({'commit': deployment['sha'], 'url': statuses[0].get('environment_url'),
                                   'run_url': statuses[0].get('log_url'), 'smoke': 'passed'})
            if len(successful) == 2:
                break
        if successful:
            r['cloud_staging'] = {'current': successful[0],
                                  'previous': successful[1] if len(successful) > 1 else None}
    except (DevelopmentError, ValueError, KeyError):
        pass

def _staging_status():
    path = STATE / 'staging.json'
    return json.loads(path.read_text()) if path.exists() else {}

def _staging_start(commit, card):
    """Run an immutable commit on a separate loopback port and smoke test it."""
    checkout = STATE / 'staging' / commit
    if not checkout.exists():
        checkout.parent.mkdir(parents=True, exist_ok=True)
        _git('worktree', 'add', '--detach', str(checkout), commit)
    sock = socket.socket(); sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]; sock.close()
    home = STATE / 'staging-fixtures'
    home.mkdir(parents=True, exist_ok=True)
    log = STATE / 'staging.log'
    env = {**os.environ, 'JMC_PORT': str(port), 'JMC_BIND': '127.0.0.1',
           'JMC_PREVIEW': '1', 'JMC_NO_VOICE': '1', 'HERMES_HOME': str(home)}
    proc = subprocess.Popen([sys.executable, 'server.py'], cwd=str(checkout / 'app'),
                            env=env, stdout=log.open('ab'), stderr=subprocess.STDOUT,
                            start_new_session=True)
    healthy = False
    for _ in range(30):
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/healthz', timeout=1) as response:
                healthy = response.status == 200
            if healthy:
                break
        except (urllib.error.URLError, TimeoutError):
            time.sleep(.2)
    if not healthy:
        os.killpg(proc.pid, signal.SIGTERM)
        raise DevelopmentError('Staging smoke check failed; see staging.log')
    return {'commit': commit, 'card': card, 'pid': proc.pid, 'port': port,
            'url': '/staging/', 'smoke': 'passed', 'deployed_at': time.time()}

def staging_deploy(r):
    if LOCAL_ONLY:
        commit = _git('rev-parse', 'HEAD')
        current = _staging_status()
        if current.get('current', {}).get('commit') == commit:
            return current
        fresh = _staging_start(commit, r['card'])
        previous = current.get('current')
        if previous and _alive(previous.get('pid')):
            os.killpg(previous['pid'], signal.SIGTERM)
        state = {'current': fresh, 'previous': previous, 'event': 'local rehearsal'}
        (STATE / 'staging.json').write_text(json.dumps(state, indent=2))
        return state
    _github_status(r)
    if r.get('pr_state') != 'MERGED' or r.get('ci', {}).get('state') != 'passed':
        raise DevelopmentError('Merge the PR with green CI before staging deployment')
    commit = r.get('merge_commit') or r['head_commit']
    _git('fetch', 'origin', commit)
    current = _staging_status()
    if current.get('current', {}).get('commit') == commit:
        return current
    fresh = _staging_start(commit, r['card'])
    previous = current.get('current')
    if previous and _alive(previous['pid']):
        os.killpg(previous['pid'], signal.SIGTERM)
    state = {'current': fresh, 'previous': previous, 'pr_url': r['pr_url'],
             'ci': r.get('ci'), 'event': 'deployed'}
    (STATE / 'staging.json').write_text(json.dumps(state, indent=2))
    return state

def staging_rollback():
    state = _staging_status()
    previous = state.get('previous')
    if not previous:
        raise DevelopmentError('No previous staging version to restore')
    fresh = _staging_start(previous['commit'], previous['card'])
    current = state['current']
    if _alive(current['pid']):
        os.killpg(current['pid'], signal.SIGTERM)
    state.update(current=fresh, previous=current, event='rolled back')
    (STATE / 'staging.json').write_text(json.dumps(state, indent=2))
    return state

def _check_id(card):
    if not isinstance(card, str) or not IDENT.fullmatch(card):
        raise DevelopmentError('Invalid card ID')
    return card

def _alive(pid):
    if not pid:
        return False
    try:
        waited, _ = os.waitpid(pid, os.WNOHANG)
        if waited == pid:
            return False
    except ChildProcessError:
        pass
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False

def _read(card):
    file = STATE / (card + '.json')
    return json.loads(file.read_text()) if file.exists() else None

def _save(card, record):
    STATE.mkdir(parents=True, exist_ok=True)
    tmp = STATE / (card + '.json.tmp')
    tmp.write_text(json.dumps(record, indent=2) + '\n')
    tmp.replace(STATE / (card + '.json'))

def _event(r, message):
    r['latest_event'] = {'at': time.time(), 'message': message}

def _sync(r):
    for key in ('run', 'preview'):
        p = r.get(key)
        code = STATE / (r['card'] + '.' + key + '.exit')
        if p and p['state'] in ('running', 'stopping') and (code.exists() or not _alive(p['pid'])):
            if p['state'] == 'stopping':
                p['state'] = 'cancelled' if key == 'run' else 'stopped'
            else:
                p['state'] = 'exited'
            p['exit_code'] = int(code.read_text()) if code.exists() else None
            _event(r, key + ' exited')
    review = r.get('review')
    code = STATE / (r['card'] + '.review.exit')
    if review and review['state'] == 'running' and (code.exists() or not _alive(review['pid'])):
        review['state'] = 'completed' if code.exists() and code.read_text().strip() == '0' else 'failed'
        review['result'] = logs(r['card'], 'review')[-4000:]
        review['stale'] = review['commit'] != _git('rev-parse', 'HEAD', cwd=r['path'])
        _event(r, 'Independent review ' + review['state'])
    return r

def _public(r):
    r = dict(r)
    r['dirty'] = bool(_git('status', '--porcelain', cwd=Path(r['path']))) if Path(r['path']).is_dir() else False
    return r

def _require_dev():
    """Development runs are carried out by DEV, so they cannot start while it is archived."""
    import crew_archive
    home = os.environ.get('HERMES_HOME')
    if home and 'dev' in crew_archive.retired_profiles(home):
        raise ValueError('DEV is archived. Restore it in Settings to run development work.')


def _launch(r, hermes):
    card = r['card']
    log = STATE / (card + '.run.log')
    command = [hermes, '-p', 'dev', 'chat', '--in', r['path'], '--oneshot', '-q', r['run']['brief']]
    exit_file = STATE / (card + '.run.exit')
    exit_file.unlink(missing_ok=True)
    env = {k: v for k, v in os.environ.items() if not (k.startswith(('AWS_', 'AZURE_', 'GOOGLE_CLOUD_', 'CLOUDFLARE_', 'STRIPE_')) or k in ('GH_TOKEN', 'GITHUB_TOKEN', 'KUBECONFIG'))}
    env['JMC_DEVELOPMENT_CARD'] = card
    p = subprocess.Popen([sys.executable, str(Path(__file__).with_name('development_worker.py')), str(exit_file), *command],
                         cwd=r['path'], stdout=log.open('ab'), stderr=subprocess.STDOUT, start_new_session=True, env=env)
    r['run'].update(pid=p.pid, state='running', started_at=time.time())
    _event(r, 'Dev started')

def _dispatch_loop(hermes):
    while True:
        time.sleep(2)
        try:
            with (STATE / '.lock').open('a+') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                records = [_sync(json.loads(f.read_text())) for f in STATE.glob('*.json')]
                for r in records:
                    if (r.get('kanban_claimed') and r.get('run', {}).get('state') in ('running', 'queued')
                            and time.time() - r.get('last_heartbeat', 0) > 120):
                        try:
                            _hermes(hermes, 'heartbeat', '--note', 'Jarvis development worker active', r['card'])
                            r['last_heartbeat'] = time.time()
                        except DevelopmentError:
                            pass
                    _save(r['card'], r)
                if any(r.get('run', {}).get('state') == 'running' for r in records):
                    continue
                queued = sorted((r for r in records if r.get('run', {}).get('state') == 'queued'),
                                key=lambda r: r['run']['queued_at'])
                if queued:
                    _launch(queued[0], hermes)
                    _save(queued[0]['card'], queued[0])
        except (OSError, ValueError, DevelopmentError):
            continue

def start_dispatcher(hermes):
    global _dispatcher_started
    if not _dispatcher_started:
        STATE.mkdir(parents=True, exist_ok=True)
        threading.Thread(target=_dispatch_loop, args=(hermes,), daemon=True, name='development-dispatcher').start()
        _dispatcher_started = True

def execute(data, hermes, card_detail, card_comment=None):
    card = _check_id(data.get('id'))
    action = data.get('action')
    STATE.mkdir(parents=True, exist_ok=True)
    with (STATE / '.lock').open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        r = _read(card)
        if action == 'open':
            if r is None:
                task = card_detail(card)
                task = task.get('task', task)
                if task.get('assignee') != 'dev':
                    raise DevelopmentError('Assign this card to Dev first')
                if task.get('status') in ('done', 'archived', 'review', 'running'):
                    raise DevelopmentError('Card must be ready for development and unclaimed')
                if task.get('status') != 'ready':
                    _hermes(hermes, 'promote', card, 'Development workspace opened')
                _hermes(hermes, 'claim', '--ttl', '86400', card)
                branch = 'jarvis/dev-' + card
                path = STATE / 'worktrees' / card
                path.parent.mkdir(parents=True, exist_ok=True)
                base_ref = os.environ.get('JMC_DEVELOPMENT_BASE_REF', 'origin/master')
                try:
                    base = _git('rev-parse', '--verify', base_ref)
                except DevelopmentError:
                    base_ref = 'HEAD'
                    base = _git('rev-parse', 'HEAD')
                try:
                    _git('worktree', 'add', '-b', branch, str(path), base)
                except DevelopmentError:
                    _hermes(hermes, 'reclaim', '--reason', 'Development worktree could not be created', card)
                    raise
                r = {'card': card, 'repository': 'jarvis', 'base_commit': base, 'branch': branch,
                     'base_ref': base_ref, 'path': str(path), 'assignee': 'dev',
                     'kanban_claimed': True, 'created_at': time.time()}
                _event(r, 'Workspace opened')
            elif r.get('workspace_state') == 'closed':
                _git('worktree', 'add', r['path'], r['branch'])
                r['workspace_state'] = 'open'
                _event(r, 'Workspace reopened')
        elif r is None:
            raise DevelopmentError('Open the development workspace first')
        else:
            _sync(r)
            review = r.get('review') or {}
            if card_comment and review.get('state') in ('completed', 'failed') and not review.get('posted'):
                card_comment(card, 'Review of commit ' + review['commit'] + ':\n' + review.get('result', '')[:3500])
                review['posted'] = True
            if action in ('status', 'pr_refresh'):
                _github_status(r)
                _cloud_staging(r)
            if action == 'start':
                if r.get('run', {}).get('state') not in ('running', 'queued'):
                    _require_dev()
                    task = card_detail(card)
                    task = task.get('task', task)
                    brief = (task.get('title') or '') + '\n\n' + (task.get('body') or '')
                    r['run'] = {'id': uuid.uuid4().hex, 'state': 'queued', 'queued_at': time.time(), 'brief': brief}
                    active = any(_sync(x).get('run', {}).get('state') == 'running' for f in STATE.glob('*.json') if (x := json.loads(f.read_text())) and x['card'] != card)
                    if not active:
                        _launch(r, hermes)
                    else:
                        _event(r, 'Dev queued')
            elif action == 'cancel':
                p = r.get('run')
                if p and p['state'] == 'queued':
                    p['state'] = 'cancelled'
                    _event(r, 'Queued Dev run cancelled')
                elif p and p['state'] == 'running':
                    os.killpg(p['pid'], signal.SIGTERM)
                    for _ in range(20):
                        if not _alive(p['pid']):
                            break
                        time.sleep(.1)
                    p['state'] = 'cancelled' if not _alive(p['pid']) else 'stopping'
                    _event(r, 'Dev cancellation requested: ' + p['state'])
            elif action == 'preview_start':
                if r.get('preview', {}).get('state') != 'running':
                    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
                    log = STATE / (card + '.preview.log')
                    env = {**os.environ, 'JMC_PORT': str(port), 'JMC_BIND': '127.0.0.1',
                           'JMC_PREVIEW': '1', 'JMC_NO_VOICE': '1', 'HERMES_HOME': str(STATE / 'fixtures' / card)}
                    p = subprocess.Popen([sys.executable, 'server.py'], cwd=str(Path(r['path']) / 'app'),
                                         stdout=log.open('ab'), stderr=subprocess.STDOUT, env=env, start_new_session=True)
                    r['preview'] = {'pid': p.pid, 'port': port,
                                    'url': '/preview/' + card + '/', 'state': 'running'}

                    _event(r, 'Preview started')
            elif action == 'preview_stop':
                p = r.get('preview')
                if p and p['state'] == 'running':
                    os.killpg(p['pid'], signal.SIGTERM)
                    for _ in range(20):
                        if not _alive(p['pid']):
                            break
                        time.sleep(.1)
                    p['state'] = 'stopped' if not _alive(p['pid']) else 'stopping'
                    _event(r, 'Preview ' + p['state'])
            elif action == 'pr_create':
                if LOCAL_ONLY:
                    raise DevelopmentError('Pull requests are disabled in this local-only copy')
                if _git('status', '--porcelain', cwd=r['path']):
                    raise DevelopmentError('Commit the changes before opening a pull request')
                head = _git('rev-parse', 'HEAD', cwd=r['path'])
                if head == r['base_commit']:
                    raise DevelopmentError('No commit to review')
                _git('push', '-u', 'origin', r['branch'], cwd=r['path'])
                task = card_detail(card).get('task') or card_detail(card)
                r['pr_url'] = _gh('pr', 'create', '--draft', '--head', r['branch'],
                                  '--title', task.get('title') or card,
                                  '--body', f"Work card: {card}\n\n{task.get('body') or ''}", cwd=r['path'])
                _github_status(r)
                _event(r, 'Draft pull request opened')
            elif action == 'pr_refresh':
                if LOCAL_ONLY:
                    raise DevelopmentError('GitHub CI is disabled in this local-only copy')
                _event(r, 'GitHub status refreshed')
            elif action == 'review':
                if LOCAL_ONLY:
                    raise DevelopmentError('GitHub pull request review is disabled in this local-only copy')
                if not r.get('pr_url'):
                    raise DevelopmentError('Open a draft pull request first')
                _github_status(r)
                head = r['head_commit']
                if r.get('review', {}).get('state') == 'running' and r['review'].get('commit') == head:
                    pass
                else:
                    base_ref = r.get('pr_base_ref') or r.get('base_ref') or 'master'
                    _git('fetch', 'origin', base_ref, cwd=r['path'])
                    base = _git('merge-base', head, 'origin/' + base_ref, cwd=r['path'])
                    prompt = (f'You are an independent code reviewer. Review the full proposed change at exact commit {head} '
                              f'in this checkout using git diff {base} {head}. Find correctness, security, accessibility, and regression bugs. '
                              'Report only actionable findings with severity and file:line. Do not summarize changed '
                              'files. If there are no bugs, respond exactly "No findings." Do not edit files.')
                    log = STATE / (card + '.review.log')
                    exit_file = STATE / (card + '.review.exit')
                    exit_file.unlink(missing_ok=True)
                    command = [hermes, '-p', 'research', 'chat', '--in', r['path'], '-Q', '-q', prompt]
                    p = subprocess.Popen([sys.executable, str(Path(__file__).with_name('development_worker.py')),
                                          str(exit_file), *command], cwd=r['path'], stdout=log.open('wb'),
                                         stderr=subprocess.STDOUT, start_new_session=True)
                    r['review'] = {'commit': head, 'pid': p.pid, 'state': 'running', 'stale': False}
                    _event(r, 'Independent review started for ' + head[:12])
            elif action == 'staging_deploy':
                try:
                    r['staging'] = staging_deploy(r)
                    r.pop('staging_failure', None)
                    _event(r, 'Staging deployed ' + r['staging']['current']['commit'][:12])
                except DevelopmentError as exc:
                    r['staging_failure'] = {'at': time.time(), 'error': str(exc)}
                    _event(r, 'Staging deployment failed: ' + str(exc))
            elif action == 'staging_rollback':
                try:
                    r['staging'] = staging_rollback()
                    r.pop('staging_failure', None)
                    _event(r, 'Staging rolled back ' + r['staging']['current']['commit'][:12])
                except DevelopmentError as exc:
                    r['staging_failure'] = {'at': time.time(), 'error': str(exc)}
                    _event(r, 'Staging rollback failed: ' + str(exc))
            elif action == 'cloud_rollback':
                if LOCAL_ONLY:
                    raise DevelopmentError('Cloud rollback is disabled in this local-only copy')
                _cloud_staging(r)
                previous = (r.get('cloud_staging') or {}).get('previous')
                if not previous:
                    raise DevelopmentError('No previous successful Azure staging deployment')
                _gh('workflow', 'run', 'staging-rollback.yml', '-f', 'commit=' + previous['commit'], cwd=ROOT)
                _event(r, 'Azure staging rollback requested for ' + previous['commit'][:12])
            elif action == 'close':
                if r.get('run', {}).get('state') in ('running', 'queued') or r.get('preview', {}).get('state') == 'running':
                    raise DevelopmentError('Stop the worker and preview before closing')
                if _git('status', '--porcelain', cwd=Path(r['path'])):
                    raise DevelopmentError('Uncommitted changes remain. Commit or preserve them in this worktree before cleanup.')
                _git('worktree', 'remove', r['path'])
                if r.get('kanban_claimed'):
                    _hermes(hermes, 'reclaim', '--reason', 'Development workspace closed', card)
                    r['kanban_claimed'] = False
                r['workspace_state'] = 'closed'
                _event(r, 'Workspace closed; development history retained')
            elif action != 'status':
                raise DevelopmentError('Unknown development action')
        if r is not None:
            r['staging'] = _staging_status()
        _save(card, r)
        return _public(r)

def logs(card, kind):
    _check_id(card)
    if kind not in ('run', 'preview', 'review'):
        raise DevelopmentError('Unknown log')
    path = STATE / (card + '.' + kind + '.log')
    return path.read_text(errors='replace')[-30000:] if path.exists() else ''

def workspace_path(card):
    r = _read(_check_id(card))
    if not r or not Path(r['path']).is_dir():
        raise DevelopmentError('Development workspace is unavailable')
    return r['path']

def proxy_preview(handler):
    """Serve a loopback preview through the authenticated Jarvis origin."""
    pieces = handler.path.split('?', 1)[0].split('/')
    if len(pieces) < 3:
        raise DevelopmentError('Invalid preview path')
    card = _check_id(pieces[2])
    record = _read(card)
    preview = record and record.get('preview')
    if not preview or preview.get('state') != 'running' or not _alive(preview['pid']):
        raise DevelopmentError('Preview is not running')
    tail = '/' + '/'.join(pieces[3:])
    if tail.startswith('/api/'):
        if tail == '/api/work':
            handler._send(200, {'tasks': [{'id': card, 'title': 'Preview Work card', 'body': 'Fixture data',
                                           'assignee': 'dev', 'status': 'ready', 'created_at': time.time()}],
                                'missions': [], 'profiles': ['dev']})
        elif tail == '/api/work/task':
            handler._send(200, {'task': {'id': card, 'title': 'Preview Work card', 'body': 'Fixture data',
                                                'assignee': 'dev', 'status': 'ready'}, 'comments': [], 'events': []})
        else:
            handler._send(403, {'error': 'Preview integrations are disabled'})
        return
    query = handler.path.split('?', 1)[1] if '?' in handler.path else ''
    target = f"http://127.0.0.1:{preview['port']}{tail}" + ('?' + query if query else '')
    try:
        with urllib.request.urlopen(target, timeout=8) as response:
            body = response.read(8 * 1024 * 1024)
            status = response.status
            kind = response.headers.get('Content-Type', 'application/octet-stream')
    except urllib.error.HTTPError as exc:
        body, status, kind = exc.read(), exc.code, exc.headers.get('Content-Type', 'text/plain')
    except (urllib.error.URLError, TimeoutError) as exc:
        raise DevelopmentError('Preview is starting or unavailable') from exc
    if any(x in kind for x in ('text/html', 'javascript', 'text/css')):
        prefix = '/preview/' + card
        content = body.decode('utf-8', 'replace')
        for quote in ('"', "'"):
            content = content.replace(quote + '/', quote + prefix + '/')
        content = content.replace('url(/', 'url(' + prefix + '/')
        body = content.encode('utf-8')
    handler.send_response(status)
    handler.send_header('Content-Type', kind)
    handler.send_header('Content-Length', str(len(body)))
    handler.send_header('Cache-Control', 'no-store')
    handler.end_headers()
    handler.wfile.write(body)

def proxy_staging(handler):
    state = _staging_status().get('current')
    if not state or not _alive(state['pid']):
        raise DevelopmentError('Staging is unavailable')
    tail = handler.path[len('/staging'):]
    if not tail.startswith('/'):
        tail = '/' + tail
    if tail.startswith('/api/'):
        handler._send(403, {'error': 'Staging integrations are disabled'})
        return
    target = f"http://127.0.0.1:{state['port']}{tail}"
    try:
        with urllib.request.urlopen(target, timeout=8) as response:
            body, status = response.read(8 * 1024 * 1024), response.status
            kind = response.headers.get('Content-Type', 'application/octet-stream')
    except (urllib.error.URLError, TimeoutError) as exc:
        raise DevelopmentError('Staging is unavailable') from exc
    if any(x in kind for x in ('text/html', 'javascript', 'text/css')):
        content = body.decode('utf-8', 'replace')
        for quote in ('"', "'"):
            content = content.replace(quote + '/', quote + '/staging/')
        body = content.replace('url(/', 'url(/staging/').encode()
    handler.send_response(status)
    handler.send_header('Content-Type', kind)
    handler.send_header('Content-Length', str(len(body)))
    handler.send_header('Cache-Control', 'no-store')
    handler.end_headers()
    handler.wfile.write(body)
