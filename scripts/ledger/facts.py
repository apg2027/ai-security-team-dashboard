#!/usr/bin/env python3
"""Generated facts for the project ledger, so the checkable parts of it cannot drift.

The ledger (a Markdown page in the LLM Wiki) keeps people's judgement: why, risks, next steps. Everything that can be
checked instead comes from here and sits between two markers in that page:

    <!-- facts:start -->
    ...generated...
    <!-- facts:end -->

Usage:
    facts.py                 print the facts block
    facts.py --write PAGE    replace the block in PAGE (the rest of the page is left alone)
    facts.py --check PAGE    exit 1 if PAGE's block is out of date, or a credential expires within 14 days

What it reads: the repo (git), the installed app (its Info.plist), the running dashboard (connections and the
work board, read only), and credential expiry dates (Azure app secrets from `az`, others from ledger.json). It
reads names and dates only, never a secret value.
"""
import argparse
import datetime as dt
import json
import plistlib
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
CONFIG = HERE / 'ledger.json'
START, END = '<!-- facts:start -->', '<!-- facts:end -->'
WARN_DAYS = 14
APP_PATHS = ('app', 'apps', 'macos', 'scripts/build-jobsmgr.sh')  # what goes into the app bundle


def config():
    return json.loads(CONFIG.read_text()) if CONFIG.is_file() else {}


def run(*args, cwd=REPO, timeout=30):
    try:
        r = subprocess.run(args, cwd=cwd, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        return r.stdout.strip() if r.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def get(url, timeout=10):
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            return json.loads(response.read())
    except (OSError, ValueError):
        return None


def repo_facts():
    branch = run('git', 'rev-parse', '--abbrev-ref', 'HEAD') or '?'
    head = run('git', 'log', '-1', '--format=%h %s') or '?'
    dirty = [line for line in (run('git', 'status', '--porcelain') or '').splitlines() if line.strip()]
    return branch, head, dirty


def installed_app(cfg):
    app = Path(cfg.get('app', '~/Applications/AI Security Team Dashboard.app')).expanduser()
    if not app.exists() and app == Path('~/Applications/AI Security Team Dashboard.app').expanduser():
        app = Path('~/Applications/SCYLAX - AI Security Dashboard.app').expanduser()
    plist = app / 'Contents/Info.plist'
    try:
        info = plistlib.loads(plist.read_bytes())
    except (OSError, ValueError):
        return None
    return {'build': info.get('CFBundleVersion'), 'version': info.get('CFBundleShortVersionString'),
            'commit': info.get('MPAGitCommit')}


def expiries(cfg):
    """(what, date, days left). Azure app secrets come live from `az`; the rest from ledger.json."""
    rows = []
    az = shutil.which('az') or next((p for p in ('/opt/homebrew/bin/az', '/usr/local/bin/az') if Path(p).is_file()), None)
    for app in cfg.get('azure_apps', []):
        listed = run(az, 'ad', 'app', 'credential', 'list', '--id', app['id'], '--query',
                     '[].{n:displayName,e:endDateTime}', '-o', 'json', timeout=60) if az else None
        try:
            for item in json.loads(listed or '[]'):
                rows.append((f"Azure app {app['name']}: secret {item.get('n') or '(unnamed)'}", item['e'][:10]))
        except (ValueError, KeyError, TypeError):
            rows.append((f"Azure app {app['name']}: secrets", 'unknown (az not signed in?)'))
    for item in cfg.get('manual_expiries', []):
        rows.append((item['what'], item['expires']))
    today = dt.date.today()
    out = []
    for what, when in rows:
        try:
            out.append((what, when, (dt.date.fromisoformat(when) - today).days))
        except ValueError:
            out.append((what, when, None))
    return sorted(out, key=lambda r: (r[2] is None, r[2] if r[2] is not None else 0))


def facts(cfg, when=None):
    dashboard = cfg.get('dashboard', 'http://127.0.0.1:8898')
    branch, head, dirty = repo_facts()
    app = installed_app(cfg)
    lines = [START, f"_Generated {when or dt.datetime.now().strftime('%Y-%m-%d %H:%M')} by `scripts/ledger/facts.py`. "
             'Do not edit by hand: re-run with `--write`._', '', '| Fact | Value |', '|---|---|',
             f'| Branch | `{branch}` |', f'| Latest commit | `{head}` |',
             f"| Uncommitted files | {len(dirty) or 'none'} |"]
    if app:
        built = (app['commit'] or '').replace('-dirty', '')
        if head.startswith(built):
            state = 'the latest commit'
        elif built and run('git', 'diff', '--quiet', built, 'HEAD', '--', *APP_PATHS) is not None:
            state = 'up to date: later commits do not change the app'
        else:
            state = '**behind: rebuild to install the newer app changes**'
        lines.append(f"| Installed app | build {app['build']} (`{app['commit']}`), {state} |")
    else:
        lines.append('| Installed app | not found |')
    conns = get(dashboard + '/api/connections')
    lines.append(f"| Dashboard | {'running' if conns else '**not responding**'} at {dashboard} |")
    lines.append('')
    if conns:
        wanted = set(cfg.get('connections', []))
        rows = [c for c in conns.get('connections', []) if c['id'] in wanted or (not wanted and c.get('agents'))]
        names = {a['id']: a['name'] for a in conns.get('agents', [])}
        if rows:
            lines += ['**Connections**', '', '| Connection | Status | Access | Agents |', '|---|---|---|---|']
            for c in rows:
                agents = ', '.join(names.get(a, a) for a in c.get('agents', [])) or '-'
                lines.append(f"| {c['name']} | {c['status']} | {c.get('access', '')} | {agents} |")
            lines.append('')
    board = get(dashboard + '/api/work?board=default')
    if board:
        tasks = [t for t in board.get('tasks', []) if t.get('status') != 'archived']
        counts = {}
        for t in tasks:
            counts[t['status']] = counts.get(t['status'], 0) + 1
        lines += ['**Work board (default)**: ' + ', '.join(f'{n} {s}' for s, n in sorted(counts.items())), '']
        waiting = [t for t in tasks if t['status'] == 'review']
        if waiting:
            lines += [f'Waiting for your review ({len(waiting)}):', '']
            lines += [f"- `{t['id']}` {t.get('assignee') or '-'}: {(t.get('title') or '')[:90]}" for t in waiting[:8]]
            lines.append('')
    exp = expiries(cfg)
    if exp:
        lines += ['**Credentials expiring** (names and dates only)', '', '| Credential | Expires | Days left |', '|---|---|---|']
        for what, when, left in exp:
            flag = '' if left is None or left > WARN_DAYS else ' **renew now**'
            lines.append(f"| {what} | {when} | {'?' if left is None else left}{flag} |")
        lines.append('')
    lines.append(END)
    return '\n'.join(lines), [e for e in exp if e[2] is not None and e[2] <= WARN_DAYS]


def block_of(text):
    m = re.search(re.escape(START) + r'.*?' + re.escape(END), text, re.S)
    return m.group(0) if m else None


def without_stamp(block):
    return re.sub(r'^_Generated .*?_$', '', block or '', flags=re.M)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--write', metavar='PAGE')
    parser.add_argument('--check', metavar='PAGE')
    args = parser.parse_args()
    cfg = config()
    block, soon = facts(cfg)
    if args.write:
        page = Path(args.write).expanduser()
        text = page.read_text()
        old = block_of(text)
        if not old:
            sys.exit(f'{page} has no {START} ... {END} block to fill.')
        page.write_text(text.replace(old, block))
        print(f'Updated the facts in {page}.')
    elif args.check:
        old = block_of(Path(args.check).expanduser().read_text())
        stale = without_stamp(old) != without_stamp(block)
        for what, when, left in soon:
            print(f'Renew soon: {what} expires {when} ({left} days).')
        if stale:
            print('The ledger facts are out of date: run facts.py --write to refresh them.')
        sys.exit(1 if stale or soon else 0)
    else:
        print(block)


if __name__ == '__main__':
    main()
