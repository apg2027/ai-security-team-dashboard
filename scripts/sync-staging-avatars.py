#!/usr/bin/env python3
"""Restore the audited set of private agent portraits to the dedicated staging app."""
import argparse
from contextlib import closing
import http.client
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
import avatars
from staging_login import ORIGIN

APP = 'mpa-dashboard-staging'
STORAGE = 'mpastg53a0028b'
SHARE = 'dashboard-state'
EXPECTED_COUNT = 17
MAP_PATH = '/avatars-map.js'


def read_file(path, limit, *, private=False):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as file:
        mode = os.fstat(file.fileno()).st_mode
        if not stat.S_ISREG(mode) or (private and mode & 0o077):
            raise ValueError('Expected a regular file with appropriate permissions')
        return file.read(limit + 1)


def load_portraits(source):
    if source.is_symlink():
        raise ValueError('Expected the agent avatar directory, not a symlink')
    paths = sorted(path for path in source.iterdir() if path.suffix.lower() == '.png')
    if len(paths) != EXPECTED_COUNT:
        raise ValueError(f'Expected {EXPECTED_COUNT} agent PNGs, found {len(paths)}')
    portraits = {}
    for path in paths:
        if not re.fullmatch(rf'{avatars.AGENT_KEY}\.png', path.name):
            raise ValueError('The source contains an invalid agent PNG filename')
        try:
            image = read_file(path, avatars.MAX_BYTES)
            avatars._validate(image)
        except (OSError, ValueError):
            raise ValueError(f'Could not read a supported PNG for {path.stem}') from None
        portraits[path.stem] = image
    return portraits


def read_token(path):
    try:
        contents = read_file(path, 8192, private=True)
        if len(contents) > 8192:
            raise ValueError('Oversized access file')
        data = json.loads(contents)
        token = data.get('token') if isinstance(data, dict) else None
        if (isinstance(token, str) and re.fullmatch(r'[A-Za-z0-9_-]+', token)
                and data.get('app') == APP and data.get('url') == ORIGIN):
            return token
    except (OSError, ValueError):
        pass
    raise ValueError('Expected the private staging-access.json for the dedicated dashboard')


def request(connection, token, path, *, image=None, missing_ok=False):
    method = 'GET' if image is None else 'POST'
    headers = {'X-Auth-Token': token, 'Cache-Control': 'no-cache'}
    if image is not None:
        headers['Content-Type'] = 'image/png'
    try:
        connection.request(method, path, body=image, headers=headers)
        with connection.getresponse() as response:
            status = response.status
            missing = status == 404 and missing_ok
            if status != 200 and not missing:
                raise RuntimeError(f'{method} {path} returned HTTP {status}')
            if (status == 200 and path.startswith('/avatars/agents/')
                    and response.headers.get_content_type() != 'image/png'):
                raise RuntimeError(f'{method} {path} did not return a PNG response')
            body = response.read(avatars.MAX_BYTES + 1)
    except (OSError, http.client.HTTPException):
        raise RuntimeError(f'{method} {path} could not be completed') from None
    if len(body) > avatars.MAX_BYTES:
        raise RuntimeError(f'{method} {path} returned an oversized response')
    return None if missing else body


def portrait_map(connection, token):
    body = request(connection, token, MAP_PATH)
    _, marker, value = body.partition(b'window.__CUSTOM_PORTRAITS__=')
    try:
        text = value.decode('utf-8')
        mapping, end = json.JSONDecoder().raw_decode(text)
        if marker and isinstance(mapping, dict) and text[end:].startswith(';'):
            return mapping
    except ValueError:
        pass
    raise RuntimeError('Staging did not return the expected avatar map')


def image_path(key):
    return f'/avatars/agents/{key}.png'


def verify_live(connection, token, portraits):
    mapping = portrait_map(connection, token)
    for key, image in portraits.items():
        route = image_path(key)
        versioned = mapping.get(key)
        if not isinstance(versioned, str) or not re.fullmatch(re.escape(route) + r'\?v=[0-9]+', versioned):
            raise RuntimeError(f'Staging avatar map is missing the expected entry for {key}')
        if request(connection, token, route) != image:
            raise RuntimeError(f'Staging avatar bytes differ for {key}')


def restore_live(connection, token, portraits):
    portrait_map(connection, token)
    missing = []
    for key, image in portraits.items():
        current = request(connection, token, image_path(key), missing_ok=True)
        if current is None:
            missing.append(key)
        elif current != image:
            raise RuntimeError(f'Staging already has a different avatar for {key}; upload cancelled')
    for key in missing:
        request(connection, token, f'/api/avatars/agents/{key}', image=portraits[key])
    verify_live(connection, token, portraits)
    return len(missing)


def verify_share(portraits):
    # Use the fixed account and Azure CLI login, independent of ambient storage credentials.
    env = {key: value for key, value in os.environ.items() if not key.startswith('AZURE_STORAGE_')}
    with tempfile.TemporaryDirectory(prefix='mpa-avatar-verify-') as directory:
        destination = Path(directory) / 'portrait.png'
        for key, image in portraits.items():
            remote = 'state/dashboard' + image_path(key)
            try:
                subprocess.run([
                    'az', 'storage', 'file', 'download', '--account-name', STORAGE,
                    '--file-endpoint', f'https://{STORAGE}.file.core.windows.net',
                    '--share-name', SHARE, '--path', remote, '--dest', str(destination),
                    '--auth-mode', 'login', '--backup-intent', '--no-progress',
                    '--only-show-errors', '-o', 'none',
                ], env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
            except (OSError, subprocess.SubprocessError):
                raise RuntimeError(f'Could not read the staging snapshot for {key}. '
                                   'Check snapshot timing and Azure Files access.') from None
            if read_file(destination, avatars.MAX_BYTES) != image:
                raise RuntimeError(f'Staging snapshot bytes differ for {key}')
            destination.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('check', 'apply', 'verify-live', 'verify-share'))
    parser.add_argument('--source', type=Path, required=True, help='Local app/data/avatars/agents directory')
    parser.add_argument('--access-file', type=Path, help='Private staging-access.json used by apply and verify-live')
    args = parser.parse_args()
    if args.action in {'apply', 'verify-live'} and args.access_file is None:
        parser.error('--access-file is required for apply and verify-live')
    try:
        portraits = load_portraits(args.source)
        if args.action == 'check':
            print(f'Validated {len(portraits)} local agent PNGs.')
        elif args.action == 'verify-share':
            verify_share(portraits)
            print(f'Verified {len(portraits)} agent portraits in staging Azure Files.')
        else:
            token = read_token(args.access_file)
            with closing(http.client.HTTPSConnection(urlsplit(ORIGIN).hostname, timeout=30)) as connection:
                if args.action == 'apply':
                    uploaded = restore_live(connection, token, portraits)
                    print(f'Uploaded {uploaded} missing portraits.')
                else:
                    verify_live(connection, token, portraits)
            print(f'Verified {len(portraits)} agent portraits on the live staging dashboard.')
    except (ValueError, RuntimeError) as exc:
        parser.exit(1, f'{exc}\n')
    except OSError:
        parser.exit(1, 'A required local file or directory could not be read.\n')


if __name__ == '__main__':
    main()
